import { assertEquals } from "https://deno.land/std@0.190.0/testing/asserts.ts";
import { MAX_RECIPIENTS, normalizeRecipients } from "./recipients.ts";

Deno.test("old single recipientEmail still works", () => {
  assertEquals(normalizeRecipients({ recipientEmail: " a@ais.ae " }), { ok: true, emails: ["a@ais.ae"] });
});

Deno.test("array, duplicates ignored case-insensitively, old field merged", () => {
  const r = normalizeRecipients({ recipientEmails: ["a@ais.ae", "B@ais.ae", "b@AIS.ae"], recipientEmail: "a@ais.ae" });
  assertEquals(r, { ok: true, emails: ["a@ais.ae", "B@ais.ae"] });
});

Deno.test("invalid address is refused, never dropped", () => {
  const r = normalizeRecipients({ recipientEmails: ["a@ais.ae", "nope"] });
  assertEquals(r.ok, false);
});

Deno.test("empty is refused; 26 refused; 25 accepted", () => {
  assertEquals(normalizeRecipients({}).ok, false);
  const many = (n: number) => Array.from({ length: n }, (_, i) => `u${i}@ais.ae`);
  assertEquals(normalizeRecipients({ recipientEmails: many(MAX_RECIPIENTS + 1) }).ok, false);
  assertEquals(normalizeRecipients({ recipientEmails: many(MAX_RECIPIENTS) }).ok, true);
});

Deno.test("non-array recipientEmails refused", () => {
  assertEquals(normalizeRecipients({ recipientEmails: "a@ais.ae" }).ok, false);
});
