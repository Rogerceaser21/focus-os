/**
 * Quick record (2026-12-12, Focus OS task c905d632): ONE tap on "Record Meeting"
 * (Home) or the FAB's meeting button starts recording at once. No form first.
 *
 * - The recording starts through the SAME singleton path the Meetings page's
 *   Start button uses (src/lib/meetingRecorder.ts start()): same mic prompt, same
 *   chunk safety, same iPhone native recorder when the shell offers it.
 * - The title starts as "Meeting 12 Dec 16:20" (local day, short month, 24 h).
 * - In parallel, the user's Google Calendar is asked for the event happening NOW
 *   (edge function focusos-calendar-now). If one answers within 3 s, its title and
 *   guests replace the date-time title and the empty participant list, unless the
 *   user already edited them. Never blocks or delays the start; any failure keeps
 *   the date-time title, silently.
 * - The user stays on the current page; the RecordingPill shows; a tap on the pill
 *   opens /meetings, where name and people are editable while recording.
 */
import { supabase } from '@/integrations/supabase/client';
import {
  start as startMeetingRecording,
  getSnapshot,
  updateDetails,
  type MeetingParticipant,
} from '@/lib/meetingRecorder';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Meeting 12 Dec 16:20" in local time. */
export function dateTimeTitle(d: Date = new Date()): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `Meeting ${d.getDate()} ${MONTHS[d.getMonth()]} ${hh}:${mm}`;
}

export const CALENDAR_TIMEOUT_MS = 3000;

export interface CalendarNowEvent {
  summary: string;
  start: string;
  end: string;
  attendees: { email: string; name?: string }[];
}

/** Of the events running at `now`, the one that started most recently. */
export function pickCurrentEvent(events: CalendarNowEvent[], now = Date.now()): CalendarNowEvent | null {
  const running = events.filter((e) => {
    const s = Date.parse(e.start);
    const en = Date.parse(e.end);
    return Number.isFinite(s) && Number.isFinite(en) && s <= now && en > now;
  });
  running.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return running[0] ?? null;
}

function nameFromEmail(email: string): string {
  const local = email.split('@')[0] || email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function attendeesToParticipants(attendees: CalendarNowEvent['attendees']): MeetingParticipant[] {
  return attendees
    .filter((a) => a.email)
    .map((a) => ({ name: (a.name || '').trim() || nameFromEmail(a.email), email: a.email }));
}

/** The calendar event happening now, or null (not connected, none, error, too slow). */
export async function lookupCalendarNow(timeoutMs = CALENDAR_TIMEOUT_MS): Promise<CalendarNowEvent | null> {
  const lookup = (async () => {
    try {
      const { data, error } = await supabase.functions.invoke('focusos-calendar-now', { body: {} });
      if (error || !data?.connected || !Array.isArray(data.events)) return null;
      return pickCurrentEvent(data.events as CalendarNowEvent[]);
    } catch {
      return null;
    }
  })();
  const timer = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
  return Promise.race([lookup, timer]);
}

/* Sessions whose name / people the user has edited: the calendar never overwrites those. */
const editedTitle = new Set<string>();
const editedPeople = new Set<string>();

/** The Meetings page calls this when the user edits a live session's details. */
export function markDetailsEdited(sessionId: string, field: 'title' | 'participants') {
  (field === 'title' ? editedTitle : editedPeople).add(sessionId);
}

let inFlight = false;

/**
 * Start a meeting recording now. Call straight from the click handler (nothing is
 * awaited before the recorder's start, so the mic prompt keeps the user gesture).
 * Resolves true when recording started.
 */
export async function startQuickRecording(opts?: {
  projectId?: string | null;
  /** A calendar event already known (the Meetings "Happening now" card): its title
   *  and guests are used from the first frame and no second lookup is made. */
  event?: CalendarNowEvent | null;
}): Promise<boolean> {
  if (inFlight) return false;
  // One recording only: a tap while a session is live or starting does nothing.
  const phase = getSnapshot().phase;
  if (phase === 'recording' || phase === 'paused') return false;
  inFlight = true;
  const known = opts?.event ?? null;
  const startedPromise = startMeetingRecording({
    title: known?.summary.trim() || dateTimeTitle(),
    projectId: opts?.projectId ?? null,
    participants: known ? attendeesToParticipants(known.attendees) : [],
  });
  if (known) {
    try {
      return await startedPromise;
    } finally {
      inFlight = false;
    }
  }
  // Asked in parallel with the mic prompt; the 3 s budget counts from the moment
  // recording is live, so a slow permission prompt does not eat it.
  const calendarRaw = lookupCalendarNow(60_000);
  let ok = false;
  try {
    ok = await startedPromise;
  } finally {
    inFlight = false;
  }
  if (!ok) return false;
  const sessionId = getSnapshot().sessionId;
  if (!sessionId) return true;
  const calendarPromise = Promise.race([
    calendarRaw,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), CALENDAR_TIMEOUT_MS)),
  ]);
  void calendarPromise.then((event) => {
    if (!event) return;
    const patch: { title?: string; participants?: MeetingParticipant[] } = {};
    if (event.summary.trim() && !editedTitle.has(sessionId)) patch.title = event.summary.trim();
    const people = attendeesToParticipants(event.attendees);
    if (people.length > 0 && !editedPeople.has(sessionId)) patch.participants = people;
    if (patch.title !== undefined || patch.participants) updateDetails(sessionId, patch);
  });
  return true;
}
