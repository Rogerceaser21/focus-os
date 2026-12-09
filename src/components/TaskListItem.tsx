import { Task, Project } from '@/types/task';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea, type TextareaProps } from '@/components/ui/textarea';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Play, Pause, Calendar, Clock, Image, Share2, CheckCircle2, Pencil, AlertTriangle, X, ExternalLink } from 'lucide-react';
import { HandToAI } from '@/components/icons/HandToAI';
import { HandoffToAIDialog } from '@/components/HandoffToAIDialog';
import type { AIProvider, ImageMode } from '@/lib/aiHandoff';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { ShareStatusPopover } from '@/components/ShareStatusPopover';
import { GoogleCalendarButton } from '@/components/GoogleCalendarButton';
import { useTimer } from '@/hooks/useTimer';
import { useTimerAlert } from '@/hooks/useTimerAlert';
import { useUserPreferences } from '@/hooks/useUserPreferences';
import { useAuth } from '@/hooks/useAuth';
import { useIsMobile } from '@/hooks/use-mobile';
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, forwardRef } from 'react';
import { format } from 'date-fns';
import { LinkifiedText } from '@/components/LinkifiedText';
import { parseLinks } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { dragCarriesFiles, imageFilesFromDrop } from '@/lib/taskImageAttach';
import { priorityColors, statusColors } from '@/lib/taskChipStyles';
import {
  cancelPendingTaskText, flushTaskText, getTaskTextSnapshot, installTaskTextAutosave, liveText, liveTextNow,
  noteHostText, normaliseText, scheduleTaskText, subscribeTaskText, type AutosaveStatus,
} from '@/lib/taskTextAutosave';

interface TaskListItemProps {
  task: Task;
  onUpdate: (task: Task) => void;
  onEditTask?: (task: Task) => void;
  /** Phone (below 768 px): one tap on the task opens the host's read view (Stage 4). Hosts that
   *  do not pass it keep the old phone behaviour (straight to the Edit form). */
  onViewTask?: (task: Task) => void;
  onEditTaskImages?: (task: Task) => void;
  onEditTaskDates?: (task: Task) => void;
  onAssignTask?: (task: Task) => void;
  onRequestChanges?: (task: Task) => void;
  onDismissChangeRequest?: (task: Task) => void;
  onDeleteTask?: (task: Task) => void | Promise<void>;
  globalViewMode: 'full' | 'compact' | 'minimal';
  isIndividuallyExpanded: boolean;
  onTaskClick: () => void;
  projects?: Project[];
  /** Sub-project caption (P4): set only when this row is showing inside a
   * PARENT project's view and the task actually lives in one of its subs. */
  scopeLabel?: { name: string; color: string };
  /** Set only on the ONE open task the user can attach photos to (Index decides).
   * Image files dropped on the card are handed here. Absent = the card ignores
   * file drags exactly as before. */
  onImageDrop?: (files: File[]) => void;
  /** The task is closing and its fold is still running (DraggableTaskList, Stage 3): keep the
   * OPEN markup on screen until the fold reaches the closed height, so the text is clipped by the
   * fold instead of vanishing. */
  foldClosing?: boolean;
  /** A3 (2026-12-09): the task is a real stored row, so its inline title and description boxes
   * save by themselves about 1 s after typing stops and when the page is left (see
   * src/lib/taskTextAutosave.ts). Hosts showing rows that are not stored yet (the Brain Dump
   * review list) leave it off and keep the blur-only save. */
  autosaveText?: boolean;
}

const AUTOSAVE_LABEL: Record<Exclude<AutosaveStatus, 'idle'>, string> = {
  saving: 'Saving...',
  saved: 'Saved',
  retrying: 'Not saved, retrying',
};
const NO_SUBSCRIBE = () => () => {};


// An inline edit box whose height CSS derives from its text (Igor, 2026-12-04: "it doesn't close, it
// moves"). The old autosize set height 'auto' and read scrollHeight, at mount and on every key: the
// box fell to one row for that read, a long open task lost hundreds of px, the browser cut the list's
// scroll position, and the text the user was working on left the screen. Here an invisible copy of
// the text sits in the same grid cell, so the cell (and the box stretched over it) is the text's
// height in the very frame the box appears and after every key, and no script ever measures it.
// `sizeClassName` must carry every class that sets the box's font, line height and padding, so the
// copy wraps exactly like the box. The copy uses the box's own line ends (CRLF/CR become LF) plus one
// trailing space, so a final empty line still counts. The open description read view ends with the
// same space (`after:content-['_']`), so a description ending in a line break draws that empty line
// in both, and opening the edit box does not grow the list (skeptic finding, 2026-12-04).
// The one column is `minmax(0,1fr)`: an auto column grew to the copy's widest unbreakable word (a
// 400-character link), so the box ran off the card sideways. And the open read view drops the links'
// `break-all` (`[&_a]:[word-break:normal]`): a link then breaks after a slash, hyphen or question mark
// like it does in the box, where a filled-to-the-edge link took one line fewer (2026-12-04).
export const GrowTextarea = forwardRef<HTMLTextAreaElement, Omit<TextareaProps, 'value' | 'rows'> & { value: string; sizeClassName: string; wrapperClassName?: string; scrollable?: boolean }>(
  ({ value, sizeClassName, wrapperClassName, className, scrollable = false, ...props }, ref) => (
    <div className={`grid grid-cols-[minmax(0,1fr)] ${wrapperClassName ?? ''}`}>
      <div aria-hidden="true" className={`invisible col-start-1 row-start-1 whitespace-pre-wrap break-words pointer-events-none select-none ${sizeClassName}`}>
        {value.replace(/\r\n?/g, '\n') + ' '}
      </div>
      <Textarea ref={ref} value={value} rows={1} className={`${className ?? ''} col-start-1 row-start-1 ${scrollable ? 'overflow-y-auto overflow-x-hidden' : 'overflow-hidden'}`} {...props} />
    </div>
  ),
);
GrowTextarea.displayName = 'GrowTextarea';

// Phone read view: what counts as one of the card's own controls (they keep their own job).
const PHONE_CONTROL_SELECTOR = 'button, a, input, textarea, label, [role="checkbox"], [role="menuitem"], [data-third-row], [data-description-safe-zone]';

