// Today list day stepper (14 Dec 2026, task ccc01b50).
//
// The Today list can show another day's tasks: "‹ Sun 13 Dec ›". Every day here is a
// LOCAL day, held as the epoch ms of its local midnight, and compared with the same rule
// the Today filter has always used (both sides set to local midnight, then compared).
// Days are stepped with setDate(+-1), never by adding 24 h, so a clock change can never
// skip or repeat a day.
import { format } from 'date-fns';
import type { Project, Task } from '@/types/task';

/** Local midnight of `d` (or of now), as epoch ms. */
export function localMidnight(d: Date | number = new Date()): number {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/** The local midnight `n` days after the day of `dayMs`. */
export function shiftDay(dayMs: number, n: number): number {
  const x = new Date(dayMs);
  x.setDate(x.getDate() + n);
  x.setHours(0, 0, 0, 0);
  return x.getTime();
}

/** True when the task is due on the local day that starts at `dayMs`. */
export function isDueOnDay(task: Pick<Task, 'dueDate'>, dayMs: number): boolean {
  if (!task.dueDate) return false;
  return localMidnight(task.dueDate) === dayMs;
}

/** "Sun 13 Dec" */
export function formatStepperDay(dayMs: number): string {
  return format(new Date(dayMs), 'EEE d MMM');
}

/** Header title for the Today list on `dayMs`: Today / Yesterday / Tomorrow / "Sat 12 Dec". */
export function todayListTitle(dayMs: number, todayMs: number, todayLabel: string): string {
  if (dayMs === todayMs) return todayLabel;
  if (dayMs === shiftDay(todayMs, -1)) return 'Yesterday';
  if (dayMs === shiftDay(todayMs, 1)) return 'Tomorrow';
  return formatStepperDay(dayMs);
}

/**
 * The ONE rule for "an open task of mine that Bring may move". Used for the button's
 * count AND for the rows written, so the two can never disagree.
 * Not mine: a task in a project someone else owns (whatever its is_shared flag says), a clone of a task shared TO me
 * (assignedToEmail), and a row waiting on a change request.
 */
export function isBringableTask(
  task: Task,
  dayMs: number,
  projects: Pick<Project, 'id' | 'isShared' | 'userId'>[],
  userId: string | undefined,
  isProjectActive: (t: Task) => boolean,
): boolean {
  if (!userId) return false;
  if (task.status === 'completed') return false;
  if (task.changeRequestMessage) return false;
  if (task.assignedToEmail) return false;
  if (!isProjectActive(task)) return false;
  if (!isDueOnDay(task, dayMs)) return false;
  if (task.projectId) {
    const project = projects.find((p) => p.id === task.projectId);
    // Ownership is decided by the project owner alone, never by the is_shared flag:
    // an accepted membership can exist while is_shared is still false (the invite
    // function inserts the member row before it sets the flag, with no error check).
    if (project && project.userId !== userId) return false;
  }
  return true;
}

export function bringLabel(n: number): string {
  return `Bring ${n} open task${n === 1 ? '' : 's'} to today`;
}
