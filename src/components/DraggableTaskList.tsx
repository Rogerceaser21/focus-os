import { useState, useMemo, useRef, useLayoutEffect, useEffect } from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragStartEvent,
  DragOverlay,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Task, Project, TaskPriority } from '@/types/task';
import { TaskListItem } from '@/components/TaskListItem';
import { GripVertical } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { TaskFoldController, prefersReducedMotion } from '@/lib/taskFold';
import { TaskArrivalController } from '@/lib/taskArrival';

interface DraggableTaskListProps {
  tasks: Task[];
  onUpdate: (task: Task) => void;
  onBatchUpdate?: (tasks: Task[]) => void;
  onEditTask?: (task: Task) => void;
  onViewTask?: (task: Task) => void;
  onEditTaskImages?: (task: Task) => void;
  onEditTaskDates?: (task: Task) => void;
  onAssignTask?: (task: Task) => void;
  onRequestChanges?: (task: Task) => void;
  onDismissChangeRequest?: (task: Task) => void;
  onDeleteTask?: (task: Task) => void | Promise<void>;
  globalViewMode: 'full' | 'compact' | 'minimal';
  expandedTaskIds: Set<string>;
  onTaskClick: (taskId: string) => void;
  projects: Project[];
  /** Per-task sub-project caption (P4). Computed by Index during render; this
   * list only forwards it, so the label logic lives in exactly one place. */
  getScopeLabel?: (task: Task) => { name: string; color: string } | undefined;
  isReorderMode?: boolean;
  /** The one task whose card accepts dropped photos (Index decides), or null. */
  imageDropTaskId?: string | null;
  onImageDrop?: (task: Task, files: File[]) => void;
  /** Animate a task opening and closing and keep the clicked row in place (desktop, Compact
   * density, Stage 3). Index sets it only on the visible tab's list; every other user of this
   * list (and of TaskListItem) keeps the instant change. */
  foldMotion?: boolean;
  /** Arrival motion (Stage 5.1): a row that appears in this already-rendered list eases in.
   * Index passes it only on the visible, open (not Done) tab once the first load has finished.
   * `key` is the list's identity (project, special list, search, tab, view, density): a commit
   * whose key differs from the previous one is a switch, never an arrival. `bulkRef` is true for
   * the one commit that follows a whole-list apply (refetch, cache, hydration): never animated. */
  arrival?: { key: string; bulkRef: { current: boolean } };
}

const PRIORITY_ORDER: TaskPriority[] = ['urgent', 'high', 'medium', 'low'];

const ARRIVAL_MAX = 6;

const PRIORITY_LABELS: Record<TaskPriority, { label: string; color: string }> = {
  urgent: { label: 'Urgent', color: 'text-destructive' },
  high: { label: 'High', color: 'text-orange-400' },
  medium: { label: 'Medium', color: 'text-yellow-400' },
  low: { label: 'Low', color: 'text-muted-foreground' },
};

interface SortableTaskItemProps {
  task: Task;
  onUpdate: (task: Task) => void;
  onEditTask?: (task: Task) => void;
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
  projects: Project[];
  scopeLabel?: { name: string; color: string };
  isReorderMode?: boolean;
  onImageDrop?: (files: File[]) => void;
  foldClosing?: boolean;
}

