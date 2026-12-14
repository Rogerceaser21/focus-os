import { useState, useEffect, useRef, useCallback, useContext } from 'react';
import { DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { TouchDialog, TouchDialogContent } from '@/components/ui/touch-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GrowTextarea } from '@/components/TaskListItem';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Task, TaskPriority, TaskStatus } from '@/types/task';
import { Plus, Calendar as CalendarIcon } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { ImageViewer } from '@/components/ImageViewer';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSidebar } from '@/components/ui/sidebar';
import { SidePanel } from '@/components/SidePanel';
import { uploadTaskImage, getImageDisplayUrl } from '@/lib/taskImageStorage';
import { supabase } from '@/integrations/supabase/client';
import { useMeetingRecordingActive } from '@/lib/meetingRecorder';
import { UNSAFE_NavigationContext } from 'react-router-dom';
import { setUnsavedAsker } from '@/lib/unsavedGuard';
import {
  noteDraft, adoptDraft, closeDraft, markDraftOpen, releaseDraftOpen, markDraftCreating, clearDraftCreating,
  draftsEnabled, liveDraftFields, isDraftCreating, isDraftClosed, type DraftItem,
} from '@/lib/taskDrafts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

// Save timing (task A1). Shipped defaults: each save attempt gets 10 s; after a failed or
// unanswered attempt the next one waits 2, 5, 10, 30 s, then every 60 s. Specs may override
// them through window.__focusosAddTaskTiming (read once, the first time a save starts).
interface SaveTiming { timeoutMs: number; delaysMs: number[] }
const DEFAULT_TIMING: SaveTiming = { timeoutMs: 10_000, delaysMs: [2_000, 5_000, 10_000, 30_000, 60_000] };
let timingCache: SaveTiming | null = null;
const saveTiming = (): SaveTiming => {
  if (timingCache) return timingCache;
  const o = (typeof window !== 'undefined' ? (window as any).__focusosAddTaskTiming : null) || {};
  timingCache = {
    timeoutMs: typeof o.timeoutMs === 'number' ? o.timeoutMs : DEFAULT_TIMING.timeoutMs,
    delaysMs: Array.isArray(o.delaysMs) && o.delaysMs.length ? o.delaysMs : DEFAULT_TIMING.delaysMs,
  };
  return timingCache;
};

interface Project {
  id: string;
  name: string;
  color: string;
}

