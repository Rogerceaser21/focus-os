import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DialogTitle } from '@/components/ui/dialog';
import { TouchDialog, TouchDialogContent } from '@/components/ui/touch-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useIsMobile } from '@/hooks/use-mobile';
import { useMeetingRecorder, getSessionDetails, updateDetails, registerDetailsFlusher } from '@/lib/meetingRecorder';
import { markDetailsEdited } from '@/lib/quickRecord';

/**
 * NAME AND NOTES WHILE RECORDING (Focus OS task 8e67e8e5, 2026-12-12; mock-up
 * handoff/mockups/meeting-notes-2026-12-12/index.html, step 2).
 *
 * Opened from the recording pill's pencil, over the page the user is on (no
 * navigation). Phone: the bottom sheet of the phone read view (.lg-readsheet: same
 * surface, same in/out keyframes, same drag-to-close on the handle). Desktop
 * (768+): the house centred dialog. Built on TouchDialog, required for text fields
 * on iOS (selection handles).
 *
 * Typing stays in this sheet's own state and goes to the recorder session
 * (updateDetails, which mirrors it to localStorage) SAVE_DELAY_MS after the last
 * keystroke (task a51335b0, 2026-12-14: a write plus a recorder notification on
 * every keystroke woke the pill, banner and pages each time). It is also saved at
 * once when the sheet closes (any way), the page goes hidden or away (pagehide),
 * and before Stop or the final save read the details (registerDetailsFlusher), so
 * no character is ever lost. Notes still land while the final save runs (status
 * read, process-meeting); the name is fixed once process-meeting is sent.
 * "Saving..." shows while unsaved text exists; "Saved" only when the session holds
 * what the boxes show; "Not saved" when it refused it (e.g. a name typed too late).
 * The sheet never pauses or stops the recording.
 *
 * Seeding: once per open (a state latch keyed on the open session), never from the
 * recorder's detailsSeq bumps that our own typing causes.
 */

const DRAG_CLOSE_PX = 110;
/** Pause after the last keystroke before the typed text is saved to the session. */
const SAVE_DELAY_MS = 400;