const SortableTaskItem = ({
  task,
  onUpdate,
  onEditTask,
  onViewTask,
  onEditTaskImages,
  onEditTaskDates,
  onAssignTask,
  onRequestChanges,
  onDismissChangeRequest,
  onDeleteTask,
  globalViewMode,
  isIndividuallyExpanded,
  onTaskClick,
  projects,
  scopeLabel,
  isReorderMode,
  onImageDrop,
  foldClosing,
}: SortableTaskItemProps) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 50 : 'auto' as any,
  };

  return (
    <div ref={setNodeRef} style={style} className="flex items-stretch gap-0">
      {isReorderMode && (
        <div
          {...attributes}
          {...listeners}
          className="lg-grip flex items-center px-1 cursor-grab active:cursor-grabbing touch-none text-muted-foreground hover:text-foreground transition-colors rounded-l-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical className="h-4 w-4" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <TaskListItem
          task={task}
          onUpdate={onUpdate}
          autosaveText
          onEditTask={onEditTask}
          onViewTask={onViewTask}
          onEditTaskImages={onEditTaskImages}
          onEditTaskDates={onEditTaskDates}
          onAssignTask={onAssignTask}
          onRequestChanges={onRequestChanges}
          onDismissChangeRequest={onDismissChangeRequest}
          onDeleteTask={onDeleteTask}
          globalViewMode={globalViewMode}
          isIndividuallyExpanded={isIndividuallyExpanded}
          onTaskClick={onTaskClick}
          projects={projects}
          scopeLabel={scopeLabel}
          onImageDrop={onImageDrop}
          foldClosing={foldClosing}
        />
      </div>
    </div>
  );
};

export const DraggableTaskList = ({
  tasks,
  onUpdate,
  onBatchUpdate,
  onEditTask,
  onViewTask,
  onEditTaskImages,
  onEditTaskDates,
  onAssignTask,
  onRequestChanges,
  onDismissChangeRequest,
  onDeleteTask,
  globalViewMode,
  expandedTaskIds,
  onTaskClick,
  projects,
  getScopeLabel,
  isReorderMode,
  imageDropTaskId,
  onImageDrop,
  foldMotion = false,
  arrival,
}: DraggableTaskListProps) => {
  const [activeId, setActiveId] = useState<string | null>(null);

  // ---- Open/close fold (Stage 3, 2026-12-02) ----
  // A task that is closing stays rendered OPEN until its fold has shrunk it to its closed height,
  // so the fold clips the text instead of swapping it out. "closing" is a during-render STATE
  // latch derived from the change of expandedTaskIds (React's adjust-state-while-rendering
  // pattern; never a ref, never a post-paint effect). The heights and the place-keeping are plain
  // DOM work in TaskFoldController (src/lib/taskFold.ts).
  const isMobile = useIsMobile();
  const foldOn = foldMotion && !isMobile && globalViewMode === 'compact' && !isReorderMode && !prefersReducedMotion();
  const [fold, setFold] = useState(() => ({ prev: expandedTaskIds, mode: globalViewMode, closing: new Set<string>() }));
  let closingIds = fold.closing;
  if (fold.prev !== expandedTaskIds || fold.mode !== globalViewMode) {
    const next = new Set<string>();
    if (foldOn && fold.mode === globalViewMode) {
      for (const id of fold.closing) if (!expandedTaskIds.has(id)) next.add(id);
      for (const id of fold.prev) if (!expandedTaskIds.has(id)) next.add(id);
    }
    closingIds = next;
    setFold({ prev: expandedTaskIds, mode: globalViewMode, closing: next });
  } else if (!foldOn && fold.closing.size > 0) {
    closingIds = new Set();
    setFold({ ...fold, closing: closingIds });
  }
  const foldRef = useRef<TaskFoldController | null>(null);
  if (!foldRef.current) foldRef.current = new TaskFoldController();
  const foldCtl = foldRef.current;
  const listRef = useRef<HTMLDivElement | null>(null);
  const plannedRef = useRef(expandedTaskIds);
  useLayoutEffect(() => {
    foldCtl.setRoot(listRef.current);
    foldCtl.onClosed = (ids) => {
      flushSync(() => setFold((f) => {
        if (!ids.some((id) => f.closing.has(id))) return f;
        const rest = new Set(f.closing); ids.forEach((id) => rest.delete(id));
        return { ...f, closing: rest };
      }));
    };
  });
  useLayoutEffect(() => {
    if (plannedRef.current === expandedTaskIds) return;
    plannedRef.current = expandedTaskIds;
    // Desktop only. The phone path (and Full / Minimal density) is untouched.
    if (!foldMotion || isMobile || isReorderMode) { foldCtl.cancel(); return; }
    if (globalViewMode !== 'compact' || !foldCtl.isVisible()) { foldCtl.cancel(); return; }
    if (!foldOn) { foldCtl.holdOnce(); return; } // reduced motion: instant, same end place
    // a task that is still easing in when it is opened: no fold (it cannot measure a half-grown row); the row keeps
    // easing to its new full size and the open appears with it, so no frame carries a whole row's jump
    const arriving = [...expandedTaskIds].filter((id) => arrivalRef.has(id));
    if (arriving.length && closingIds.size === 0) { arriving.forEach((id) => arrivalRef.settle(id)); foldCtl.holdOnce(); return; }
    arrivalRef.finish([...expandedTaskIds, ...closingIds]); // the fold measures real heights
    const doneNow = foldCtl.plan(expandedTaskIds, closingIds);
    if (doneNow.length) {
      // pre-paint, synchronous: a card with nothing to fold is committed closed in this same frame
      setFold((f) => {
        const rest = new Set(f.closing); doneNow.forEach((id) => rest.delete(id));
        return rest.size === f.closing.size ? f : { ...f, closing: rest };
      });
    }
  }, [expandedTaskIds]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => foldCtl.dispose(), [foldCtl]);

  // ---- Arrival motion (Stage 5.1, 2026-12-06) ----
  // Detected in a layout effect (pre-paint) by diffing this commit's ids against the previous
  // commit's. Fires only when: arrival is on (first load done, open tab), the list identity key is
  // unchanged since the previous commit, at most ARRIVAL_MAX rows are new, the commit is not a
  // whole-list apply, the list is on screen, and reduced motion is off. The ids are recorded on
  // EVERY commit, so rows that appeared while the list was hidden or switching never animate later.
  const arrivalCtl = useRef<TaskArrivalController | null>(null);
  if (!arrivalCtl.current) arrivalCtl.current = new TaskArrivalController();
  const arrivalRef = arrivalCtl.current;
  const seenRef = useRef<{ key: string | null; ids: Set<string>; groups: Set<string> }>({ key: null, ids: new Set(), groups: new Set() });
  useLayoutEffect(() => {
    arrivalRef.setRoot(listRef.current);
    const prev = seenRef.current;
    const key = arrival ? arrival.key : null;
    const ids = new Set(tasks.map((t) => t.id));
    const groups = new Set(tasks.map((t) => t.priority));
    seenRef.current = { key, ids, groups };
    if (key !== prev.key) arrivalRef.finishAll(); // a switch ends any motion at once
    if (!arrival || key !== prev.key || prev.key === null) return;
    if (arrival.bulkRef.current) return;
    const added: string[] = [];
    for (const id of ids) if (!prev.ids.has(id)) added.push(id);
    // more than ARRIVAL_MAX rows in one commit, or in motion at once (a big batch trickling in through
    // realtime one message at a time), is a bulk load: the rows appear at once, as before
    if (added.length === 0 || added.length + arrivalRef.size > ARRIVAL_MAX) return;
    if (prefersReducedMotion() || !arrivalRef.isVisible()) return;
    // the header of a priority group that did not exist before eases in with its first row (else it
    // would pop in at full height while the row is still closed)
    arrivalRef.begin(added, [...groups].filter((g) => !prev.groups.has(g)));
  });
  useEffect(() => () => arrivalRef.dispose(), [arrivalRef]);

  const handleItemClick = (taskId: string) => {
    // a click on an arriving row: it keeps easing from where it is (no one-frame snap)
    arrivalRef.settle(taskId);
    if (foldMotion && !isMobile) foldCtl.capture(taskId);
    onTaskClick(taskId);
  };

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(KeyboardSensor)
  );

  // Group tasks by priority (already sorted by sort_order from parent)
  const groupedTasks = useMemo(() => {
    const groups: Record<TaskPriority, Task[]> = {
      urgent: [],
      high: [],
      medium: [],
      low: [],
    };
    tasks.forEach((task) => {
      groups[task.priority].push(task);
    });
    return groups;
  }, [tasks]);

  // Flat ordered list of all task IDs for SortableContext
  const allTaskIds = useMemo(() => {
    const ids: string[] = [];
    PRIORITY_ORDER.forEach((priority) => {
      groupedTasks[priority].forEach((task) => ids.push(task.id));
    });
    return ids;
  }, [groupedTasks]);

  // Find which priority group a task ID belongs to
  const findPriorityGroup = (taskId: string): TaskPriority | null => {
    for (const priority of PRIORITY_ORDER) {
      if (groupedTasks[priority].some((t) => t.id === taskId)) {
        return priority;
      }
    }
    return null;
  };

  const handleDragStart = (event: DragStartEvent) => {
    arrivalRef.finishAll();
    setActiveId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeTask = tasks.find((t) => t.id === active.id);
    const overTask = tasks.find((t) => t.id === over.id);
    if (!activeTask || !overTask) return;

    const activePriority = activeTask.priority;
    const overPriority = overTask.priority;

    if (activePriority === overPriority) {
      // Within same priority group — reorder
      const group = [...groupedTasks[activePriority]];
      const oldIndex = group.findIndex((t) => t.id === active.id);
      const newIndex = group.findIndex((t) => t.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reordered = arrayMove(group, oldIndex, newIndex);
      // Assign new sort_order values
      const updates: Task[] = reordered.map((t, i) => ({
        ...t,
        sortOrder: i,
      }));

      if (onBatchUpdate) {
        onBatchUpdate(updates);
      } else {
        // Fallback: update each individually
        updates.forEach((t) => onUpdate(t));
      }
    } else {
      // Cross-priority — change priority and insert at the drop position
      const targetGroup = [...groupedTasks[overPriority]];
      const overIndex = targetGroup.findIndex((t) => t.id === over.id);
      
      // Insert the moved task into the target group at the right position
      const movedTask = { ...activeTask, priority: overPriority };
      targetGroup.splice(overIndex, 0, movedTask);

      // Re-assign sort_order for the target group
      const updates: Task[] = targetGroup.map((t, i) => ({
        ...t,
        sortOrder: i,
      }));

      // Also re-assign sort_order for the source group (task was removed)
      const sourceGroup = groupedTasks[activePriority].filter((t) => t.id !== active.id);
      const sourceUpdates: Task[] = sourceGroup.map((t, i) => ({
        ...t,
        sortOrder: i,
      }));

      if (onBatchUpdate) {
        onBatchUpdate([...updates, ...sourceUpdates]);
      } else {
        [...updates, ...sourceUpdates].forEach((t) => onUpdate(t));
      }
    }
  };

  const activeTask = activeId ? tasks.find((t) => t.id === activeId) : null;

  const hasTasks = PRIORITY_ORDER.some((p) => groupedTasks[p].length > 0);
  if (!hasTasks) return null;

  /**
   * The ghost. It MUST be portalled to <body>.
   *
   * DragOverlay renders `position: fixed`, and dnd-kit measures that node with
   * getClientRect to build its collision rect (core.esm.js: draggingNodeRect =
   * dragOverlay.rect ?? activeNodeRect -> collisionRect). Left in place, the
   * overlay's nearest ancestor is `.lg-content`, which carries `backdrop-filter`
   * — and a backdrop-filter box is a containing block for fixed descendants.
   * The ghost therefore laid out relative to that panel's origin instead of the
   * viewport, so it rendered offset from the finger AND fed dnd-kit a collision
   * rect ~207px (desktop) / ~73px (phone) below the finger, which is why the
   * drop landed on the wrong row. There is NO transformed ancestor anywhere in
   * the chain — backdrop-filter alone is the containing block that broke it.
   * document.body has no such ancestor, so both symptoms go with the portal.
   */
  const overlay = (
    <DragOverlay modifiers={[restrictToVerticalAxis]}>
      {activeTask ? (
        <div className="opacity-90 shadow-xl rounded-lg">
          <TaskListItem
            task={activeTask}
            onUpdate={() => {}}
            globalViewMode={globalViewMode}
            isIndividuallyExpanded={false}
            onTaskClick={() => {}}
            projects={projects}
            scopeLabel={getScopeLabel?.(activeTask)}
          />
        </div>
      ) : null}
    </DragOverlay>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis]}
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={allTaskIds} strategy={verticalListSortingStrategy}>
        {/* Derived during render, never patched by an effect: while reorder mode
            is on the list is unselectable, so iOS cannot raise its selection
            loupe/highlight over the rows mid-drag. */}
        <div
          ref={listRef}
          className={`flex flex-col gap-1${isReorderMode ? ' lg-reorder-lock' : ''}`}
          onPointerDownCapture={(e) => {
            // A press on a row that is still easing in: the row holds still for the gesture, so the
            // press, the release and the click that follows all hit the same element (the card's press
            // guards compare them). A click takes the row over at full size (handleItemClick); a
            // press that never becomes a click lets it carry on after 0.7 s.
            if (!arrivalRef.running) return;
            const id = (e.target as HTMLElement | null)?.closest?.('[data-task-card]')?.getAttribute('data-task-id');
            if (!id || !arrivalRef.has(id)) return;
            const token = arrivalRef.freeze(id);
            window.setTimeout(() => arrivalRef.thaw(id, token), 700);
          }}
          onPointerUpCapture={(e) => {
            // release without a click: the rest eases in (a click calls finish() first and wins)
            if (!arrivalRef.running) return;
            const id = (e.target as HTMLElement | null)?.closest?.('[data-task-card]')?.getAttribute('data-task-id');
            if (id && arrivalRef.has(id)) window.setTimeout(() => arrivalRef.thaw(id), 100);
          }}
        >
          {PRIORITY_ORDER.map((priority) => {
            const tasksInGroup = groupedTasks[priority];
            if (tasksInGroup.length === 0) return null;

            const { label, color } = PRIORITY_LABELS[priority];

            return (
              <div key={priority}>
                <div className="flex items-center gap-2.5 py-1.5 px-2 lg-phead" data-prio-head={priority}>
                  <div className={`text-[11px] font-extrabold uppercase tracking-[.12em] ${color} lg-prio-${priority}`}>
                    {label}
                  </div>
                  <div className="flex-1 h-px bg-border lg-phead-line" />
                  <span className="text-[11px] font-bold text-muted-foreground">{tasksInGroup.length}</span>
                </div>
                <div className="flex flex-col gap-2 lg-rows">
                  {tasksInGroup.map((task) => (
                    <SortableTaskItem
                      key={task.id}
                      task={task}
                      onUpdate={onUpdate}
                      onEditTask={onEditTask ? (t) => { arrivalRef.settle(t.id); onEditTask(t); } : undefined}
                      onViewTask={onViewTask ? (t) => { arrivalRef.settle(t.id); onViewTask(t); } : undefined}
                      onEditTaskImages={onEditTaskImages}
                      onEditTaskDates={onEditTaskDates}
                      onAssignTask={onAssignTask}
                      onRequestChanges={onRequestChanges}
                      onDismissChangeRequest={onDismissChangeRequest}
                      onDeleteTask={onDeleteTask}
                      globalViewMode={globalViewMode}
                      isIndividuallyExpanded={expandedTaskIds.has(task.id)}
                      onTaskClick={() => handleItemClick(task.id)}
                      foldClosing={closingIds.has(task.id)}
                      projects={projects}
                      scopeLabel={getScopeLabel?.(task)}
                      isReorderMode={isReorderMode}
                      onImageDrop={onImageDrop && imageDropTaskId === task.id ? (files) => onImageDrop(task, files) : undefined}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </SortableContext>

      {typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay}
    </DndContext>
  );
};