interface AddTaskDialogProps {
  // Returns true only when the row was really saved (a duplicate-key reply for the
  // task's own id counts as saved: an earlier attempt landed). AddTaskDialog bounds
  // each call to 10 s, aborts `signal` when it gives up, and retries with the SAME
  // task id until a call returns true; the panel never closes before that.
  onAddTask: (task: Task, opts?: { signal?: AbortSignal }) => Promise<boolean>;
  selectedProjectId?: string | null;
  selectedSpecialList?: string | null;
  projects?: Project[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
  desktopDocked?: boolean;
  /** The meeting page's Add Task: the draft (and the task) carry this meeting id. */
  meetingId?: string;
  /**
   * Restore an unsaved draft (A2): a new nonce fills the panel with the draft and keeps its id.
   * Opening with one fills it at once; a panel that already holds text asks "Replace the text in
   * the panel?" first.
   */
  restoreRequest?: { nonce: number; draft: DraftItem } | null;
  /**
   * The panel did not take the newest Restore ("Keep my text", or a Create still being retried). It
   * hands back the Restore it still holds (null for a plain opening), so the parent's request names
   * what the panel shows and a remount (size change across 768 px) never fills the declined draft.
   */
  onRestoreDeclined?: (held: { nonce: number; draft: DraftItem } | null) => void;
  /**
   * The Today list's shown day (local midnight, epoch ms) when its day stepper is on another
   * day. With selectedSpecialList 'today' a new task's due date defaults to this day instead
   * of today. Omitted = today.
   */
  todayListDay?: number;
}

export const AddTaskDialog = ({
  onAddTask,
  selectedProjectId,
  selectedSpecialList,
  projects = [],
  open: controlledOpen,
  onOpenChange,
  showTrigger = true,
  desktopDocked = false,
  meetingId,
  todayListDay,
  restoreRequest,
  onRestoreDeclined,
}: AddTaskDialogProps) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = onOpenChange || setInternalOpen;
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [startDate, setStartDate] = useState<Date>();
  const [endDate, setEndDate] = useState<Date>();
  const [dueDate, setDueDate] = useState<Date>();
  // True while dueDate holds the Today list's automatic default (not a date the person picked):
  // such a date follows the shown day at every opening; a picked one is kept (ruling 10 Dec).
  const [dueDateAuto, setDueDateAuto] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [currentImageIndex, setCurrentImageIndex] = useState(0);
  const [projectId, setProjectId] = useState<string | undefined>(selectedProjectId || undefined);
  // A2 drafts. `draftId` is made when the panel opens and is the task's id too (A1 retries with it),
  // so Restore + Create can never make a second task. All during-render latches are STATE.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [openSeen, setOpenSeen] = useState(false);
  const [restoredOpening, setRestoredOpening] = useState(false);
  const [restoredMeetingId, setRestoredMeetingId] = useState<string | null>(null);
  // Newest Restore nonce this panel has seen (nonces only grow; an older one is never replayed).
  const [handledRestore, setHandledRestore] = useState(0);
  // The Restore this opening shows now (null for a plain opening), and one it declined (to hand back).
  const [heldRestore, setHeldRestore] = useState<{ nonce: number; draft: DraftItem } | null>(null);
  const [declined, setDeclined] = useState<{ nonce: number } | null>(null);
  const [replaceAsk, setReplaceAsk] = useState<{ nonce: number; draft: DraftItem } | null>(null);
  const [prevSelectedProjectId, setPrevSelectedProjectId] = useState(selectedProjectId);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const isMobile = useIsMobile();
  const sidebar = useSidebar();
  const prevSidebarOpen = useRef<boolean | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // Save engine (task A1). `phase`: idle (nothing pending), saving (an attempt is in
  // flight), retrying (waiting for the next attempt). `failed` is set by the NEWEST
  // attempt only and drives the "Not saved, retrying" label. While a save is pending the
  // fields are read-only, so what is confirmed saved is exactly what is on screen.
  const [phase, setPhase] = useState<'idle' | 'saving' | 'retrying'>('idle');
  const [failed, setFailed] = useState(false);
  const pendingRef = useRef<Task | null>(null);
  const attemptRef = useRef(0);
  const retryIndexRef = useRef(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const attemptStartedAtRef = useRef(0);
  const onAddTaskRef = useRef(onAddTask);
  onAddTaskRef.current = onAddTask;
  // "Discard this task?" question: open flag, and what to do after Discard.
  const [confirmOpen, setConfirmOpen] = useState(false);
  const afterDiscardRef = useRef<(() => void) | null>(null);
  const saving = phase === 'saving';
  const pending = phase !== 'idle';

  const MAX_IMAGES = 8;

  // Unconfirmed text: the panel is open and holds something the person typed or added
  // (the auto-filled Today due date does not count), or a save is still pending.
  const holdsText = title.trim() !== '' || description.trim() !== '' || images.length > 0;
  const unsaved = open && (pending || holdsText);

  // Every field back to its default (the project is set by the caller). A new opening that is not a
  // Restore starts from these, so nothing of an earlier opening (a restored draft's priority or
  // dates included) carries into it; the Today due date is then filled by the effect below.
  const resetFields = () => {
    setTitle('');
    setDescription('');
    setPriority('medium');
    setStatus('todo');
    setStartDate(undefined);
    setEndDate(undefined);
    setDueDate(undefined);
    setDueDateAuto(false);
    setImages([]);
  };

  // A2: fill the panel from a draft and take over its id (the draft row is already on the server;
  // the parent adopted it into the draft store when Restore was clicked). The fields come from the
  // store's live entry for that id when there is one: after a remount (a size change across 768 px)
  // it holds the newest text, and the Restore snapshot is older (skeptic round 3, 10 Dec).
  const fillFromDraft = (req: { nonce: number; draft: DraftItem }) => {
    const d = req.draft;
    const f = liveDraftFields(d.id) ?? d;
    setTitle(f.title);
    setDescription(f.description);
    setPriority((['low', 'medium', 'high', 'urgent'].includes(f.priority ?? '') ? f.priority : 'medium') as TaskPriority);
    setStatus('todo');
    setStartDate(f.startDate);
    setEndDate(f.endDate);
    setDueDate(f.dueDate);
    setDueDateAuto(false);
    setImages([]);
    setProjectId(f.projectId && projects.some((p) => p.id === f.projectId) ? f.projectId : undefined);
    setRestoredMeetingId(f.meetingId);
    setRestoredOpening(true);
    setHeldRestore(req);
    setDraftId(d.id);
  };

  // The automatic due date (local midnight): the Today list's shown day (its day stepper) while
  // the Today list is open, else today. A stepped day never leaves the Today list.
  const autoDueDay = () => {
    const day = selectedSpecialList === 'today' && todayListDay !== undefined ? new Date(todayListDay) : new Date();
    day.setHours(0, 0, 0, 0);
    return day;
  };

  // Opening and closing, and a Restore that arrives while open: derived during render (state
  // latches, never refs). Opening makes the panel's id (one per opening) or takes the restored one.
  if (open && !openSeen) {
    setOpenSeen(true);
    const fresh = restoreRequest && restoreRequest.nonce > handledRestore ? restoreRequest : null;
    if (fresh) setHandledRestore(fresh.nonce);
    // A remount while the old panel still retries this draft's Create: that panel finishes it; this
    // one opens as a plain panel (never a second editable copy of a task being saved).
    // A closed draft (its Create confirmed, or discarded) is never filled again, by any panel.
    const r = fresh && !isDraftCreating(fresh.draft.id) && !isDraftClosed(fresh.draft.id) ? fresh : null;
    if (r) {
      fillFromDraft(r);
    } else {
      // Only an opening after a RESTORED one starts from the defaults (so a restored draft's
      // priority or dates never carry into a new task). Otherwise exactly as before A2: a priority or
      // date set with no text is still there (6063ab9; ruling 10 Dec). Text is always empty here.
      if (restoredOpening) resetFields();
      // An automatic Today due date left from an earlier opening moves to the day shown now,
      // before the first paint (a picked date is kept; the effect below fills an empty one).
      // Outside the Today list it goes back to today (as on 1fe974c): a stepped day never
      // leaves the Today list.
      else if (dueDateAuto) {
        const day = autoDueDay();
        if (!dueDate || dueDate.getTime() !== day.getTime()) setDueDate(day);
      }
      setDraftId(crypto.randomUUID());
      setRestoredOpening(false);
      setRestoredMeetingId(null);
      setHeldRestore(null);
      setProjectId(selectedProjectId || undefined);
    }
  } else if (!open && openSeen) {
    setOpenSeen(false);
    setReplaceAsk(null);
  } else if (open && restoreRequest && restoreRequest.nonce > handledRestore) {
    setHandledRestore(restoreRequest.nonce);
    // A closed draft is never filled again. While a Create is being retried the fields are frozen:
    // Restore does nothing then.
    if (isDraftClosed(restoreRequest.draft.id)) { /* used up: nothing to fill */ }
    else if (pending) setDeclined({ nonce: restoreRequest.nonce });
    else if (holdsText) setReplaceAsk(restoreRequest);
    else fillFromDraft(restoreRequest);
  }
  if (selectedProjectId !== prevSelectedProjectId) {
    setPrevSelectedProjectId(selectedProjectId);
    if (open && !restoredOpening) setProjectId(selectedProjectId || undefined);
  }
  const draftMeetingId = meetingId ?? restoredMeetingId ?? null;
  // Meeting notes B (2026-12-12): while a meeting records, a new task joins it (Index
  // links it after the save). A task already tied to a meeting keeps that one.
  const recordingNow = useMeetingRecordingActive();
  const willLinkToMeeting = recordingNow && !draftMeetingId;

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);