const formatTimer = (seconds: number) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${h > 0 ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

interface MeetingNotesSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const MeetingNotesSheet = ({ open, onOpenChange }: MeetingNotesSheetProps) => {
  const { snap, elapsedSeconds } = useMeetingRecorder();
  const isMobile = useIsMobile();
  const sessionId =
    snap.sessionId && (snap.phase === 'recording' || snap.phase === 'paused' || snap.phase === 'saving')
      ? snap.sessionId
      : null;
  const shown = open && !!sessionId;

  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  // 'saving' while typed text is not yet in the recorder session; 'failed' when the
  // session refused it (the save already ended, or the name came after process-meeting).
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [seededFor, setSeededFor] = useState<string | null>(null);
  const seedKey = shown ? sessionId : null;
  if (seedKey !== seededFor) {
    setSeededFor(seedKey);
    if (seedKey) {
      const d = getSessionDetails(seedKey);
      setTitle(d?.title ?? '');
      setNotes(d?.notes ?? '');
      setSaveState('saved');
    }
  }

  // The typed values not yet saved, and the last typed values (handler data, read by
  // the flush; never by render).
  const pendingRef = useRef<{ sessionId: string; title?: string; notes?: string } | null>(null);
  const typedRef = useRef<{ sessionId: string; title?: string; notes?: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Save what is typed to the recorder session now (no-op when nothing is unsaved). */
  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const p = pendingRef.current;
    pendingRef.current = null;
    if (!p) return;
    const { sessionId: sid, ...patch } = p;
    updateDetails(sid, patch);
    // "Saved" only when the session holds what the boxes show: a name refused after
    // process-meeting was sent keeps "Not saved" while the box differs.
    const d = getSessionDetails(sid);
    const typed = typedRef.current?.sessionId === sid ? typedRef.current : null;
    const held =
      !!d &&
      (typed?.title === undefined || typed.title === d.title) &&
      (typed?.notes === undefined || typed.notes === d.notes);
    setSaveState(held ? 'saved' : 'failed');
  }, []);

  const push = (patch: { title?: string; notes?: string }) => {
    if (!sessionId) return;
    // At once, so a late calendar answer never renames a meeting being named.
    if (patch.title !== undefined) markDetailsEdited(sessionId, 'title');
    if (pendingRef.current && pendingRef.current.sessionId !== sessionId) flush();
    pendingRef.current = { ...(pendingRef.current ?? { sessionId }), ...patch };
    typedRef.current = { ...(typedRef.current?.sessionId === sessionId ? typedRef.current : { sessionId }), ...patch };
    setSaveState('saving');
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
  };

  // Stop and the final save flush us first; the page going hidden or away flushes
  // too (a reload, a tab switch, the phone locking); unmount flushes last.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    const unregister = registerDetailsFlusher(flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      unregister();
      flush();
    };
  }, [flush]);

  // Closed by anything other than our own close (navigation to /meetings, the
  // session ending): save before paint.
  useLayoutEffect(() => {
    if (shown) return;
    flush();
    typedRef.current = null; // the next open seeds from the session again
  }, [shown, flush]);

  /** Every close path of the sheet (Done, Escape, the dim, drag down) saves first. */
  const close = (next: boolean) => {
    if (!next) flush();
    onOpenChange(next);
  };

  const contentRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ y: number; t: number; dy: number; id: number } | null>(null);
  const onDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, a, input, textarea')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const onDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = contentRef.current;
    if (!d || !el || e.pointerId !== d.id) return;
    d.dy = Math.max(0, e.clientY - d.y);
    el.style.transition = 'none';
    el.style.transform = `translateY(${d.dy}px)`;
  };
  const onDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = contentRef.current;
    dragRef.current = null;
    if (!d || !el || e.pointerId !== d.id) return;
    const v = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > DRAG_CLOSE_PX || (v > 0.6 && d.dy > 30)) {
      el.style.setProperty('--read-drag', `${d.dy}px`);
      close(false);
      return;
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.style.transition = reduce ? 'none' : 'transform 450ms cubic-bezier(0.34, 1.56, 0.64, 1)';
    el.style.transform = '';
  };
  const dragHandlers = isMobile
    ? { onPointerDown: onDragStart, onPointerMove: onDragMove, onPointerUp: onDragEnd, onPointerCancel: onDragEnd }
    : {};

  const paused = snap.phase === 'paused';
  const saving = snap.phase === 'saving';
  const statusColour = paused ? 'text-amber-500' : 'text-destructive';
  const statusWord = saving ? 'Saving the recording' : paused ? 'Paused' : 'Recording';

  return (
    <TouchDialog open={shown} onOpenChange={close}>
      <TouchDialogContent
        ref={contentRef}
        data-testid="meeting-notes-sheet"
        aria-describedby={undefined}
        className={
          isMobile
            ? 'lg-readsheet flex flex-col gap-3 w-full max-w-none left-0 right-0 bottom-0 top-auto translate-x-0 translate-y-0 px-[18px] pt-2 sm:rounded-none [&>button.absolute]:hidden'
            : 'flex flex-col gap-3 w-full max-w-xl [&>button.absolute]:hidden'
        }
        style={isMobile ? undefined : { maxHeight: 'min(640px, calc(100vh - 80px))' }}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {isMobile && (
          <div className="lg-readsheet-grab py-1.5 -mt-1 cursor-grab" data-notes-handle {...dragHandlers}>
            <div className="mx-auto w-10 h-[5px] rounded-full bg-foreground/20" />
          </div>
        )}
        <div className={`flex items-center gap-2 ${isMobile ? 'lg-readsheet-grab' : ''}`} {...dragHandlers}>
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {!paused && !saving && <span className="absolute inline-flex h-full w-full rounded-full bg-destructive opacity-60 animate-ping" />}
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${paused ? 'bg-amber-500' : 'bg-destructive'}`} />
          </span>
          <DialogTitle className={`text-sm font-semibold ${statusColour}`}>
            <span data-testid="meeting-notes-status">{statusWord}</span>{' '}
            <span className="font-mono" data-testid="meeting-notes-time">{formatTimer(elapsedSeconds)}</span>
          </DialogTitle>
          <Button
            type="button"
            variant="ghost"
            className="ml-auto h-11 px-3 text-primary font-semibold text-base"
            data-testid="meeting-notes-done"
            onClick={() => close(false)}
          >
            Done
          </Button>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Meeting name</span>
          <Input
            aria-label="Meeting name"
            data-testid="meeting-notes-name"
            value={title}
            placeholder="Name this meeting"
            onChange={(e) => {
              setTitle(e.target.value);
              push({ title: e.target.value });
            }}
            className="h-11 text-base"
          />
        </label>
        <label className="flex flex-col gap-1.5 flex-1 min-h-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Notes</span>
          <textarea
            aria-label="Meeting notes"
            data-testid="meeting-notes-text"
            value={notes}
            placeholder="Type notes as the meeting goes. The summary will use them."
            onChange={(e) => {
              setNotes(e.target.value);
              push({ notes: e.target.value });
            }}
            className="flex-1 w-full min-h-[160px] resize-none overflow-y-auto overscroll-contain rounded-md border border-input bg-background px-3 py-3 text-base leading-[1.3] ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            style={isMobile ? undefined : { minHeight: 260 }}
          />
        </label>
        {/* "Not saved" keeps the label colour (text-destructive measured 3.8:1 at 12 px); the words say it. */}
        <p
          className={`text-xs text-right text-muted-foreground ${saveState === 'failed' ? 'font-semibold' : ''}`}
          data-testid="meeting-notes-saved"
          data-state={saveState}
          role="status"
        >
          {saveState === 'saving' ? 'Saving...' : saveState === 'failed' ? 'Not saved' : 'Saved'}
        </p>
      </TouchDialogContent>
    </TouchDialog>
  );
};

export default MeetingNotesSheet;
