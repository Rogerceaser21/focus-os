import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { getSummaryPrompt, USER_NOTES_HEADING, userNotesBlock } from "./gemini.ts";
import { fetchMeetingNotes, insertMeetingRow, isMissingColumnError } from "./meetingNotes.ts";

const T = "Speaker 1: we launch in week 3.";

// The prompt as it was before notes existed (copied from gemini.ts at 533b97a2,
// concise level, 30 min). Without notes the new prompt must equal it byte for byte.
const BEFORE = `Analyze this meeting transcript and provide a structured summary.
Detail level: concise — Only key decisions, action items, and major takeaways. Ruthlessly cut fluff.

CRITICAL RULES:
1. Think like an executive assistant. Extract ONLY what matters.
2. Do NOT repeat information.
3. Each bullet must convey a UNIQUE piece of information.
4. Omit filler, greetings, small talk entirely.
5. Do NOT use any markdown formatting. Plain text only.
6. Headings should be short descriptive labels (3-6 words).
7. Maximum 5 sections. 1-3 SHORT bullets per section. Only decisions and action items.
8. Overview: 1-2 sentences. What happened and what is next.
9. Return ONLY valid JSON.

Return JSON: { "overview": "string", "outline": [{ "heading": "string", "points": ["string"] }] }

Transcript:
${T}`;

Deno.test("no notes: prompt byte-identical to the old prompt", () => {
  assertEquals(getSummaryPrompt(T, "concise", 1800), BEFORE);
  assertEquals(getSummaryPrompt(T, "concise", 1800, undefined), BEFORE);
  assertEquals(getSummaryPrompt(T, "concise", 1800, null), BEFORE);
  assertEquals(getSummaryPrompt(T, "concise", 1800, ""), BEFORE);
  assertEquals(getSummaryPrompt(T, "concise", 1800, "  \n\t "), BEFORE);
  assertEquals(userNotesBlock("   "), "");
});

Deno.test("with notes: heading + notes sit just before the transcript", () => {
  const notes = "Carol wants the marking guide by Thursday\nAsk Hayden about Copilot seats";
  const p = getSummaryPrompt(T, "concise", 1800, `  ${notes}\n`);
  assertStringIncludes(p, USER_NOTES_HEADING);
  assertEquals(
    USER_NOTES_HEADING,
    "The user's own notes taken during the meeting (give them weight):",
  );
  const expected = BEFORE.replace("\nTranscript:\n", `\n${USER_NOTES_HEADING}\n${notes}\n\nTranscript:\n`);
  assertEquals(p, expected);
  assert(p.indexOf(USER_NOTES_HEADING) < p.indexOf("Transcript:\n"));
});

function fakeClient(answer: { data?: unknown; error?: unknown; throws?: boolean }) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => (answer.throws ? Promise.reject(new Error("boom")) : Promise.resolve(answer)),
        }),
      }),
    }),
  };
}

Deno.test("fetchMeetingNotes: value, missing column, no row, throw", async () => {
  assertEquals(await fetchMeetingNotes(fakeClient({ data: { notes: "hello" }, error: null }), "m1"), "hello");
  assertEquals(await fetchMeetingNotes(fakeClient({ data: { notes: null }, error: null }), "m1"), "");
  assertEquals(
    await fetchMeetingNotes(fakeClient({ data: null, error: { code: "42703", message: "column focusos_meetings.notes does not exist" } }), "m1"),
    "",
  );
  assertEquals(await fetchMeetingNotes(fakeClient({ data: null, error: null }), "m1"), "");
  assertEquals(await fetchMeetingNotes(fakeClient({ throws: true }), "m1"), "");
});

Deno.test("isMissingColumnError", () => {
  assert(isMissingColumnError({ code: "42703" }));
  assert(isMissingColumnError({ code: "PGRST204" }));
  assert(!isMissingColumnError({ code: "23505" }));
  assert(!isMissingColumnError(null));
});

function insertClient(answers: { data?: unknown; error?: unknown }[]) {
  const inserts: Record<string, unknown>[] = [];
  return {
    inserts,
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push(row);
        const a = answers[inserts.length - 1] ?? { data: { id: "m1" }, error: null };
        return { select: () => ({ single: () => Promise.resolve(a) }) };
      },
    }),
  };
}

Deno.test("insertMeetingRow: column missing -> one retry without notes", async () => {
  for (const code of ["PGRST204", "42703"]) {
    const c = insertClient([{ data: null, error: { code, message: "notes column" } }, { data: { id: "m1" }, error: null }]);
    const res = await insertMeetingRow(c, { title: "T" }, "my notes");
    assertEquals(c.inserts, [{ title: "T", notes: "my notes" }, { title: "T" }]);
    assertEquals(res.data, { id: "m1" });
    assertEquals(res.error, null);
  }
});

Deno.test("insertMeetingRow: any other error -> no retry", async () => {
  const c = insertClient([{ data: null, error: { code: "23505", message: "dup" } }]);
  const res = await insertMeetingRow(c, { title: "T" }, "my notes");
  assertEquals(c.inserts.length, 1);
  assertEquals((res.error as any).code, "23505");
});

Deno.test("insertMeetingRow: empty notes -> one insert, no notes key", async () => {
  const c = insertClient([{ data: { id: "m1" }, error: null }]);
  await insertMeetingRow(c, { title: "T" }, "   ");
  assertEquals(c.inserts, [{ title: "T" }]);
  assert(!("notes" in c.inserts[0]));
});