export const TaskListItem = ({ task: hostTask, onUpdate: hostOnUpdate, autosaveText = false, onEditTask, onViewTask, onEditTaskImages, onEditTaskDates, onAssignTask, onRequestChanges, onDismissChangeRequest, onDeleteTask, globalViewMode, isIndividuallyExpanded, onTaskClick, projects = [], scopeLabel, onImageDrop, foldClosing = false }: TaskListItemProps) => {
  // A3 autosave: the store holds the user's newest text until the server confirms it, so this
  // card (and every full-row update it sends) uses that text even while the host's copy lags.
  const autosaveId = autosaveText ? hostTask.id : null;
  const subscribeText = useMemo(() => (autosaveId ? (cb: () => void) => subscribeTaskText(autosaveId, cb) : NO_SUBSCRIBE), [autosaveId]);
  const textSnap = useSyncExternalStore(
    subscribeText,
    () => (autosaveId ? getTaskTextSnapshot(autosaveId) : undefined),
  );
  const task = useMemo<Task>(() => {
    if (!autosaveId || !textSnap) return hostTask;
    const title = liveText(textSnap, 'title', hostTask.title) ?? hostTask.title;
    const description = liveText(textSnap, 'description', hostTask.description);
    return title === hostTask.title && description === hostTask.description ? hostTask : { ...hostTask, title, description };
  }, [hostTask, textSnap, autosaveId]);
  const hostTaskRef = useRef(hostTask);
  useEffect(() => { hostTaskRef.current = hostTask; }, [hostTask]);
  useEffect(() => { if (autosaveId) installTaskTextAutosave(); }, [autosaveId]);
  useEffect(() => {
    if (!autosaveId) return;
    noteHostText(autosaveId, 'title', hostTask.title);
    noteHostText(autosaveId, 'description', hostTask.description);
  }, [autosaveId, hostTask.title, hostTask.description, textSnap]);
  // Every full-row update from this card (priority, status, Done, timer, dates, calendar, ...)
  // carries the newest typed text and sends any text still waiting, so it can never write the
  // old text over it. Read from the store at call time: some callers run later (the Done fade).
  const onUpdate = (t: Task) => {
    if (!autosaveId) { hostOnUpdate(t); return; }
    const host = hostTaskRef.current;
    const title = liveTextNow(autosaveId, 'title', host.title) ?? t.title;
    const description = liveTextNow(autosaveId, 'description', host.description);
    flushTaskText(autosaveId);
    hostOnUpdate({ ...t, title, description: description ?? t.description });
  };
  const autosaveStatus: AutosaveStatus = textSnap?.status ?? 'idle';
  const autosaveLabel = (className: string) => (autosaveId && autosaveStatus !== 'idle' ? (
    <span data-testid="task-autosave-status" role="status" className={`pointer-events-none whitespace-nowrap text-xs text-muted-foreground ${className}`}>
      {AUTOSAVE_LABEL[autosaveStatus]}
    </span>
  ) : null);
  const { timer, displaySeconds, startTimer, stopTimer, formatTime } = useTimer(task.timer);
  const { user } = useAuth();
  const { preferences } = useUserPreferences(user?.id);
  const handlePersistAIDefaults = async (updates: { provider?: AIProvider; imageMode?: ImageMode }) => {
    if (!user?.id) return;
    const dbUpdates: Record<string, string | null> = {};
    if (updates.provider !== undefined) dbUpdates.ai_handoff_default_provider = updates.provider;
    if (updates.imageMode !== undefined) dbUpdates.ai_handoff_image_mode = updates.imageMode;
    if (Object.keys(dbUpdates).length === 0) return;
    // Silent save (no toast) — this fires on every provider click.
    try {
      await (supabase as any)
        .from('focusos_user_preferences')
        .update(dbUpdates)
        .eq('user_id', user.id);
    } catch (e) {
      console.error('Failed to persist AI handoff defaults', e);
    }
  };
  useTimerAlert({
    isRunning: timer.isRunning,
    displaySeconds,
    intervalMinutes: preferences?.timer_alert_interval_minutes ?? 45,
    enabled: preferences?.notify_timer ?? false,
    taskTitle: task.title,
  });
  const isMobile = useIsMobile();
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [editedTitle, setEditedTitle] = useState(task.title);
  const [editedDescription, setEditedDescription] = useState(task.description || '');
  const recentlyBlurredRef = useRef(false);

  // Sync local state when task prop changes (e.g. after DB round-trip)
  // Skip sync briefly after blur to avoid realtime race condition
  useEffect(() => {
    if (!isEditingTitle && !recentlyBlurredRef.current) {
      setEditedTitle(task.title);
    }
  }, [task.title]);

  useEffect(() => {
    if (!isEditingDescription && !recentlyBlurredRef.current) {
      setEditedDescription(task.description || '');
    }
  }, [task.description]);
  const [isFading, setIsFading] = useState(false);
  const [isChecked, setIsChecked] = useState(task.status === 'completed');
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [isTitleExpanded, setIsTitleExpanded] = useState(false);
  const isExpanded = isIndividuallyExpanded || globalViewMode === 'full' || foldClosing;
  // Derived during render: a description opened for reading only shows while the card is open.
  // (The reset effect below clears the state after paint; reading it raw let a closed card show its
  // unclamped text and link chips for one frame, and made the closed height wrong.)
  // While the card folds shut it keeps the read view it had when the fold began: the same press
  // that closes the task (a click outside every card) also collapses the description, and letting
  // that land mid-fold would re-clamp 30 lines to 2 in one frame. During-render STATE latch.
  const wantDescriptionOpen = isDescriptionExpanded && isExpanded;
  const [foldDescriptionOpen, setFoldDescriptionOpen] = useState(false);
  if (!foldClosing && foldDescriptionOpen !== wantDescriptionOpen) setFoldDescriptionOpen(wantDescriptionOpen);
  const descriptionOpen = foldClosing ? foldDescriptionOpen : wantDescriptionOpen;
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const titleDisplayRef = useRef<HTMLHeadingElement>(null);
  const descriptionDisplayRef = useRef<HTMLParagraphElement>(null);
  const pendingTitleCaretRef = useRef<number | null>(null);
  const pendingDescriptionCaretRef = useRef<number | null>(null);
  // A drag-selection made in the read view, carried into the edit box (see armReadViewSelection).
  const pendingDescriptionSelectionRef = useRef<{ start: number; end: number; direction: 'forward' | 'backward' } | null>(null);
  const taskRef = useRef(task);
  useEffect(() => { taskRef.current = task; }, [task]);

  // Compute the caret character offset within the clicked text element from the
  // click coordinates. Used to place the caret in the textarea exactly where the
  // user clicked when switching from display -> edit mode.
  const getCaretOffsetFromClick = (
    e: React.MouseEvent,
    container: HTMLElement | null,
  ): number | null => {
    if (!container) return null;
    const x = e.clientX;
    const y = e.clientY;
    let range: Range | null = null;
    const docAny = document as any;
    if (typeof docAny.caretRangeFromPoint === 'function') {
      range = docAny.caretRangeFromPoint(x, y);
    } else if (typeof docAny.caretPositionFromPoint === 'function') {
      const pos = docAny.caretPositionFromPoint(x, y);
      if (pos) {
        range = document.createRange();
        range.setStart(pos.offsetNode, pos.offset);
        range.collapse(true);
      }
    }
    if (!range) return null;
    // Walk only text within the container; build offset by summing text lengths
    // up to the range start.
    if (!container.contains(range.startContainer)) return null;
    let offset = 0;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let node: Node | null = walker.nextNode();
    while (node) {
      if (node === range.startContainer) {
        offset += range.startOffset;
        return offset;
      }
      offset += (node.textContent || '').length;
      node = walker.nextNode();
    }
    return null;
  };


  // The edit boxes size themselves from their text (GrowTextarea): no script measures them, so the
  // list never loses height while a box mounts or while the user types (2026-12-04).
  const handleTitleMount = (element: HTMLTextAreaElement | null) => {
    if (element) titleRef.current = element;
  };

  const handleDescriptionMount = (element: HTMLTextAreaElement | null) => {
    if (element) descriptionRef.current = element;
  };

  useLayoutEffect(() => {
    if (!isEditingTitle || !titleRef.current) return;

    const element = titleRef.current;
    const caret = pendingTitleCaretRef.current;
    const position = caret !== null ? Math.min(caret, element.value.length) : element.value.length;

    try {
      element.focus({ preventScroll: true });
      element.setSelectionRange(position, position);
    } catch {}

    pendingTitleCaretRef.current = null;
  }, [isEditingTitle]);

  useLayoutEffect(() => {
    if (!isEditingDescription || !descriptionRef.current) return;

    const element = descriptionRef.current;
    const caret = pendingDescriptionCaretRef.current;
    const position = caret !== null ? Math.min(caret, element.value.length) : element.value.length;
    const carried = pendingDescriptionSelectionRef.current;

    try {
      element.focus({ preventScroll: true });
      if (carried) {
        const len = element.value.length;
        element.setSelectionRange(Math.min(carried.start, len), Math.min(carried.end, len), carried.direction);
      } else {
        element.setSelectionRange(position, position);
      }
    } catch {}

    pendingDescriptionCaretRef.current = null;
    pendingDescriptionSelectionRef.current = null;
  }, [isEditingDescription]);

  const captureTitleCaret = (e: React.MouseEvent<HTMLElement>) => {
    if (task.assignedToEmail) return;
    pendingTitleCaretRef.current = getCaretOffsetFromClick(e, e.currentTarget);
  };

  const captureDescriptionCaret = (e: React.MouseEvent<HTMLElement>) => {
    pendingDescriptionCaretRef.current = getCaretOffsetFromClick(e, e.currentTarget);
  };

  // Select-then-delete (Igor, 2026-12-03: "as soon as I let go of the mouse button, it doesn't work").
  // The read view is a plain <p>: a drag there selects static text that no key can edit, and focus
  // stays on the nearest focusable ancestor (the Radix tab panel), whose focus ring shows on the key
  // press. So a mouse drag that ends with text selected inside the open task's read view switches to
  // the edit box with the SAME characters selected, at the release, before any key. The release can
  // land anywhere (card padding, below the text, outside the card), so the check is a one-shot window
  // mouseup listener armed by any mouse press inside the open card (capture phase on the card root),
  // so a drag that starts in the card's padding left of the text or below the last line counts too
  // (skeptic round 2). A plain click (collapsed selection) and a link click change nothing; a press
  // inside an input or textarea is left to the browser; touch never reaches it (mouse events only,
  // phones use the Edit form).
  const readViewUpListenerRef = useRef<(() => void) | null>(null);
  const suppressReadViewClickRef = useRef(false);
  useEffect(() => () => {
    if (readViewUpListenerRef.current) window.removeEventListener('mouseup', readViewUpListenerRef.current, true);
  }, []);
  const armReadViewSelection = (e: React.MouseEvent<HTMLElement>) => {
    if (readViewUpListenerRef.current) window.removeEventListener('mouseup', readViewUpListenerRef.current, true);
    readViewUpListenerRef.current = null;
    // Also armed while the edit box is open (skeptic round 3): a press in the card outside the textarea
    // blurs it, the read view comes back mid-drag and the selection lands there, so it is carried back.
    if (isMobile || e.button !== 0 || !isExpanded || foldClosing || !editedDescription) return;
    const pressed = e.target as HTMLElement | null;
    if (pressed?.closest?.('textarea, input, [contenteditable="true"]')) return;
    const card = e.currentTarget;
    const text = editedDescription;
    const onUp = () => {
      window.removeEventListener('mouseup', onUp, true);
      if (readViewUpListenerRef.current === onUp) readViewUpListenerRef.current = null;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !sel.anchorNode || !sel.focusNode) return;
      // The visible read view of THIS card (the phone and desktop layouts both render one; one is hidden).
      const p = Array.from(card.querySelectorAll<HTMLElement>('[data-description-read]'))
        .find((el) => el.getClientRects().length > 0);
      // The <p> must show exactly the description, so a DOM offset is a character offset.
      if (!p || !p.isConnected || p.textContent !== text) return;
      const whole = document.createRange();
      whole.selectNodeContents(p);
      // The <p> keeps the stored line ends (CRLF or a lone CR survive), but the edit box's value
      // normalises every CRLF and CR to LF. Count offsets in that normalised text so the edit box
      // selects exactly the highlighted characters.
      const toBoxText = (s: string) => s.replace(/\r\n?/g, '\n');
      const boxLength = toBoxText(text).length;
      const offsetOf = (node: Node, offset: number) => {
        const where = whole.comparePoint(node, offset);
        if (where < 0) return 0;
        if (where > 0) return boxLength;
        const r = document.createRange();
        r.setStart(p, 0);
        r.setEnd(node, offset);
        return toBoxText(r.toString()).length;
      };
      const a = offsetOf(sel.anchorNode, sel.anchorOffset);
      const f = offsetOf(sel.focusNode, sel.focusOffset);
      if (a === f) return; // the selection lies wholly outside this description
      pendingDescriptionSelectionRef.current = { start: Math.min(a, f), end: Math.max(a, f), direction: f < a ? 'backward' : 'forward' };
      // The click that may follow this release (on the <p> or on the card) must not treat it as a click.
      suppressReadViewClickRef.current = true;
      setTimeout(() => { suppressReadViewClickRef.current = false; }, 0);
      setIsDescriptionExpanded(true);
      setIsEditingDescription(true);
    };
    readViewUpListenerRef.current = onUp;
    window.addEventListener('mouseup', onUp, true);
  };
  const handleReadViewMouseDown = (e: React.MouseEvent<HTMLParagraphElement>) => {
    e.stopPropagation();
    captureDescriptionCaret(e);
  };
  const handleReadViewClick = (e: React.MouseEvent<HTMLParagraphElement>) => {
    e.stopPropagation();
    if (suppressReadViewClickRef.current) { suppressReadViewClickRef.current = false; return; }
    openDescriptionEditor();
  };

  const openTitleEditor = ({ expand = false, openTask = false } = {}) => {
    // Phone read view: reading is open to every task, a received shared one included (its Edit
    // form locks what it must); the old straight-to-Edit tap stays for hosts without a read view.
    if (isMobile && onViewTask) { onViewTask(task); return; }
    if (task.assignedToEmail) return;
    if (isMobile) { onEditTask?.(task); return; }
    if (openTask && !isIndividuallyExpanded) {
      onTaskClick();
    }
    if (expand) {
      setIsTitleExpanded(true);
    }
    setIsEditingTitle(true);
  };

  const openDescriptionEditor = () => {
    if (isMobile) { (onViewTask ?? onEditTask)?.(task); return; }
    if (!isIndividuallyExpanded) {
      onTaskClick();
      // Clicked while it was still folding shut: this click re-opens it for reading (its old
      // read state is still set because the card never finished closing), never straight to typing.
      if (foldClosing) { setIsDescriptionExpanded(true); return; }
    }
    if (!isDescriptionExpanded) {
      // First tap: expand the card into read view (links clickable + wrapped). Do NOT enter edit yet.
      setIsDescriptionExpanded(true);
      return;
    }
    // Already expanded: second tap on the text starts inline editing.
    setIsEditingDescription(true);
  };

  // A press that starts on the text and is released elsewhere inside the card
  // (a text-selection drag) makes the browser fire `click` on the card itself,
  // the nearest common ancestor of the two points. That is not a click on the
  // task: without this guard the release toggled the card shut mid-selection
  // and took the inline editor down with it, unsaved text included, because a
  // focused textarea that unmounts fires no blur (Igor, 2026-12-01: "it just
  // closed by itself"). A click only reaches here with a target other than the
  // pressed element when press and release landed on different elements, so:
  //   - a press that began inside an inline editor never toggles the card;
  //   - a mouse or pen press that travelled more than 6 px never toggles it.
  // A finger tap that drifts keeps working (touch cannot drag-select text), and
  // keyboard-made clicks (detail 0) carry no press and always pass.
  const cardPressRef = useRef<{ x: number; y: number; target: EventTarget | null; inEditor: boolean; touch: boolean } | null>(null);
  const handleCardPointerDown = (e: React.PointerEvent) => {
    const el = e.target as HTMLElement | null;
    cardPressRef.current = {
      x: e.clientX,
      y: e.clientY,
      target: e.target,
      inEditor: !!el?.closest?.('textarea, input'),
      touch: e.pointerType === 'touch',
    };
  };
  const handleCardClick = (e: React.MouseEvent) => {
    const press = cardPressRef.current;
    cardPressRef.current = null;
    // A drag-selection just carried into the edit box (armReadViewSelection). Its click can target the
    // card itself when the press began in the card padding, so the pressed-target guard below cannot see it.
    if (suppressReadViewClickRef.current) { suppressReadViewClickRef.current = false; return; }
    if (e.detail > 0 && press && press.target !== e.target) {
      if (press.inEditor) return;
      if (!press.touch && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) return;
    }
    onTaskClick();
  };

  // Phone read view (Stage 4, 2026-12-05): below 768 px a tap anywhere on the card that is not one
  // of its own controls opens the host's read view. Controls (checkbox, play/pause, chips, share,
  // links, the grip) keep their own job: a click that started on or inside one is ignored here, and
  // so is a click from a portalled layer the card owns (a menu, a dialog), which React bubbles
  // through the card although it is not inside it on the page. Stricter press guard than handleCardClick:
  // press and release on different elements never opens the view (finger or mouse, any distance).
  const phoneReadView = isMobile && !!onViewTask;
  // The title and the description open the read view from their OWN click handlers (openTitleEditor,
  // openDescriptionEditor), which run before the card's. So the press guard also runs in the card's
  // click CAPTURE phase: a click whose target is not the pressed element and is not a card control
  // (press on one element, release on another, finger or mouse) is stopped here before any handler
  // below can open the view. Controls keep their own clicks (a mouse press on a button's icon that
  // releases on the button itself targets the button).
  const handlePhoneClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    const press = cardPressRef.current;
    if (e.detail === 0 || !press || press.target === e.target) return;
    const el = e.target as HTMLElement | null;
    if (!el || !e.currentTarget.contains(el)) return;
    if (el.closest(PHONE_CONTROL_SELECTOR)) return;
    cardPressRef.current = null;
    e.stopPropagation();
  };
  const handlePhoneCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const press = cardPressRef.current;
    cardPressRef.current = null;
    const el = e.target as HTMLElement | null;
    if (!el || !e.currentTarget.contains(el)) return;
    if (el.closest(PHONE_CONTROL_SELECTOR)) return;
    // Press and release on different elements (finger or mouse, any distance) never opens the view:
    // the pressed element must be the clicked one. Keyboard-made clicks (detail 0) carry no press.
    if (e.detail > 0 && press && press.target !== e.target) return;
    onViewTask?.(task);
  };


  // Photo drop (Stage 2, 2026-12-01). Only the open task gets `onImageDrop`, so
  // every other card ignores file drags as before. The enter/leave counter keeps
  // the highlight steady while the pointer crosses the card's children; the
  // highlight itself is derived during render (`imageDragOver && onImageDrop`),
  // so a card that stops being the drop target mid-drag loses it on its own.
  // A drop never reaches handleCardClick (the browser fires no click for a drop),
  // so it cannot toggle the card.
  const [imageDragOver, setImageDragOver] = useState(false);
  const imageDragDepthRef = useRef(0);
  const showImageDrop = imageDragOver && !!onImageDrop;
  const imageDropHandlers = onImageDrop ? {
    onDragEnter: (e: React.DragEvent) => {
      if (!dragCarriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      imageDragDepthRef.current += 1;
      setImageDragOver(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!dragCarriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!dragCarriesFiles(e.dataTransfer)) return;
      imageDragDepthRef.current = Math.max(0, imageDragDepthRef.current - 1);
      if (imageDragDepthRef.current === 0) setImageDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!dragCarriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      imageDragDepthRef.current = 0;
      setImageDragOver(false);
      const files = imageFilesFromDrop(e.dataTransfer);
      if (files.length > 0) onImageDrop(files);
    },
  } : {};

  // Sync checkbox with task status
  useEffect(() => {
    setIsChecked(task.status === 'completed');
  }, [task.status]);

  // Reset description state when the card collapses
  useEffect(() => {
    if (!isExpanded) {
      setIsDescriptionExpanded(false);
      setIsEditingDescription(false);
    }
  }, [isExpanded]);

  // Click-outside detection to auto-collapse description
  useEffect(() => {
    if (!isDescriptionExpanded) return;

    const handleClickOutside = (event: PointerEvent) => {
      const target = event.target as HTMLElement;

      // Keep the description expanded while interacting anywhere inside a task card
      if (
        target.closest('[data-task-card]') ||
        target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper], [data-side-panel]') ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [data-side-panel]')
      ) return;

      // Check if currently editing description
      if (isEditingDescription) {
        return;
      }

      // Compact density, this task open: the same press closes the whole task (Index's own
      // click-outside), and the card's reset clears the read view once its fold has finished.
      // Collapsing it here first committed a separate frame that re-clamped the text to 2 lines
      // before the fold began (each document listener gets its own microtask flush).
      if (isIndividuallyExpanded && globalViewMode === 'compact') return;

      // Collapse description and exit edit mode
      setIsDescriptionExpanded(false);
      setIsEditingDescription(false);
    };

    document.addEventListener('pointerdown', handleClickOutside);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
    };
  }, [isDescriptionExpanded, isEditingDescription, isIndividuallyExpanded, globalViewMode]);

  // Click-outside detection to auto-collapse title
  useEffect(() => {
    if (!isTitleExpanded) return;

    const handleClickOutside = (event: PointerEvent) => {
      const target = event.target as HTMLElement;

      // Keep the title expanded while interacting anywhere inside a task card
      if (
        target.closest('[data-task-card]') ||
        target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper], [data-side-panel]') ||
        document.querySelector('[role="dialog"], [role="alertdialog"], [data-side-panel]')
      ) return;

      // Check if currently editing title
      if (isEditingTitle) {
        return;
      }

      // Collapse title and exit edit mode
      setIsTitleExpanded(false);
      setIsEditingTitle(false);
    };

    document.addEventListener('pointerdown', handleClickOutside);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
    };
  }, [isTitleExpanded, isEditingTitle]);

  const handleStartStop = () => {
    if (timer.isRunning) {
      // Calculate elapsed time before stopping
      const elapsed = timer.startTime 
        ? Math.floor((Date.now() - timer.startTime) / 1000)
        : 0;
      stopTimer();
      onUpdate({ 
        ...task, 
        timer: { 
          totalSeconds: timer.totalSeconds + elapsed, 
          isRunning: false, 
          startTime: undefined 
        } 
      });
    } else {
      const startTime = Date.now();
      startTimer();
      onUpdate({ 
        ...task, 
        status: 'in-progress',
        timer: { ...timer, isRunning: true, startTime } 
      });
    }
  };

  const handleCheckboxChange = (checked: boolean) => {
    if (checked) {
      setIsChecked(true);
      setIsFading(true);
      
      setTimeout(() => {
        onUpdate({
          ...taskRef.current,
          status: 'completed'
        });
        setIsFading(false);
      }, 1000);
    } else {
      setIsChecked(false);
      // Reopening clears the completed-by stamp too: leaving it made a todo
      // task render as completed forever (the meeting-page zombie, 2026-08-01).
      // The share rows still hold the recipient's completion history.
      onUpdate({
        ...task,
        status: 'todo',
        completedByEmail: undefined
      });
    }
  };

  const handleTitleChange = (value: string) => {
    setEditedTitle(value);
    if (autosaveId) scheduleTaskText(autosaveId, 'title', value, hostTask.title);
  };
  const handleDescriptionChange = (value: string) => {
    setEditedDescription(value);
    if (autosaveId) scheduleTaskText(autosaveId, 'description', value, hostTask.description);
  };

  // A3: the editor can also close without a blur (the card collapsing, a click outside, the
  // card unmounting on a page change). Whatever is still waiting goes out then too; the store
  // ignores the call when nothing is waiting, so a blur that already sent never sends twice.
  useEffect(() => {
    if (autosaveId && !isEditingTitle && !isEditingDescription) flushTaskText(autosaveId);
  }, [autosaveId, isEditingTitle, isEditingDescription]);
  useEffect(() => () => { if (autosaveId) flushTaskText(autosaveId); }, [autosaveId]);

  const handleTitleBlur = () => {
    if (autosaveId) {
      setIsEditingTitle(false);
      if (!normaliseText(editedTitle)) {
        // An emptied title never saves; the box shows the title again (unchanged behaviour).
        cancelPendingTaskText(autosaveId, 'title');
        setEditedTitle(task.title);
        return;
      }
      recentlyBlurredRef.current = true;
      scheduleTaskText(autosaveId, 'title', editedTitle, hostTask.title);
      flushTaskText(autosaveId, 'title');
      setTimeout(() => { recentlyBlurredRef.current = false; }, 2000);
      return;
    }
    setIsEditingTitle(false);
    if (editedTitle.trim() && editedTitle !== task.title) {
      recentlyBlurredRef.current = true;
      onUpdate({ ...task, title: editedTitle.trim() });
      setTimeout(() => { recentlyBlurredRef.current = false; }, 2000);
    } else {
      setEditedTitle(task.title);
    }
  };

  const handleDescriptionBlur = () => {
    if (autosaveId) {
      setIsEditingDescription(false);
      if (normaliseText(editedDescription)) {
        recentlyBlurredRef.current = true;
        scheduleTaskText(autosaveId, 'description', editedDescription, hostTask.description);
        flushTaskText(autosaveId, 'description');
        setTimeout(() => { recentlyBlurredRef.current = false; }, 2000);
        return;
      }
      // Emptied description: exactly today's behaviour, i.e. the update goes out with the
      // description left out (supabase drops undefined), so the stored text is NOT cleared
      // (parked task ada5f928). Skipped when the description was empty already.
      cancelPendingTaskText(autosaveId, 'description');
      if ((task.description ?? '') !== '') {
        recentlyBlurredRef.current = true;
        hostOnUpdate({ ...task, description: undefined });
        setTimeout(() => { recentlyBlurredRef.current = false; }, 2000);
      }
      return;
    }
    setIsEditingDescription(false);
    if (editedDescription !== task.description) {
      recentlyBlurredRef.current = true;
      onUpdate({ ...task, description: editedDescription.trim() || undefined });
      setTimeout(() => { recentlyBlurredRef.current = false; }, 2000);
    }
  };

  // Helper to build condensed shared badge text (e.g. "1A, 2C, 1P")
  const getCondensedSharedText = () => {
    if (!task.sharedRecipients || task.sharedRecipients.length === 0) return null;
    const counts: Record<string, number> = {};
    task.sharedRecipients.forEach(r => {
      const key = r.status === 'accepted' ? 'A' : r.status === 'completed' ? 'C' : r.status === 'declined' ? 'D' : 'P';
      counts[key] = (counts[key] || 0) + 1;
    });
    return Object.entries(counts).map(([k, v]) => `${v}${k}`).join(', ');
  };

  // Which sub-project this task really lives in — rendered only inside a PARENT
  // project's rolled-up view (P4). ONE markup for every density; house caption
  // classes (text-xs text-muted-foreground + truncate), same colour dot the
  // project pickers use. Never wider than 40% of the row, so a long sub name can
  // never push the title off a 393px screen.
  const subLabel = scopeLabel ? (
    <div
      className="flex items-center gap-1 min-w-0 shrink-0 max-w-[40%] text-xs text-muted-foreground"
      data-testid="task-sub-label"
      title={scopeLabel.name}
    >
      <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: scopeLabel.color }} />
      <span className="truncate">{scopeLabel.name}</span>
    </div>
  ) : null;

  // Minimal view: single line with checkbox + title + condensed shared badge
  if (globalViewMode === 'minimal') {
    const sharedText = getCondensedSharedText();
    const allCompleted = task.sharedRecipients?.every(r => r.status === 'completed');
    return (
      <>
      <div
        data-task-card
        data-task-id={task.id}
        data-image-drop-over={showImageDrop ? 'true' : undefined}
        className={`group relative w-full glass-card rounded-lg px-1.5 py-1 hover:border-primary/50 cursor-pointer ${timer.isRunning ? 'border-glow-pulse' : ''} ${isFading ? 'animate-fade-out' : ''} ${showImageDrop ? '!border-primary' : ''}`}
        onPointerDownCapture={handleCardPointerDown}
        onMouseDownCapture={armReadViewSelection}
        onClickCapture={phoneReadView ? handlePhoneClickCapture : undefined}
        onClick={phoneReadView ? handlePhoneCardClick : handleCardClick}
        {...imageDropHandlers}
      >
        <div className="flex items-center gap-1 min-w-0">
          <Checkbox
            onClick={(e) => e.stopPropagation()}
            checked={isChecked}
            onCheckedChange={handleCheckboxChange}
            className="shrink-0"
          />
          {isEditingTitle ? (
              <GrowTextarea
                ref={handleTitleMount}
                value={editedTitle}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={handleTitleBlur}
                onKeyDown={(e) => e.key === 'Enter' && handleTitleBlur()}
                wrapperClassName="flex-1 min-w-0"
                sizeClassName="font-semibold text-sm py-0.5 px-1.5"
                className="font-semibold text-sm min-h-0 h-auto py-0.5 px-1.5 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:shadow-none border-none bg-transparent resize-none"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span
              className={`font-semibold text-sm truncate flex-1 min-w-0 cursor-text rounded px-1.5 py-0.5 ${task.status === 'completed' || isFading || (task.completedByEmail && (!task.sharedRecipients || task.sharedRecipients.length === 0)) ? 'line-through opacity-50' : ''}`}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  captureTitleCaret(e);
                }}
              onClick={(e) => {
                e.stopPropagation();
                  openTitleEditor();
              }}
            >
              {editedTitle}
            </span>
          )}
          {subLabel}
          {/* Mobile keeps the row lean: play + X only. Share/AI/calendar/edit
              live in the edit pane, opened by tapping the task. */}
          {sharedText && !isMobile && (
            <div className="shrink-0 max-w-[40%] sm:max-w-none" onClick={(e) => e.stopPropagation()}>
              <ShareStatusPopover
                recipients={task.sharedRecipients!}
                itemType="Task"
                onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
                allCompleted={!!allCompleted}
                onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
              >
                <Badge
                  variant="outline"
                  className={`cursor-pointer text-[10px] truncate max-w-full ${allCompleted ? 'bg-success/15 text-success border-success/30' : 'bg-purple-600/15 text-purple-400 border-purple-600/30'}`}
                >
                  <Share2 className="w-3 h-3 mr-1 shrink-0" />
                  <span className="truncate">{sharedText}</span>
                </Badge>
              </ShareStatusPopover>
            </div>
          )}
          {onEditTask && !isMobile && (
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => { e.stopPropagation(); setHandoffOpen(true); }}
              className="h-7 w-7 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-primary"
              title="Hand off to AI"
            >
              <HandToAI variant="full" className="h-3.5 w-auto" />
            </Button>
          )}
          {!isMobile && (
            <div onClick={(e) => e.stopPropagation()} className="shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity">
              <GoogleCalendarButton
                taskId={task.id}
                task={task}
                synced={!!task.googleCalendarEventId}
                onChange={(s) => { (task as any).googleCalendarEventId = s ? 'pending' : undefined; onUpdate({ ...task }); }}
              />
            </div>
          )}
          {onEditTask && !isMobile && (
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => { e.stopPropagation(); onEditTask(task); }}
              className="h-7 w-7 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity"
              title="Edit task"
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
          {onDeleteTask && !task.assignedToEmail && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={(e) => e.stopPropagation()}
                  className="h-7 w-7 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                  title="Delete task"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent onClick={(e) => e.stopPropagation()}>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this task?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will permanently delete the task{task.sharedRecipients && task.sharedRecipients.length > 0 ? ' and remove it from all recipients you shared it with' : ''}. This action cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(e) => { e.stopPropagation(); onDeleteTask(task); }}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  >
                    Yes, Delete
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={(e) => { e.stopPropagation(); handleStartStop(); }}
            className="h-7 w-7 p-0 shrink-0"
            aria-label={timer.isRunning ? 'Pause timer' : 'Start timer'}
          >
            {timer.isRunning ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
        {/* On phones the chip drops out of the title row (never shares width
            with the title — title stays unclipped) and shows on its own line
            below instead, so there's somewhere on mobile to see at a glance
            that someone was notified (O3, 2026-08-23). */}
        {sharedText && isMobile && (
          <div className="flex items-center gap-2 flex-wrap ml-6 mt-1" onClick={(e) => e.stopPropagation()}>
            <ShareStatusPopover
              recipients={task.sharedRecipients!}
              itemType="Task"
              onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
              allCompleted={!!allCompleted}
              onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
            />
          </div>
        )}
        {/* Minimal density has no meta row: the label sits on the card's lower edge, out of flow. */}
        {autosaveLabel('absolute right-2 -bottom-2 text-[10px] leading-none px-1 rounded bg-background/80')}
      </div>
      <HandoffToAIDialog
        open={handoffOpen}
        onOpenChange={setHandoffOpen}
        task={task}
        defaultProvider={(preferences?.ai_handoff_default_provider as AIProvider | null) ?? null}
        defaultImageMode={(preferences?.ai_handoff_image_mode as ImageMode) ?? 'public_link'}
        onPersistDefaults={handlePersistAIDefaults}
      />
      </>
    );
  }

  return (
    <>
      <div 
        data-task-card
        data-task-id={task.id}
        data-image-drop-over={showImageDrop ? 'true' : undefined}
        className={`group w-full glass-card rounded-lg p-1.5 hover:border-primary/50 cursor-pointer ${timer.isRunning ? 'border-glow-pulse' : ''} ${isFading ? 'animate-fade-out' : ''} ${showImageDrop ? '!border-primary' : ''}`}
        onPointerDownCapture={handleCardPointerDown}
        onMouseDownCapture={armReadViewSelection}
        onClickCapture={phoneReadView ? handlePhoneClickCapture : undefined}
        onClick={phoneReadView ? handlePhoneCardClick : isMobile && globalViewMode === 'compact' ? undefined : handleCardClick}
        {...imageDropHandlers}
      >
        {/* Mobile/Tablet Layout */}
        <div className="flex flex-col gap-1 lg:hidden">
          {/* Line 1: Checkbox + Title + Play/Pause */}
          <div className="flex items-center gap-1">
            <Checkbox
              onClick={(e) => e.stopPropagation()}
              checked={isChecked}
              onCheckedChange={handleCheckboxChange}
              className="shrink-0"
            />
            {isEditingTitle ? (
              <GrowTextarea
                ref={handleTitleMount}
                value={editedTitle}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={handleTitleBlur}
                onKeyDown={(e) => e.key === 'Enter' && handleTitleBlur()}
                wrapperClassName="flex-1 min-w-0"
                sizeClassName="font-semibold text-sm py-0.5 px-1.5"
                className="font-semibold text-sm min-h-0 h-auto py-0.5 px-1.5 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:shadow-none border-none bg-transparent resize-none"
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <h3
                className={`font-semibold text-sm text-foreground cursor-text rounded px-1.5 py-0.5 transition-colors flex-1 ${!isTitleExpanded ? 'line-clamp-2' : ''} ${task.status === 'completed' || isFading || (task.completedByEmail && (!task.sharedRecipients || task.sharedRecipients.length === 0)) ? 'line-through opacity-50' : ''}`}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  captureTitleCaret(e);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  openTitleEditor({ expand: true, openTask: true });
                }}
              >
                {editedTitle}
              </h3>
            )}
            {onEditTask && !isMobile && (
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => { e.stopPropagation(); setHandoffOpen(true); }}
                className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-primary"
                title="Hand off to AI"
              >
                <HandToAI variant="full" className="h-4 w-auto" />
              </Button>
            )}
            {onEditTask && !isMobile && (
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => { e.stopPropagation(); onEditTask(task); }}
                className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                title="Edit task"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            )}
            {onDeleteTask && !task.assignedToEmail && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => e.stopPropagation()}
                    className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                    title="Delete task"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent onClick={(e) => e.stopPropagation()}>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this task?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will permanently delete the task{task.sharedRecipients && task.sharedRecipients.length > 0 ? ' and remove it from all recipients you shared it with' : ''}. This action cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={(e) => { e.stopPropagation(); onDeleteTask(task); }}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Yes, Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <div onClick={(e) => e.stopPropagation()} className={`shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity ${isMobile ? 'hidden' : ''}`}>
              <GoogleCalendarButton
                taskId={task.id}
                task={task}
                synced={!!task.googleCalendarEventId}
                onChange={(s) => { (task as any).googleCalendarEventId = s ? 'pending' : undefined; onUpdate({ ...task }); }}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleStartStop}
              className="h-8 w-8 p-0 shrink-0"
              aria-label={timer.isRunning ? 'Pause timer' : 'Start timer'}
            >
              {timer.isRunning ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </Button>
          </div>

          {subLabel}

          {/* Line 2: Description */}
          <div className="flex items-center gap-2">
            {isEditingDescription ? (
              <GrowTextarea
                ref={handleDescriptionMount}
                value={editedDescription}
                onChange={(e) => handleDescriptionChange(e.target.value)}
                onBlur={handleDescriptionBlur}
                wrapperClassName="flex-1 min-w-0"
                sizeClassName="text-sm py-0.5 px-1.5"
                className="text-sm min-h-0 h-auto py-0.5 px-1.5 bg-transparent border-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:shadow-none text-muted-foreground resize-none"
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <p 
                
                className={`text-sm text-muted-foreground cursor-text rounded px-1.5 py-0.5 transition-colors flex-1 whitespace-pre-wrap min-w-0 break-words [overflow-wrap:anywhere] ${descriptionOpen ? "after:content-['_'] [&_a]:[word-break:normal]" : 'line-clamp-2'}`}
                data-description-read
                onMouseDown={handleReadViewMouseDown}
                onClick={handleReadViewClick}
              >
                {editedDescription ? (
                  <LinkifiedText text={editedDescription} />
                ) : (
                  'Click to add description...'
                )}
              </p>
            )}
          </div>

          {isExpanded && (() => {
            const links = parseLinks(editedDescription).filter((p) => p.type === 'link');
            if (links.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-1.5 mt-1" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                {links.map((l, i) => {
                  let label = l.content;
                  try { label = new URL(l.href).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
                  return (
                    <a
                      key={i}
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 max-w-[220px] rounded-full bg-primary/10 text-primary border border-primary/30 px-2 py-0.5 text-xs hover:bg-primary/20 transition-colors"
                      title={l.href}
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{label}</span>
                    </a>
                  );
                })}
              </div>
            );
          })()}

          {/* Line 3: Priority + Status + Due Date + Timer + Photo */}
          {isExpanded && (
            <div className="relative flex items-center gap-2 flex-wrap" data-third-row="true" onClick={(e) => e.stopPropagation()}>
              {autosaveLabel('absolute right-0 top-1/2 -translate-y-1/2')}
              <div data-description-safe-zone="true">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button 
                      className="inline-flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Badge variant="outline" className={`${priorityColors[task.priority]} cursor-pointer hover:opacity-80 text-xs`}>
                        {task.priority}
                      </Badge>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center" className="w-32 p-1 bg-card border-border" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                    {(['low', 'medium', 'high', 'urgent'] as const).map((priority) => (
                      <DropdownMenuItem
                        key={priority}
                        onClick={() => onUpdate({ ...task, priority })}
                        className="cursor-pointer"
                      >
                        <Badge variant="outline" className={`${priorityColors[priority]} w-full justify-center`}>
                          {priority}
                        </Badge>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div data-description-safe-zone="true">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="inline-flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Badge className={`${statusColors[task.status]} cursor-pointer hover:opacity-80 text-xs`}>
                        {task.status}
                      </Badge>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center" className="w-40 p-1 bg-card border-border" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                    {(['todo', 'in-progress', 'completed'] as const).map((status) => (
                      <DropdownMenuItem
                        key={status}
                        onClick={() => onUpdate({ ...task, status })}
                        className="cursor-pointer"
                      >
                        <Badge className={`${statusColors[status]} w-full justify-center`}>
                          {status}
                        </Badge>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              
              
              <button
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors border border-border rounded px-2 py-1"
                data-description-safe-zone="true"
                onClick={(e) => { e.stopPropagation(); (onEditTaskDates ?? onEditTask)?.(task); }}
              >
                <Calendar className="w-3 h-3" />
                <span>{task.dueDate ? format(new Date(task.dueDate), 'MMM d') : 'no date'}</span>
              </button>

              <div className="flex items-center gap-1 text-xs text-muted-foreground border border-border rounded px-2 py-1">
                <Clock className="w-3 h-3" />
                <span className="font-mono">{formatTime(displaySeconds, !isMobile)}</span>
              </div>

              <button
                data-description-safe-zone="true"
                onClick={(e) => { e.stopPropagation(); (onEditTaskImages ?? onEditTask)?.(task); }}
                className={`p-1 rounded transition-colors relative ${
                  task.images && task.images.length > 0
                    ? 'text-primary border border-primary bg-primary/15'
                    : 'text-muted-foreground border border-border bg-muted/20'
                }`}
              >
                <Image className="w-3 h-3" />
                {task.images && task.images.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-primary-foreground text-[8px] rounded-full w-3 h-3 flex items-center justify-center">
                    {task.images.length}
                  </span>
                )}
              </button>

              <button
                  data-description-safe-zone="true"
                  onClick={(e) => { e.stopPropagation(); onAssignTask?.(task); }}
                  className="p-1 rounded transition-colors text-primary border border-primary/30 bg-primary/10 hover:bg-primary/20 hover:border-primary"
                  title="Share Task"
                >
                  <Share2 className="w-3 h-3" />
                </button>

              <GoogleCalendarButton
                taskId={task.id}
                task={task}
                synced={!!task.googleCalendarEventId}
                onChange={(s) => { (task as any).googleCalendarEventId = s ? 'pending' : undefined; onUpdate({ ...task }); }}
              />

              {task.sharedRecipients && task.sharedRecipients.length > 0 ? (
                <ShareStatusPopover
                  recipients={task.sharedRecipients}
                  itemType="Task"
                  onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
                  allCompleted={task.sharedRecipients.every(r => r.status === 'completed')}
                  onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
                />
              ) : task.completedByEmail && task.status !== 'completed' ? (
                <>
                  <Badge variant="outline" className="bg-success/15 text-success border-success/30 text-[10px]">
                    ✅ {task.completedByEmail}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-[10px] h-5 px-2 border-success/30 text-success hover:bg-success/20"
                    onClick={(e) => { e.stopPropagation(); onUpdate({ ...task, status: 'completed' }); }}
                  >
                    <CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />
                    Done
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-[10px] h-5 px-2 border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                    onClick={(e) => { e.stopPropagation(); onRequestChanges?.(task); }}
                  >
                    <AlertTriangle className="w-2.5 h-2.5 mr-0.5" />
                    Changes
                  </Button>
                </>
              ) : null}
            </div>
          )}

          {/* Always-visible shared badge, own line under the description — now on
              phones too (O3, 2026-08-23: mobile had nowhere to see at a glance
              that someone was notified; this is the same chip desktop shows). */}
          {!isExpanded && task.sharedRecipients && task.sharedRecipients.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap ml-6 mt-1" onClick={(e) => e.stopPropagation()}>
              <ShareStatusPopover
                recipients={task.sharedRecipients}
                itemType="Task"
                onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
                allCompleted={task.sharedRecipients.every(r => r.status === 'completed')}
                onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
              />
            </div>
          )}
          {!isExpanded && !task.sharedRecipients?.length && task.completedByEmail && task.status !== 'completed' && (
            <div className="flex items-center gap-2 flex-wrap ml-6 mt-1" onClick={(e) => e.stopPropagation()}>
              <Badge variant="outline" className="bg-success/15 text-success border-success/30 text-[10px]">
                ✅ {task.completedByEmail}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                className="text-[10px] h-5 px-2 border-success/30 text-success hover:bg-success/20"
                onClick={(e) => { e.stopPropagation(); onUpdate({ ...task, status: 'completed' }); }}
              >
                <CheckCircle2 className="w-2.5 h-2.5 mr-0.5" />
                Done
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="text-[10px] h-5 px-2 border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                onClick={(e) => { e.stopPropagation(); onRequestChanges?.(task); }}
              >
                <AlertTriangle className="w-2.5 h-2.5 mr-0.5" />
                Changes
              </Button>
            </div>
          )}


          {/* Change request banner (mobile) */}
          {task.changeRequestMessage && (
            <div className="flex items-start gap-2 ml-6 mt-1 p-2 rounded-md bg-orange-500/10 border border-orange-500/30" onClick={(e) => e.stopPropagation()}>
              <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-orange-400">Changes Requested</p>
                <p className="text-xs text-muted-foreground mt-0.5">{task.changeRequestMessage}</p>
              </div>
              <button
                className="text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => onDismissChangeRequest?.(task)}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {/* Desktop Layout */}
        <div className="hidden lg:flex lg:flex-col gap-1">
          {/* Line 1: Checkbox + Title + Play/Pause */}
          <div className="flex items-center gap-1">
            <Checkbox
              onClick={(e) => e.stopPropagation()}
              checked={isChecked}
              onCheckedChange={handleCheckboxChange}
              className="shrink-0"
            />
            {isEditingTitle ? (
              <GrowTextarea
                ref={handleTitleMount}
                value={editedTitle}
                onChange={(e) => handleTitleChange(e.target.value)}
                onBlur={handleTitleBlur}
                onKeyDown={(e) => e.key === 'Enter' && handleTitleBlur()}
                wrapperClassName="flex-1 min-w-0"
                sizeClassName="font-semibold text-sm py-0.5 px-1.5"
                className="font-semibold text-sm min-h-0 h-auto py-0.5 px-1.5 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:shadow-none border-none bg-transparent resize-none"
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <h3
                
                className={`font-semibold text-sm text-foreground cursor-text rounded px-1.5 py-0.5 transition-colors flex-1 ${!isTitleExpanded ? 'line-clamp-2' : ''} ${task.status === 'completed' || isFading || (task.completedByEmail && (!task.sharedRecipients || task.sharedRecipients.length === 0)) ? 'line-through opacity-50' : ''}`}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  captureTitleCaret(e);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  openTitleEditor({ expand: true, openTask: true });
                }}
              >
                {editedTitle}
              </h3>
            )}
            {onEditTask && !isMobile && (
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => { e.stopPropagation(); setHandoffOpen(true); }}
                className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-primary"
                title="Hand off to AI"
              >
                <HandToAI variant="full" className="h-4 w-auto" />
              </Button>
            )}
            {onEditTask && !isMobile && (
              <Button
                variant="ghost"
                size="sm"
                onClick={(e) => { e.stopPropagation(); onEditTask(task); }}
                className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                title="Edit task"
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            )}
            {onDeleteTask && !task.assignedToEmail && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => e.stopPropagation()}
                    className="h-8 w-8 p-0 shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                    title="Delete task"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent onClick={(e) => e.stopPropagation()}>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this task?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will permanently delete the task{task.sharedRecipients && task.sharedRecipients.length > 0 ? ' and remove it from all recipients you shared it with' : ''}. This action cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={(e) => { e.stopPropagation(); onDeleteTask(task); }}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Yes, Delete
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <div onClick={(e) => e.stopPropagation()} className={`shrink-0 opacity-100 sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 transition-opacity ${isMobile ? 'hidden' : ''}`}>
              <GoogleCalendarButton
                taskId={task.id}
                task={task}
                synced={!!task.googleCalendarEventId}
                onChange={(s) => { (task as any).googleCalendarEventId = s ? 'pending' : undefined; onUpdate({ ...task }); }}
              />
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleStartStop}
              className="h-8 w-8 p-0 shrink-0"
              aria-label={timer.isRunning ? 'Pause timer' : 'Start timer'}
            >
              {timer.isRunning ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </Button>
          </div>

          {subLabel}

          {/* Line 2: Description */}
          <div className="flex items-center gap-2">
            {isEditingDescription ? (
              <GrowTextarea
                ref={handleDescriptionMount}
                value={editedDescription}
                onChange={(e) => handleDescriptionChange(e.target.value)}
                onBlur={handleDescriptionBlur}
                wrapperClassName="flex-1 min-w-0"
                sizeClassName="text-sm py-0.5 px-1.5"
                className="text-sm min-h-0 h-auto py-0.5 px-1.5 bg-transparent border-none focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:shadow-none text-muted-foreground resize-none"
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <p 
                className={`text-sm text-muted-foreground cursor-text rounded px-1.5 py-0.5 transition-colors flex-1 whitespace-pre-wrap min-w-0 break-words [overflow-wrap:anywhere] ${descriptionOpen ? "after:content-['_'] [&_a]:[word-break:normal]" : 'line-clamp-2'}`}
                data-description-read
                onMouseDown={handleReadViewMouseDown}
                onClick={handleReadViewClick}
              >
                {editedDescription ? (
                  <LinkifiedText text={editedDescription} />
                ) : (
                  'Click to add description...'
                )}
              </p>
            )}
          </div>

          {isExpanded && (() => {
            const links = parseLinks(editedDescription).filter((p) => p.type === 'link');
            if (links.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-1.5 mt-1" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                {links.map((l, i) => {
                  let label = l.content;
                  try { label = new URL(l.href).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
                  return (
                    <a
                      key={i}
                      href={l.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 max-w-[220px] rounded-full bg-primary/10 text-primary border border-primary/30 px-2 py-0.5 text-xs hover:bg-primary/20 transition-colors"
                      title={l.href}
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{label}</span>
                    </a>
                  );
                })}
              </div>
            );
          })()}

          {/* Line 3: Priority + Status + Due Date + Timer + Photo */}
          {isExpanded && (
            <div className="relative flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              {autosaveLabel('absolute right-0 top-1/2 -translate-y-1/2')}
              <div data-description-safe-zone="true">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button 
                      className="inline-flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Badge variant="outline" className={`${priorityColors[task.priority]} cursor-pointer hover:opacity-80`}>
                        {task.priority}
                      </Badge>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center" className="w-32 p-1 bg-card border-border" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                    {(['low', 'medium', 'high', 'urgent'] as const).map((priority) => (
                      <DropdownMenuItem
                        key={priority}
                        onClick={() => onUpdate({ ...task, priority })}
                        className="cursor-pointer"
                      >
                        <Badge variant="outline" className={`${priorityColors[priority]} w-full justify-center`}>
                          {priority}
                        </Badge>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              
              <div data-description-safe-zone="true">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      className="inline-flex"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Badge className={`${statusColors[task.status]} cursor-pointer hover:opacity-80 text-xs`}>
                        {task.status}
                      </Badge>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="center" className="w-40 p-1 bg-card border-border" data-description-safe-zone="true" onClick={(e) => e.stopPropagation()}>
                    {(['todo', 'in-progress', 'completed'] as const).map((status) => (
                      <DropdownMenuItem
                        key={status}
                        onClick={() => onUpdate({ ...task, status })}
                        className="cursor-pointer"
                      >
                        <Badge className={`${statusColors[status]} w-full justify-center`}>
                          {status}
                        </Badge>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              
              <button 
                className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors border border-border rounded px-2 py-1"
                data-description-safe-zone="true"
                onClick={() => (onEditTaskDates ?? onEditTask)?.(task)}
              >
                <Calendar className="w-4 h-4" />
                <span>{task.dueDate ? format(new Date(task.dueDate), 'MMM d') : 'no date'}</span>
              </button>

              <div className="flex items-center gap-1 text-sm text-muted-foreground border border-border rounded px-2 py-1">
                <Clock className="w-4 h-4" />
                <span className="font-mono min-w-[80px]">{formatTime(displaySeconds, true)}</span>
              </div>

              <button
                data-description-safe-zone="true"
                onClick={(e) => { e.stopPropagation(); (onEditTaskImages ?? onEditTask)?.(task); }}
                className={`p-1.5 rounded transition-colors relative ${
                  task.images && task.images.length > 0
                    ? 'text-primary border border-primary bg-primary/15'
                    : 'text-muted-foreground border border-border bg-muted/20'
                }`}
              >
                <Image className="w-4 h-4" />
                {task.images && task.images.length > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-primary-foreground text-[8px] rounded-full w-3 h-3 flex items-center justify-center">
                    {task.images.length}
                  </span>
                )}
              </button>

              <button
                  data-description-safe-zone="true"
                  onClick={() => onAssignTask?.(task)}
                  className="p-1.5 rounded transition-colors text-primary border border-primary/30 bg-primary/10 hover:bg-primary/20 hover:border-primary"
                  title="Share Task"
                >
                  <Share2 className="w-4 h-4" />
                </button>

              <GoogleCalendarButton
                taskId={task.id}
                task={task}
                synced={!!task.googleCalendarEventId}
                onChange={(s) => { (task as any).googleCalendarEventId = s ? 'pending' : undefined; onUpdate({ ...task }); }}
              />

              {task.sharedRecipients && task.sharedRecipients.length > 0 ? (
                <ShareStatusPopover
                  recipients={task.sharedRecipients}
                  itemType="Task"
                  onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
                  allCompleted={task.sharedRecipients.every(r => r.status === 'completed')}
                  onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
                />
              ) : task.completedByEmail && task.status !== 'completed' ? (
                <>
                  <Badge variant="outline" className="bg-success/15 text-success border-success/30 text-xs">
                    ✅ Completed by {task.completedByEmail}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-6 px-2 border-success/30 text-success hover:bg-success/20"
                    onClick={(e) => { e.stopPropagation(); onUpdate({ ...task, status: 'completed' }); }}
                  >
                    <CheckCircle2 className="w-3 h-3 mr-1" />
                    Move to Done
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-6 px-2 border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                    onClick={(e) => { e.stopPropagation(); onRequestChanges?.(task); }}
                  >
                    <AlertTriangle className="w-3 h-3 mr-1" />
                    Changes Needed
                  </Button>
                </>
              ) : null}
            </div>
          )}

          {/* Always-visible shared badge (desktop) */}
          {!isExpanded && task.sharedRecipients && task.sharedRecipients.length > 0 && (
            <div className="flex items-center gap-2 ml-6 mt-1" onClick={(e) => e.stopPropagation()}>
              <ShareStatusPopover
                recipients={task.sharedRecipients}
                itemType="Task"
                onRequestChanges={(email) => onRequestChanges?.({ ...task, completedByEmail: email })}
                allCompleted={task.sharedRecipients.every(r => r.status === 'completed')}
                onMoveAllToDone={() => { onUpdate({ ...task, status: 'completed' }); }}
              />
            </div>
          )}
          {!isExpanded && !task.sharedRecipients?.length && task.completedByEmail && task.status !== 'completed' && (
            <div className="flex items-center gap-2 ml-6 mt-1" onClick={(e) => e.stopPropagation()}>
              <Badge variant="outline" className="bg-success/15 text-success border-success/30 text-xs">
                ✅ Completed by {task.completedByEmail}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                className="text-xs h-6 px-2 border-success/30 text-success hover:bg-success/20"
                onClick={(e) => { e.stopPropagation(); onUpdate({ ...task, status: 'completed' }); }}
              >
                <CheckCircle2 className="w-3 h-3 mr-1" />
                Move to Done
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="text-xs h-6 px-2 border-orange-500/30 text-orange-400 hover:bg-orange-500/20"
                onClick={(e) => { e.stopPropagation(); onRequestChanges?.(task); }}
              >
                <AlertTriangle className="w-3 h-3 mr-1" />
                Changes Needed
              </Button>
            </div>
          )}


          {/* Change request banner (desktop) */}
          {task.changeRequestMessage && (
            <div className="flex items-start gap-2 ml-6 mt-1 p-2 rounded-md bg-orange-500/10 border border-orange-500/30" onClick={(e) => e.stopPropagation()}>
              <AlertTriangle className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-orange-400">Changes Requested</p>
                <p className="text-xs text-muted-foreground mt-0.5">{task.changeRequestMessage}</p>
              </div>
              <button
                className="text-muted-foreground hover:text-foreground shrink-0"
                onClick={() => onDismissChangeRequest?.(task)}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
      </div>
      <HandoffToAIDialog
        open={handoffOpen}
        onOpenChange={setHandoffOpen}
        task={task}
        defaultProvider={(preferences?.ai_handoff_default_provider as AIProvider | null) ?? null}
        defaultImageMode={(preferences?.ai_handoff_image_mode as ImageMode) ?? 'public_link'}
        onPersistDefaults={handlePersistAIDefaults}
      />
    </>
  );
};
