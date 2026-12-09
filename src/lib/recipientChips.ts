// Pure helpers for the Share box recipient field (no React, no network).

export const MAX_RECIPIENTS = 25;
export const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;

export const isValidEmail = (s: string): boolean => EMAIL_RE.test(s.trim());

/** Split pasted or typed text on commas, semicolons and whitespace/newlines. */
export function splitAddresses(text: string): string[] {
  return text.split(/[,;\s]+/).map((t) => t.trim()).filter(Boolean);
}

/** Add addresses to a chip list: valid ones are appended (no duplicates, case-insensitive,
 *  capped at MAX_RECIPIENTS); the rest come back so the field can keep them for fixing. */
export function addAddresses(
  chips: string[],
  tokens: string[],
): { chips: string[]; leftover: string[]; overLimit: boolean } {
  const next = [...chips];
  const have = new Set(next.map((c) => c.toLowerCase()));
  const leftover: string[] = [];
  let overLimit = false;
  for (const raw of tokens) {
    const t = raw.trim();
    if (!t) continue;
    if (!isValidEmail(t)) {
      leftover.push(t);
      continue;
    }
    if (have.has(t.toLowerCase())) continue;
    if (next.length >= MAX_RECIPIENTS) {
      overLimit = true;
      continue;
    }
    have.add(t.toLowerCase());
    next.push(t);
  }
  return { chips: next, leftover, overLimit };
}
