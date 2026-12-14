/**
 * "Happening now" card (Meetings page, Focus OS task f37480dc): when the user's
 * Google Calendar has an event on right now, a card at the top of the list shows
 * its title, time range and guest count, with a red Record button that starts
 * recording with THAT event's title and guests at once (no form, no second lookup).
 *
 * Asked on mount and whenever the tab becomes visible again. Hidden while there is
 * no answer yet (nothing reserved, so no layout jump while loading), for no event,
 * a calendar that is not connected, an error or an answer slower than 3 s, and
 * while a meeting is recording, paused or saving.
 */
import { useEffect, useRef, useState } from 'react';
import { Mic, CalendarClock, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { lookupCalendarNow, startQuickRecording, type CalendarNowEvent } from '@/lib/quickRecord';
import { useMeetingRecordingStarting } from '@/lib/meetingRecorder';
import { StartingLabel } from '@/components/StartingLabel';

/* One lookup in flight at a time (a remount or a fast visibility flip reuses it). */
let pending: Promise<CalendarNowEvent | null> | null = null;
function askCalendar(): Promise<CalendarNowEvent | null> {
  if (!pending) {
    pending = lookupCalendarNow().finally(() => {
      pending = null;
    });
  }
  return pending;
}

function hhmm(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function HappeningNowCard({ busy, projectId }: { busy: boolean; projectId?: string | null }) {
  const [event, setEvent] = useState<CalendarNowEvent | null>(null);
  const seqRef = useRef(0);
  const starting = useMeetingRecordingStarting();

  useEffect(() => {
    let alive = true;
    const ask = () => {
      const seq = ++seqRef.current;
      void askCalendar().then((ev) => {
        if (alive && seq === seqRef.current) setEvent(ev);
      });
    };
    ask();
    const onVisible = () => {
      if (document.visibilityState === 'visible') ask();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // An event that ended while the page sat open is no longer "now".
  const live = event && Date.parse(event.end) > Date.now() ? event : null;
  if (!live || busy) return null;

  const guests = live.attendees.filter((a) => a.email).length;
  return (
    <div className="lg-glasscard mt-3 mb-4 px-4 py-3 flex items-center gap-3" data-testid="happening-now-card">
      <CalendarClock className="h-5 w-5 shrink-0 text-destructive" aria-hidden />
      <div className="flex-1 min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Happening now</div>
        <div className="font-semibold truncate" data-testid="happening-now-title">
          {live.summary.trim() || 'Calendar event'}
        </div>
        <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
          <span data-testid="happening-now-time">
            {hhmm(live.start)} to {hhmm(live.end)}
          </span>
          <span className="inline-flex items-center gap-1" data-testid="happening-now-guests">
            <Users className="h-3 w-3" aria-hidden />
            {guests} {guests === 1 ? 'guest' : 'guests'}
          </span>
        </div>
      </div>
      <Button
        className="gap-2 shrink-0 bg-destructive text-destructive-foreground hover:bg-destructive/90"
        data-testid="happening-now-record"
        aria-disabled={starting || undefined}
        aria-busy={starting || undefined}
        onClick={() => {
          if (!starting) void startQuickRecording({ projectId: projectId ?? null, event: live });
        }}
      >
        <Mic className="h-4 w-4" />
        <StartingLabel idle="Record" starting={starting} testId="happening-now-record-label" />
      </Button>
    </div>
  );
}
