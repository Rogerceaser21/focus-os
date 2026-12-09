// One place that knows whether an Add Task panel holds text that is not confirmed saved
// (task A1, 2026-12-09: a note typed into Add Task must never be lost).
//
// The open Add Task panel registers an "asker" while it holds unconfirmed text. Anything that
// would take the panel off the screen (opening another task's Edit pane in its place, an in-app
// navigation) calls runOrAsk(proceed): with no asker registered it just proceeds, otherwise the
// panel asks the person first and only calls proceed() after they chose to discard.

type Asker = (proceed: () => void) => void;

let current: Asker | null = null;

export function setUnsavedAsker(asker: Asker | null): void {
  current = asker;
}

/** Runs `proceed` now, or first asks the open Add Task panel when it holds unsaved text. */
export function runOrAsk(proceed: () => void): void {
  if (current) current(proceed);
  else proceed();
}
