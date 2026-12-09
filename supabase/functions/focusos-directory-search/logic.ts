// Pure logic for focusos-directory-search (no network, no esm.sh imports), so the
// Deno test can import it. index.ts wires the real Supabase auth and Google calls.

export const MAX_RESULTS = 8;
export const DIRECTORY_SCOPE = "https://www.googleapis.com/auth/admin.directory.user.readonly";
export const IMPERSONATE = "admin.user@ais.ae";

export interface DirectoryPerson {
  name: string;
  email: string;
  photoUrl: string | null;
}

export interface Deps {
  // Resolves the caller (approved, signed in) or returns the refusal Response.
  authenticate: (req: Request) => Promise<{ email?: string | null } | Response>;
  // Calls Google Directory users.list for a cleaned query; returns the raw users array.
  listUsers: (query: string) => Promise<unknown[]>;
  corsHeaders: Record<string, string>;
}

export const isAisEmail = (email: unknown): email is string =>
  typeof email === "string" && /^[^@\s]+@ais\.ae$/i.test(email.trim());

// Student accounts have an all-digits local part (8 digit username). Never suggested.
export const isStudentEmail = (email: string): boolean => /^\d+$/.test(email.split("@")[0] ?? "");

// Keep letters (any script), digits, space, dot, @, underscore, hyphen, apostrophe. Drops quotes and
// Directory query operators so the caller cannot inject query syntax.
export function cleanQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[^\p{L}\p{N} .@_'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

// One word: plain prefix search over names and email. Several words: name prefix phrase.
export function buildDirectoryQuery(clean: string): string {
  if (clean.includes(" ")) return `name:'${clean.replace(/'/g, "")}*'`;
  return clean;
}

export function mapUsers(users: unknown[]): DirectoryPerson[] {
  const out: DirectoryPerson[] = [];
  const seen = new Set<string>();
  for (const u of users) {
    // deno-lint-ignore no-explicit-any
    const user = u as any;
    const email = typeof user?.primaryEmail === "string" ? user.primaryEmail.trim().toLowerCase() : "";
    if (!isAisEmail(email) || isStudentEmail(email) || seen.has(email)) continue;
    if (user.suspended === true || user.archived === true) continue;
    seen.add(email);
    const name = (typeof user?.name?.fullName === "string" && user.name.fullName.trim()) || email;
    const photo = typeof user?.thumbnailPhotoUrl === "string" && user.thumbnailPhotoUrl.startsWith("https://")
      ? user.thumbnailPhotoUrl
      : null;
    out.push({ name, email, photoUrl: photo });
    if (out.length >= MAX_RESULTS) break;
  }
  return out;
}

export async function handleDirectorySearch(req: Request, deps: Deps): Promise<Response> {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...deps.corsHeaders, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response(null, { headers: deps.corsHeaders });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const caller = await deps.authenticate(req);
  if (caller instanceof Response) return caller;
  if (!isAisEmail(caller.email)) return json(403, { error: "AIS staff only" });

  let body: { query?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Bad JSON" });
  }
  const clean = cleanQuery(body.query);
  if ([...clean].length < 2) return json(200, []);

  try {
    const users = await deps.listUsers(buildDirectoryQuery(clean));
    return json(200, mapUsers(users));
  } catch (e) {
    console.error("directory search failed:", e instanceof Error ? e.message : "unknown");
    return json(502, { error: "Directory unavailable" });
  }
}

// ---- Google service-account token (WebCrypto, no packages) ----

const b64url = (data: ArrayBuffer | string): string => {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const pemToDer = (pem: string): ArrayBuffer => {
  const body = pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
};

// Signed RS256 JWT for the service-account token exchange (domain-wide delegation).
export async function signServiceAccountJwt(
  sa: { client_email: string; private_key: string; token_uri?: string },
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    sub: IMPERSONATE,
    scope: DIRECTORY_SCOPE, // read-only directory scope, nothing else
    aud: sa.token_uri ?? "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${header}.${claims}`));
  return `${header}.${claims}.${b64url(sig)}`;
}