  useEffect(() => {
    if (isMobile) return;

    if (open) {
      prevSidebarOpen.current = sidebar.open;
      sidebar.setOpen(false);
    } else if (prevSidebarOpen.current !== null) {
      sidebar.setOpen(prevSidebarOpen.current);
      prevSidebarOpen.current = null;
    }

    return () => {
      if (!isMobile && prevSidebarOpen.current !== null) {
        sidebar.setOpen(prevSidebarOpen.current);
        prevSidebarOpen.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isMobile]);

  useEffect(() => {
    // Fill an empty due date, or move an automatic one to the day shown now (a Cancel then a step
    // of the day stepper, or a new day); a date the person picked is never touched.
    if (open && !restoredOpening && !pending && selectedSpecialList === 'today' && (!dueDate || dueDateAuto)) {
      const day = autoDueDay();
      if (!dueDate || dueDate.getTime() !== day.getTime()) setDueDate(day);
      if (!dueDateAuto) setDueDateAuto(true);
    } else if (open && !restoredOpening && !pending && selectedSpecialList !== 'today' && dueDate && dueDateAuto) {
      // The panel left the Today list while open: an automatic date goes back to today (never a
      // stepped day outside the Today list; on 1fe974c it was always today here).
      const day = autoDueDay();
      if (dueDate.getTime() !== day.getTime()) setDueDate(day);
    }
  }, [open, restoredOpening, pending, selectedSpecialList, dueDate, dueDateAuto, todayListDay]);

  // Auto-focus the Title field when the dialog/side panel opens.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const el = titleInputRef.current;
      // Never take the focus from a field the person is already typing in.
      const active = document.activeElement as HTMLElement | null;
      if (active && active !== el && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) return;
      el?.focus();
      // A restored draft: caret at the end, never the whole title selected (typing would replace it).
      if (el && el.value) el.setSelectionRange(el.value.length, el.value.length);
    }, 100);
    return () => clearTimeout(t);
  }, [open]);

  const uploadImageFile = useCallback(async (file: File | Blob) => {
    if (!userId) {
      toast.error('Not authenticated');
      return;
    }
    try {
      setUploading(true);
      const path = await uploadTaskImage(file, userId);
      setImages((prev) => [...prev, path]);
      toast.success('Image uploaded successfully');
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload image');
    } finally {
      setUploading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!open) return;

    const handleGlobalPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          if (images.length >= MAX_IMAGES) {
            toast.error('Maximum 8 images per task');
            return;
          }

          e.preventDefault();
          const blob = items[i].getAsFile();
          if (blob) {
            uploadImageFile(blob);
          }
          break;
        }
      }
    };

    document.addEventListener('paste', handleGlobalPaste);
    return () => document.removeEventListener('paste', handleGlobalPaste);
  }, [open, images, uploadImageFile]);

  // A2: the panel's newest fields go to the draft store (it writes nothing for blank text, and
  // saves about 1 s after the last change). Probe the drafts table early.
  useEffect(() => { void draftsEnabled(); }, []);
  const draftProjectId = projectId || selectedProjectId || null;
  useEffect(() => {
    if (!open || !draftId) return;
    noteDraft(draftId, { title, description, priority, projectId: draftProjectId, meetingId: draftMeetingId, dueDate, startDate, endDate });
  }, [open, draftId, title, description, priority, draftProjectId, draftMeetingId, dueDate, startDate, endDate]);
  // A declined Restore: the parent's request goes back to the one this panel still shows.
  useEffect(() => {
    if (declined) onRestoreDeclined?.(heldRestore);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [declined]);
  // The draft shown here is never offered in the "Unsaved draft" list. Letting go of it (closed,
  // replaced, or the panel left the screen) sends any waiting text at once.
  useEffect(() => {
    if (!open || !draftId) return;
    markDraftOpen(draftId);
    return () => releaseDraftOpen(draftId);
  }, [open, draftId]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    const remaining = MAX_IMAGES - images.length;
    if (remaining <= 0) {
      toast.error('Maximum 8 images per task');
      return;
    }

    const filesToAdd = Array.from(files).slice(0, remaining);
    for (const file of filesToAdd) {
      await uploadImageFile(file);
    }
    if (files.length > remaining) {
      toast.warning(`Only added ${remaining} images (limit: 8)`);
    }
  };

  const handleRemoveImage = (index: number) => {
    setImages(images.filter((_, i) => i !== index));
    toast.success('Image removed');
  };

  const handleImageClick = (index: number) => {
    setCurrentImageIndex(index);
    setViewerOpen(true);
  };

  const clearRetryTimer = () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryTimerRef.current = null;
  };

  const resetForm = () => {
    resetFields();
    setProjectId(selectedProjectId || undefined);
  };

  // Stop everything pending: later replies of any attempt are ignored from here on.
  const stopPending = () => {
    pendingRef.current = null;
    attemptRef.current += 1;
    clearRetryTimer();
    abortRef.current?.abort();
    abortRef.current = null;
    retryIndexRef.current = 0;
    setPhase('idle');
    setFailed(false);
  };

  const runAttempt = () => {
    const task = pendingRef.current;
    if (!task) return;
    clearRetryTimer();
    abortRef.current?.abort();
    const n = ++attemptRef.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    attemptStartedAtRef.current = Date.now();
    setPhase('saving');
    const { timeoutMs } = saveTiming();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const call = onAddTaskRef.current(task, { signal: ctrl.signal }).then(
      (ok) => (ok ? 'ok' as const : 'fail' as const),
      () => 'fail' as const,
    );
    Promise.race([call, timedOut]).then((result) => {
      clearTimeout(timer);
      // Only the newest attempt may change what the panel shows.
      if (n !== attemptRef.current || pendingRef.current !== task) return;
      if (result === 'ok') {
        pendingRef.current = null;
        abortRef.current = null;
        retryIndexRef.current = 0;
        setPhase('idle');
        setFailed(false);
        // Saved: the draft has done its job (deleted now, and again after an upsert in flight).
        closeDraft(task.id);
        // A panel that has left the screen must not close whatever Add Task is open now.
        if (mountedRef.current) {
          resetForm();
          setOpen(false);
        }
        toast.success('Task created successfully');
        return;
      }
      ctrl.abort();
      setFailed(true);
      setPhase('retrying');
      const { delaysMs } = saveTiming();
      const delay = delaysMs[Math.min(retryIndexRef.current, delaysMs.length - 1)];
      retryIndexRef.current += 1;
      retryTimerRef.current = setTimeout(runAttempt, delay);
    });
  };
  const runAttemptRef = useRef(runAttempt);
  runAttemptRef.current = runAttempt;

  // Network back or the page visible again (a Mac waking up): try at once instead of
  // waiting for the next delay. Two events arriving together start one attempt.
  useEffect(() => {
    if (!pending) return;
    const now = () => {
      if (!pendingRef.current) return;
      if (Date.now() - attemptStartedAtRef.current < 500) return;
      runAttemptRef.current();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') now(); };
    window.addEventListener('online', now);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', now);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pending]);

  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // No unmount clean-up on purpose: if the panel leaves the screen while a save is pending
  // (a window resized across the phone/desktop size, browser Back), the retry loop runs on
  // with the same task id until the row is saved ("Task created successfully" still shows).
  // Only Discard stops a pending save.

  const handleSubmit = async () => {
    if (!title.trim()) {
      toast.error('Please enter a task title');
      return;
    }
    if (pending) {
      // "Retry now" while waiting for the next attempt.
      if (phase === 'retrying') runAttempt();
      return;
    }

    // One id for this task across every attempt, so a retry after a lost reply can
    // never create a second row. It is the id the panel made when it opened (A2: the draft's id),
    // so a restored draft's Create can never make a second task either.
    const id = draftId ?? crypto.randomUUID();
    // While the Create is retried the draft stays as the safety copy, never offered in the list.
    markDraftCreating(id);
    pendingRef.current = {
      id,
      meetingId: draftMeetingId ?? undefined,
      title,
      description,
      priority,
      status,
      startDate,
      endDate,
      dueDate,
      images,
      timer: {
        totalSeconds: 0,
        isRunning: false,
      },
      projectId: projectId || selectedProjectId || undefined,
    };
    retryIndexRef.current = 0;
    setFailed(false);
    runAttempt();
  };

  // Every close (X, Cancel, Escape, a tap on the dim) comes through here: with unconfirmed
  // text the panel asks first.
  const askThen = (proceed: () => void) => {
    afterDiscardRef.current = proceed;
    setConfirmOpen(true);
  };
  const requestClose = () => {
    if (unsaved) askThen(() => {});
    else {
      // Nothing typed (or typed and emptied): any draft row of this opening goes too.
      if (draftId) closeDraft(draftId);
      setOpen(false);
    }
  };
  const handleOpenChange = (next: boolean) => {
    if (next) setOpen(true);
    else requestClose();
  };
  const discardAndProceed = () => {
    const proceed = afterDiscardRef.current;
    afterDiscardRef.current = null;
    setConfirmOpen(false);
    stopPending();
    // Explicit discard: the draft goes too (deleted now, and again after an upsert in flight).
    if (draftId) { clearDraftCreating(draftId); closeDraft(draftId); }
    resetForm();
    setOpen(false);
    proceed?.();
  };

  // While unsaved: other parts of the app ask before replacing the panel, in-app
  // navigation to another page asks first, and a reload or tab close gets the browser's
  // own warning.
  const askThenRef = useRef(askThen);
  askThenRef.current = askThen;
  const { navigator } = useContext(UNSAFE_NavigationContext);
  useEffect(() => {
    if (!unsaved) return;
    setUnsavedAsker((proceed) => askThenRef.current(proceed));
    const nav = navigator as any;
    const origPush = nav.push;
    const origReplace = nav.replace;
    const leaves = (to: any) => {
      const path = typeof to === 'string' ? to.split(/[?#]/)[0] : to?.pathname;
      return !!path && path !== window.location.pathname;
    };
    const wrap = (orig: (...a: any[]) => void) => function (this: any, to: any, ...rest: any[]) {
      if (leaves(to)) {
        askThenRef.current(() => orig.call(nav, to, ...rest));
        return;
      }
      return orig.call(nav, to, ...rest);
    };
    if (typeof origPush === 'function') nav.push = wrap(origPush);
    if (typeof origReplace === 'function') nav.replace = wrap(origReplace);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      setUnsavedAsker(null);
      if (typeof origPush === 'function') nav.push = origPush;
      if (typeof origReplace === 'function') nav.replace = origReplace;
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [unsaved, navigator]);

  // Desktop panel: Escape with the focus inside the panel closes it (asking first when
  // unsaved). Keys from portalled menus (Select, date picker) are not inside the panel.
  const handlePanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (!e.currentTarget.contains(e.target as Node)) return;
    e.preventDefault();
    requestClose();
  };

  const formContent = (
    <div className="space-y-4">
      <div>
        <Label htmlFor="title">Title *</Label>
        <Input ref={titleInputRef} id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Task title" readOnly={pending} />
      </div>

      <div>
        <Label htmlFor="description">Description</Label>
        {/* Grows one line at a time up to a cap (phone 40%, desktop 35% of the window), then scrolls
            inside. GrowTextarea sizes the box by CSS from an invisible copy of the text: no script
            measures it (2026-12-09). */}
        <GrowTextarea
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Task description"
          readOnly={pending}
          scrollable
          wrapperClassName={`min-w-0 ${isMobile ? 'max-h-[40vh]' : 'max-h-[35vh]'}`}
          sizeClassName={`border border-transparent px-3 py-2 text-base min-h-[90px] overflow-hidden ${isMobile ? 'max-h-[40vh]' : 'max-h-[35vh]'}`}
          className="min-h-0 h-auto resize-none"
        />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <Label htmlFor="project" className="text-xs">
            Project
          </Label>
          <Select disabled={pending} value={projectId || 'none'} onValueChange={(v) => setProjectId(v === 'none' ? undefined : v)}>
            <SelectTrigger id="project" className="text-xs h-9">
              <SelectValue placeholder="None" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: project.color }} />
                    <span className="truncate">{project.name}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label htmlFor="priority" className="text-xs">
            Priority
          </Label>
          <Select disabled={pending} value={priority} onValueChange={(v) => setPriority(v as TaskPriority)}>
            <SelectTrigger id="priority" className="text-xs h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="low">Low</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="high">High</SelectItem>
              <SelectItem value="urgent">Urgent</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label htmlFor="status" className="text-xs">
            Status
          </Label>
          <Select disabled={pending} value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
            <SelectTrigger id="status" className="text-xs h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todo">To Do</SelectItem>
              <SelectItem value="in-progress">In Progress</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <Label className="text-xs">Start Date</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" disabled={pending} className="w-full justify-start text-left font-normal text-xs h-9 px-2">
                <CalendarIcon className="mr-1 h-3 w-3 flex-shrink-0" />
                <span className="truncate">{startDate ? format(startDate, 'MMM d') : 'Pick'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0">
              <Calendar mode="single" selected={startDate} onSelect={setStartDate} />
            </PopoverContent>
          </Popover>
        </div>

        <div>
          <Label className="text-xs">End Date</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" disabled={pending} className="w-full justify-start text-left font-normal text-xs h-9 px-2">
                <CalendarIcon className="mr-1 h-3 w-3 flex-shrink-0" />
                <span className="truncate">{endDate ? format(endDate, 'MMM d') : 'Pick'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0">
              <Calendar mode="single" selected={endDate} onSelect={setEndDate} />
            </PopoverContent>
          </Popover>
        </div>

        <div>
          <Label className="text-xs">Due Date</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" disabled={pending} className="w-full justify-start text-left font-normal text-xs h-9 px-2">
                <CalendarIcon className="mr-1 h-3 w-3 flex-shrink-0" />
                <span className="truncate">{dueDate ? format(dueDate, 'MMM d') : 'Pick'}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0">
              <Calendar mode="single" selected={dueDate} onSelect={(d) => { setDueDate(d); setDueDateAuto(false); }} />
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <div>
        <Label htmlFor="image">Images (Optional - Max 8)</Label>
        <div className="space-y-2">
          {images.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {images.map((img, idx) => (
                <div key={idx} className="relative group">
                  <img
                    src={getImageDisplayUrl(img)}
                    alt={`Upload ${idx + 1}`}
                    className="w-full h-24 object-cover rounded border cursor-pointer hover:opacity-80 transition-opacity"
                    onClick={() => handleImageClick(idx)}
                  />
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => handleRemoveImage(idx)}
                    className="absolute top-1 right-1 bg-destructive text-destructive-foreground rounded-full w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-xs"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <input
            type="file"
            accept="image/*"
            multiple
            ref={fileInputRef}
            onChange={handleFileSelect}
            className="hidden"
            id="file-input"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            className="w-full"
            disabled={images.length >= MAX_IMAGES || uploading || pending}
          >
            📁 Choose from Gallery ({images.length}/{MAX_IMAGES})
          </Button>
          <p className="text-xs text-muted-foreground">Desktop: You can also paste images with Ctrl+V</p>
        </div>
      </div>
    </div>
  );

  // The save row: pinned at the bottom of the desktop panel (the body scrolls above it), after
  // the body on the phone dialog (same spacing as before).
  const formFooter = (
    <div className="flex flex-col items-end gap-2 pt-4">
        {willLinkToMeeting && (
          <p data-testid="add-task-meeting-link" className="text-xs text-muted-foreground flex items-center gap-1.5">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-destructive" aria-hidden />
            Will be linked to the meeting
          </p>
        )}
        {failed && (
          <p data-testid="add-task-save-status" role="status" className="text-sm text-destructive">
            Not saved, retrying
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={requestClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={uploading || saving} data-testid="add-task-submit">
            {uploading ? 'Uploading...' : saving ? 'Saving...' : phase === 'retrying' ? 'Retry now' : 'Create Task'}
          </Button>
        </div>
    </div>
  );

  const discardQuestion = (
    <AlertDialog open={confirmOpen} onOpenChange={(o) => { if (!o) { setConfirmOpen(false); afterDiscardRef.current = null; } }}>
      <AlertDialogContent data-testid="add-task-discard-question">
        <AlertDialogHeader>
          <AlertDialogTitle>Discard this task?</AlertDialogTitle>
          <AlertDialogDescription>
            {pending ? 'It is not saved yet and is still being retried.' : 'What you typed is not saved yet.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="add-task-keep-editing">Keep editing</AlertDialogCancel>
          <AlertDialogAction data-testid="add-task-discard" onClick={discardAndProceed}>Discard</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  // "Keep my text" (or Esc): hand back the Restore this panel still shows.
  const declineReplace = () => {
    if (replaceAsk) setDeclined({ nonce: replaceAsk.nonce });
  };
  // A2: Restore while the panel holds text asks first. Replace keeps the replaced text as a draft
  // of its own (its id is let go of, which sends any waiting text at once).
  const replaceQuestion = (
    <AlertDialog open={!!replaceAsk} onOpenChange={(o) => { if (!o) setReplaceAsk(null); }}>
      <AlertDialogContent data-testid="add-task-replace-question" onEscapeKeyDown={() => declineReplace()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Replace the text in the panel?</AlertDialogTitle>
          <AlertDialogDescription>
            What is in the panel now stays in your unsaved drafts.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="add-task-replace-keep" onClick={() => declineReplace()}>Keep my text</AlertDialogCancel>
          <AlertDialogAction
            data-testid="add-task-replace"
            onClick={() => { const r = replaceAsk; setReplaceAsk(null); if (r && !isDraftClosed(r.draft.id)) fillFromDraft(r); }}
          >
            Replace
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  const imageViewer = viewerOpen ? (
    <ImageViewer
      images={images.map(getImageDisplayUrl)}
      currentIndex={currentImageIndex}
      onClose={() => setViewerOpen(false)}
      onNavigate={setCurrentImageIndex}
    />
  ) : null;

  const triggerButton = showTrigger ? (
    <Button className="gap-2 border-2 shadow-lg shadow-primary/20" data-task-tour-step="add-task-button" onClick={() => setOpen(true)}>
      <Plus className="h-4 w-4" />
      <span className="hidden md:inline">Add Task</span>
      <span className="md:hidden">Add</span>
    </Button>
  ) : null;

  if (isMobile) {
    return (
      <>
        <TouchDialog open={open} onOpenChange={handleOpenChange}>
          {showTrigger && <DialogTrigger asChild>{triggerButton}</DialogTrigger>}
          <TouchDialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto sm:rounded-lg w-full sm:max-w-2xl mx-0 sm:mx-auto p-4 sm:p-6">
            <DialogHeader>
              <DialogTitle>Create New Task</DialogTitle>
            </DialogHeader>
            {formContent}
            {formFooter}
          </TouchDialogContent>
        </TouchDialog>
        {discardQuestion}
        {replaceQuestion}
        {imageViewer}
      </>
    );
  }

  if (desktopDocked) {
    return (
      <>
        {open && (
          <SidePanel open={open} onClose={requestClose} title="Create New Task" className="lg-add-panel" footer={<div onKeyDown={handlePanelKeyDown}>{formFooter}</div>}>
            <div onKeyDown={handlePanelKeyDown}>{formContent}</div>
          </SidePanel>
        )}
        {discardQuestion}
        {replaceQuestion}
        {imageViewer}
      </>
    );
  }

  return (
    <>
      {triggerButton}
      {imageViewer}
    </>
  );
};
