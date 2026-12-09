// focusos-directory-search: AIS staff name/email suggestions for the meeting Share box.
// Caller must be a signed-in, approved Focus OS user whose email ends @ais.ae.
// Reads the Google Workspace directory with a service account (secret GOOGLE_DIRECTORY_SA_JSON)
// impersonating admin.user@ais.ae, scope admin.directory.user.readonly only.
import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { requireApprovedUser } from "../_shared/approval.ts";
import { handleDirectorySearch, MAX_RESULTS, signServiceAccountJwt } from "./logic.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

let cached: { token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const raw = Deno.env.get("GOOGLE_DIRECTORY_SA_JSON");
  if (!raw) throw new Error("GOOGLE_DIRECTORY_SA_JSON not configured");
  const sa = JSON.parse(raw);
  const assertion = await signServiceAccountJwt(sa);
  const res = await fetch(sa.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status}`);
  const j = await res.json();
  cached = { token: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return cached.token;
}

async function listUsers(query: string): Promise<unknown[]> {
  const token = await accessToken();
  const url = new URL("https://admin.googleapis.com/admin/directory/v1/users");
  url.searchParams.set("customer", "my_customer");
  url.searchParams.set("viewType", "domain_public");
  url.searchParams.set("query", query);
  // Ask for a few extra: students and duplicates are filtered out afterwards.
  url.searchParams.set("maxResults", String(MAX_RESULTS));
  url.searchParams.set("orderBy", "email");
  url.searchParams.set("fields", "users(primaryEmail,name/fullName,thumbnailPhotoUrl,suspended)");
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`directory list failed: HTTP ${res.status}`);
  const j = await res.json();
  return Array.isArray(j.users) ? j.users : [];
}

serve((req) =>
  handleDirectorySearch(req, {
    corsHeaders,
    listUsers,
    authenticate: async (r) => {
      const gate = await requireApprovedUser(r, corsHeaders);
      if (gate instanceof Response) return gate;
      return { email: gate.user.email };
    },
  })
);
