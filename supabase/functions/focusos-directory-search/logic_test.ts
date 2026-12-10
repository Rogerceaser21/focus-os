import { assertEquals, assert } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import {
  cleanQuery,
  DIRECTORY_SCOPE,
  handleDirectorySearch,
  isStudentEmail,
  mapPeople,
  signServiceAccountJwt,
  type Deps,
} from "./logic.ts";

const cors = { "Access-Control-Allow-Origin": "*" };
const post = (body: unknown) =>
  new Request("http://x/", { method: "POST", body: JSON.stringify(body) });

function deps(email: string | null, users: unknown[] = [], calls: string[] = []): Deps {
  return {
    corsHeaders: cors,
    authenticate: () => Promise.resolve({ email }),
    searchPeople: (q) => {
      calls.push(q);
      return Promise.resolve(users);
    },
  };
}

Deno.test("403 for a caller outside ais.ae, and Google is never called", async () => {
  const calls: string[] = [];
  const res = await handleDirectorySearch(post({ query: "dav" }), deps("someone@gmail.com", [], calls));
  assertEquals(res.status, 403);
  assertEquals(calls.length, 0);
});

Deno.test("403 for lookalike domains and a missing email", async () => {
  for (const e of ["x@ais.ae.evil.com", "x@notais.ae", null]) {
    const res = await handleDirectorySearch(post({ query: "dav" }), deps(e));
    assertEquals(res.status, 403, String(e));
  }
});

Deno.test("an unauthenticated refusal from the gate is passed through", async () => {
  const d = deps("a@ais.ae");
  d.authenticate = () => Promise.resolve(new Response("{}", { status: 401 }));
  assertEquals((await handleDirectorySearch(post({ query: "dav" }), d)).status, 401);
});

const P = (email: string, name?: string, photo?: string) => ({
  resourceName: "people/1",
  names: name ? [{ displayName: name }] : undefined,
  emailAddresses: [{ value: email, metadata: { primary: true } }],
  photos: photo ? [{ url: photo, metadata: { primary: true } }] : undefined,
});

Deno.test("student filter: digits-only local part never returned", async () => {
  const users = [
    P("12345678@ais.ae", "Pupil One"),
    P("david.smith@ais.ae", "David Smith", "https://p/x.jpg"),
    P("7a@ais.ae", "Mixed"),
  ];
  const res = await handleDirectorySearch(post({ query: "dav" }), deps("igor.sesar@ais.ae", users));
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(out, [
    { name: "David Smith", email: "david.smith@ais.ae", photoUrl: "https://p/x.jpg" },
    { name: "Mixed", email: "7a@ais.ae", photoUrl: null },
  ]);
  assert(isStudentEmail("12345678@ais.ae"));
  assert(!isStudentEmail("a1@ais.ae"));
});

Deno.test("mapping: max 8, dedupe, drops non-ais and http photos", () => {
  const users = Array.from({ length: 12 }, (_, i) => P(`t${i}x@ais.ae`, `T ${i}`));
  assertEquals(mapPeople(users).length, 8);
  const m = mapPeople([
    P("A@ais.ae", "A"),
    P("a@ais.ae", "A again"),
    P("b@other.com", "B"),
    P("p@ais.ae", undefined, "http://insecure/p.jpg"),
  ]);
  assertEquals(m.map((x) => x.email), ["a@ais.ae", "p@ais.ae"]);
  assertEquals(m[1].photoUrl, null);
  assertEquals(m[1].name, "p@ais.ae");
});

Deno.test("default placeholder photo gives null", () => {
  const m = mapPeople([{
    names: [{ displayName: "Dee" }],
    emailAddresses: [{ value: "dee@ais.ae", metadata: { primary: true } }],
    photos: [{ url: "https://lh3.googleusercontent.com/default", default: true }],
  }]);
  assertEquals(m[0].photoUrl, null);
});

Deno.test("primary email chosen over a non-primary first entry", () => {
  const m = mapPeople([{
    names: [{ displayName: "Pat" }],
    emailAddresses: [
      { value: "alias@ais.ae", metadata: { primary: false } },
      { value: "pat@ais.ae", metadata: { primary: true } },
    ],
  }]);
  assertEquals(m[0].email, "pat@ais.ae");
});

Deno.test("query under 2 letters returns [] without calling Google", async () => {
  const calls: string[] = [];
  const res = await handleDirectorySearch(post({ query: "d" }), deps("a@ais.ae", [], calls));
  assertEquals(await res.json(), []);
  assertEquals(calls.length, 0);
});

Deno.test("query is cleaned: no quotes or operators reach Google", async () => {
  assertEquals(cleanQuery(`da'v" OR email:*`), "da'v OR email");
  const calls: string[] = [];
  await handleDirectorySearch(post({ query: `x" email:*` }), deps("a@ais.ae", [], calls));
  assert(!calls[0].includes('"') && !calls[0].includes(":*"));
});

Deno.test("multi-word query reaches searchPeople as plain text", async () => {
  const calls: string[] = [];
  await handleDirectorySearch(post({ query: "david sm" }), deps("a@ais.ae", [], calls));
  assertEquals(calls, ["david sm"]);
  assert(!calls[0].includes("name:"));
});

Deno.test("Google failure gives 502, not a crash", async () => {
  const d = deps("a@ais.ae");
  d.searchPeople = () => Promise.reject(new Error("boom"));
  assertEquals((await handleDirectorySearch(post({ query: "dav" }), d)).status, 502);
});

Deno.test("service-account JWT: RS256, directory.readonly scope, impersonates admin.user", async () => {
  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", kp.privateKey));
  let bin = "";
  for (const b of der) bin += String.fromCharCode(b);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----\n`;
  const jwt = await signServiceAccountJwt({ client_email: "sa@x.iam.gserviceaccount.com", private_key: pem }, 1000);
  const [h, c, s] = jwt.split(".");
  const dec = (x: string) => JSON.parse(atob(x.replace(/-/g, "+").replace(/_/g, "/")));
  assertEquals(dec(h), { alg: "RS256", typ: "JWT" });
  const claims = dec(c);
  assertEquals(claims.scope, DIRECTORY_SCOPE);
  assertEquals(claims.scope, "https://www.googleapis.com/auth/directory.readonly");
  assertEquals(claims.sub, "admin.user@ais.ae");
  assertEquals(claims.exp - claims.iat, 3600);
  const sigBytes = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
  assert(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", kp.publicKey, sigBytes, new TextEncoder().encode(`${h}.${c}`)));
});

Deno.test("JSON body null or an array gives 400, not a crash", async () => {
  for (const b of [null, [1]]) {
    const calls: string[] = [];
    const res = await handleDirectorySearch(post(b), deps("a@ais.ae", [], calls));
    assertEquals(res.status, 400);
    assertEquals(calls.length, 0);
  }
});
