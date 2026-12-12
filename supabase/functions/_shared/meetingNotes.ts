/**
 * Read a meeting's notes for the summary prompt (meeting notes, 2026-12-12).
 *
 * Best effort and on purpose a query of its own: the `notes` column is added by
 * migration 20261212150000_focusos_meetings_notes.sql and may not be live when a
 * function is deployed. A missing column (or any error) returns "" so the summary
 * runs exactly as before; it never joins an explicit select list that would then
 * fail as a whole.
 */
export async function fetchMeetingNotes(supabase: any, meetingId: string): Promise<string> {
  try {
    const { data, error } = await supabase
      .from("focusos_meetings")
      .select("notes")
      .eq("id", meetingId)
      .maybeSingle();
    if (error || !data) return "";
    return typeof data.notes === "string" ? data.notes : "";
  } catch {
    return "";
  }
}

/** PostgREST's answer when a column is not in the table (or its schema cache). */
export function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  return e.code === "42703" || e.code === "PGRST204";
}

/**
 * Insert a meeting row with the user's notes when there are some. Until the notes
 * column is live PostgREST refuses it (42703 / PGRST204): retry once without it,
 * so a save never fails because of notes. Empty notes: one insert, no notes key.
 */
export async function insertMeetingRow(supabase: any, row: Record<string, unknown>, notes: string) {
  const withNotes = notes.trim() ? { ...row, notes } : row;
  let res = await supabase.from("focusos_meetings").insert(withNotes).select().single();
  if (res.error && withNotes !== row && isMissingColumnError(res.error)) {
    console.log("notes column not live yet: saving the meeting without notes");
    res = await supabase.from("focusos_meetings").insert(row).select().single();
  }
  return res;
}
