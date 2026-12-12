import { supabase } from '@/integrations/supabase/client';

/**
 * Meeting notes (Focus OS task 8e67e8e5, 2026-12-12).
 *
 * The user's own notes typed while a meeting records live in the recorder session
 * (localStorage mirror) until the meeting row exists, then go to
 * focusos_meetings.notes. That column is added by migration
 * 20261212150000_focusos_meetings_notes.sql and may not be live yet: a write that
 * PostgREST refuses for a missing column (42703 / PGRST204) is dropped silently and
 * the notes stay in this browser's local store, keyed by meeting id, so the
 * meeting page still shows them. Nothing here ever throws or toasts.
 */

export const LOCAL_NOTES_KEY = 'focusos-meeting-notes-local';

type LocalNotes = Record<string, { notes: string; at: number }>;

function readLocal(): LocalNotes {
  try {
    const raw = localStorage.getItem(LOCAL_NOTES_KEY);
    const m = raw ? JSON.parse(raw) : null;
    return m && typeof m === 'object' ? (m as LocalNotes) : {};
  } catch {
    return {};
  }
}

export function getLocalMeetingNotes(meetingId: string): string | null {
  const e = readLocal()[meetingId];
  return e && typeof e.notes === 'string' ? e.notes : null;
}

export function setLocalMeetingNotes(meetingId: string, notes: string) {
  try {
    const m = readLocal();
    m[meetingId] = { notes, at: Date.now() };
    localStorage.setItem(LOCAL_NOTES_KEY, JSON.stringify(m));
  } catch {
    /* storage blocked */
  }
}

/** PostgREST's answer when a column is not in the table (or its schema cache). */
export function isMissingColumnError(error: unknown, column = 'notes'): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: string; message?: string };
  if (e.code === '42703' || e.code === 'PGRST204') return true;
  const msg = (e.message || '').toLowerCase();
  return msg.includes(column) && msg.includes('column');
}

/** Notes to show for a meeting row: the row's own value once the column is live, else this browser's copy. */
export function resolveMeetingNotes(row: { id: string; notes?: string | null } | null | undefined): string {
  if (!row) return '';
  if (typeof row.notes === 'string') return row.notes;
  return getLocalMeetingNotes(row.id) ?? '';
}

/**
 * Write a meeting's notes. Always kept locally first; the row write is best effort.
 * Returns 'saved' (row updated), 'local' (column missing: kept here only) or 'failed'.
 */
export async function saveMeetingNotes(meetingId: string, notes: string): Promise<'saved' | 'local' | 'failed'> {
  setLocalMeetingNotes(meetingId, notes);
  try {
    const { error } = await (supabase as any).from('focusos_meetings').update({ notes }).eq('id', meetingId);
    if (!error) return 'saved';
    if (isMissingColumnError(error)) return 'local';
    console.warn('Meeting notes not saved to the row:', error);
    return 'failed';
  } catch (err) {
    console.warn('Meeting notes not saved to the row:', err);
    return 'failed';
  }
}

/** Link tasks added while recording to their meeting (only rows not linked to a meeting yet). */
export async function linkTasksToMeeting(meetingId: string, taskIds: string[]): Promise<boolean> {
  const ids = [...new Set(taskIds.filter(Boolean))];
  if (ids.length === 0) return true;
  try {
    const { error } = await (supabase as any)
      .from('focusos_tasks')
      .update({ meeting_id: meetingId })
      .in('id', ids)
      .is('meeting_id', null);
    if (error) {
      console.warn('Tasks not linked to the meeting:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Tasks not linked to the meeting:', err);
    return false;
  }
}
