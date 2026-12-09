// Recipient list handling for focusos-send-meeting-email.
// Pure (no network), so the Deno test can import it.

export const MAX_RECIPIENTS = 25;
const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export type RecipientResult =
  | { ok: true; emails: string[] }
  | { ok: false; error: string };

// Accepts the new `recipientEmails: string[]` and the old single `recipientEmail`.
// Trims, lower-cases, drops duplicates (first spelling wins), refuses any invalid
// address or more than MAX_RECIPIENTS. Never silently drops an invalid address.
export function normalizeRecipients(body: {
  recipientEmails?: unknown;
  recipientEmail?: unknown;
}): RecipientResult {
  const raw: unknown[] = [];
  if (Array.isArray(body.recipientEmails)) raw.push(...body.recipientEmails);
  else if (body.recipientEmails !== undefined && body.recipientEmails !== null) {
    return { ok: false, error: "recipientEmails must be an array" };
  }
  if (typeof body.recipientEmail === "string" && body.recipientEmail.trim() !== "") {
    raw.push(body.recipientEmail);
  }
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "Every recipient must be a string" };
    const e = item.trim();
    if (!e) continue;
    if (!EMAIL_RE.test(e)) return { ok: false, error: `Invalid email address: ${e}` };
    const key = e.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(e);
  }
  if (emails.length === 0) return { ok: false, error: "meetingId and recipientEmails required" };
  if (emails.length > MAX_RECIPIENTS) {
    return { ok: false, error: `At most ${MAX_RECIPIENTS} recipients per email` };
  }
  return { ok: true, emails };
}
