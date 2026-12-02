// Desktop task list: open and close a task with a calm fold, and keep the reader's place
// while it happens (Stage 3, Task Experience, 2026-12-02; approved mock-up:
// hub handoff/mockups/task-experience-2026-12-01/build/sceneA.js, motion "Calm", place-keeping "Glide").
//
// Igor: "the big one closes with speed, I can't see where my cursor is". Before this, a tall open
// task closed in one frame and the row he clicked below it jumped 387 to 624 px away from the mouse.
//
// How it works (one controller per DraggableTaskList, plain DOM, never React state):
// - capture(id): called from the click handler, BEFORE React commits. Records the clicked card's
//   screen top and its closed height (the "from" of an open).
// - plan(): called from DraggableTaskList's layout effect right after the commit that changed which
//   task is open. The closing card is still rendered OPEN (DraggableTaskList keeps it in a
//   during-render "closing" latch), so its text is clipped by the fold, not swapped out. Inline
//   height + overflow go on the [data-task-card] root only: that element has no React `style` prop,
//   so a re-render mid-fold never fights them.
// - Every frame: write the heights, then hold the clicked row. "Hold" = move scrollTop by exactly
//   what the folds above the row take away, so the row stays under the mouse. When the list cannot
//   scroll far enough ("Glide"), the fold is shared between scroll and the row in a fixed ratio, so
//   the row travels only the part scroll cannot absorb, on the fold's own easing, and no blank gap
//   is ever left at the top. A gliding row gets the mock-up's soft highlight so the eye can follow it.
//   A scroll from outside mid-fold (wheel, keyboard, scrollIntoView) moves the hold's baseline and
//   is kept, never written back (fix round, 2026-12-02: paste spec (k) dropped onto a spot the hold
//   had just scrolled away from).
// - A new toggle mid-fold re-plans from the heights on screen at that moment (no snap); finish()
//   and cancel() always clear every inline style this module wrote.

const CLOSE = { dur: 300, ease: 'inOut' as const };
const OPEN = { dur: 320, ease: 'out' as const, delayAfterClose: 40 };
// a fold the row has to follow runs a little longer on an even sine curve: shorter folds stepped
// too coarsely in WebKit (mock-up measurement, 2026-12-01)
const GLIDE = { dur: 460, ease: 'sine' as const };
const HIGHLIGHT_MS = 600;

type Ease = 'inOut' | 'out' | 'sine';
const ease = (k: Ease, t: number) => {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (k === 'out') return 1 - Math.pow(1 - t, 3); // GSAP power2.out
  if (k === 'inOut') return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; // power2.inOut
  return -(Math.cos(Math.PI * t) - 1) / 2; // sine.inOut
};

interface Capture { id: string; top: number; height: number; at: number }
interface Track { id: string; from: number; to: number; dur: number; delay: number; ease: Ease }
interface Run {
  scroller: HTMLElement | null;
  tracks: Track[];
  anchorId: string | null;
  y0: number;
  st0: number;
  /** scrollTop as read back right after this run last wrote it: a different value at the start of
   * a frame means someone else scrolled (wheel, keyboard, scrollIntoView) */
  lastSt: number;
  share: number;
  closingIds: string[];
  start: number;
  elapsed: number;
  last: number;
  raf: number;
  end: number;
  lit: HTMLElement | null;
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const scrollParent = (el: HTMLElement | null): HTMLElement | null => {
  let s = el?.parentElement ?? null;
  while (s && s !== document.body) {
    const oy = getComputedStyle(s).overflowY;
    if (oy === 'auto' || oy === 'scroll') return s;
    s = s.parentElement;
  }
  return null;
};

export class TaskFoldController {
  private root: HTMLElement | null = null;
  private cap: Capture | null = null;
  private run: Run | null = null;
  /** closed height of each task, recorded when it opened: the target of its later close */
  private closedH = new Map<string, number>();
  private litTimers = new Set<number>();
  /** told which closing ids have finished folding; must commit them as closed synchronously */
  onClosed: (ids: string[]) => void = () => {};

  setRoot(el: HTMLElement | null) { this.root = el; }

  private card(id: string): HTMLElement | null {
    if (!this.root) return null;
    return this.root.querySelector<HTMLElement>(`[data-task-card][data-task-id="${CSS.escape(id)}"]`);
  }

  /** Click handler, before the state change: remember where the clicked row is. */
  capture(id: string) {
    const el = this.card(id);
    if (!el || !el.getClientRects().length) { this.cap = null; return; }
    const r = el.getBoundingClientRect();
    this.cap = { id, top: r.top, height: r.height, at: performance.now() };
  }

  private takeCapture(): Capture | null {
    const c = this.cap; this.cap = null;
    // a capture belongs to the commit that follows its click; anything older is stale
    return c && performance.now() - c.at < 1000 ? c : null;
  }

  /** Visible list? (inactive tab panels stay mounted with display:none) */
  isVisible() { return !!this.root && this.root.getClientRects().length > 0; }

  /**
   * Reduced motion / no animation: change instantly, but still keep the clicked row where it was
   * (or, when the list cannot scroll that far, let it land at its final place), in one step.
   */
  holdOnce() {
    const c = this.takeCapture();
    this.cancel();
    if (!c) return;
    const el = this.card(c.id);
    const sc = scrollParent(el);
    if (!el || !sc) return;
    const d = el.getBoundingClientRect().top - c.top;
    if (Math.abs(d) >= 0.5) sc.scrollTop = Math.max(0, sc.scrollTop + d);
  }

  /**
   * After the commit that changed the open task. `open` = ids open now, `closing` = ids still
   * rendered open while they fold shut. Returns ids that cannot fold (no known closed height):
   * the caller commits those as closed straight away.
   */
  plan(open: Set<string>, closing: Set<string>): string[] {
    const c = this.takeCapture();
    // 1. heights on screen right now (an interrupted fold keeps going from where it is)
    const live = new Map<string, number>();
    const prev = this.run;
    if (prev) {
      cancelAnimationFrame(prev.raf);
      for (const t of prev.tracks) { const el = this.card(t.id); if (el && el.style.height) live.set(t.id, el.getBoundingClientRect().height); }
      this.unlight(prev.lit);
    }
    const ids = new Set<string>([...open, ...closing, ...(prev ? prev.tracks.map((t) => t.id) : [])]);
    // 2. natural heights (inline styles off)
    const els = new Map<string, HTMLElement>();
    for (const id of ids) { const el = this.card(id); if (el) { el.style.height = ''; el.style.overflow = ''; els.set(id, el); } }
    if (prev?.scroller) prev.scroller.style.overflowAnchor = '';
    this.run = null;
    const natural = new Map<string, number>();
    for (const [id, el] of els) natural.set(id, el.getBoundingClientRect().height);
    if (c && open.has(c.id) && !live.has(c.id) && !closing.has(c.id)) this.closedH.set(c.id, c.height);

    const tracks: Track[] = [];
    for (const [id, el] of els) {
      if (!el.getClientRects().length) continue;
      let from: number | undefined = live.get(id);
      let to: number | undefined;
      if (closing.has(id)) {
        to = this.closedH.get(id);
        if (to === undefined) continue;
        if (from === undefined) from = natural.get(id);
      } else if (open.has(id)) {
        to = natural.get(id);
        if (from === undefined && c && c.id === id) from = c.height;
      } else {
        continue; // an earlier run's card that is now neither open nor closing: natural height, done
      }
      if (from === undefined || to === undefined || Math.abs(from - to) < 0.5) continue;
      tracks.push({ id, from, to, dur: 0, delay: 0, ease: 'out' });
    }
    // a closing card that has nothing left to fold (unknown closed height, gone, hidden, already
    // there) is committed closed at once by the caller
    const doneNow = [...closing].filter((id) => !tracks.some((t) => t.id === id));
    if (!tracks.length) {
      this.holdAfter(c);
      return doneNow;
    }

    // 3. put the old picture back (from-heights), then measure the anchor and the shortfall
    for (const t of tracks) { const el = els.get(t.id)!; el.style.overflow = 'hidden'; el.style.height = `${t.from}px`; }
    const anchorEl = c ? this.card(c.id) : null;
    const scroller = scrollParent(anchorEl ?? els.get(tracks[0].id) ?? null);
    let y0 = 0, st0 = 0, share = 0;
    if (anchorEl && scroller) {
      y0 = anchorEl.getBoundingClientRect().top;
      st0 = scroller.scrollTop;
      let total = 0;
      for (const t of tracks) {
        const el = els.get(t.id)!;
        if (el !== anchorEl && el.compareDocumentPosition(anchorEl) & Node.DOCUMENT_POSITION_FOLLOWING) total += t.from - t.to;
      }
      const short = total > 0 ? Math.max(0, total - st0) : 0;
      share = total > 0 ? short / total : 0;
    }
    const shrink = tracks.reduce((a, t) => a + Math.max(0, t.from - t.to), 0);
    const gliding = !!anchorEl && share > 0 && share * shrink > 0.5;
    const anyClose = tracks.some((t) => t.to < t.from);
    for (const t of tracks) {
      if (t.to < t.from) {
        t.dur = gliding ? GLIDE.dur : CLOSE.dur; t.ease = gliding ? GLIDE.ease : CLOSE.ease; t.delay = 0;
      } else {
        t.dur = OPEN.dur; t.ease = OPEN.ease; t.delay = anyClose ? OPEN.delayAfterClose : 0;
      }
    }
    if (scroller) scroller.style.overflowAnchor = 'none';
    const now = performance.now();
    const run: Run = {
      scroller, tracks, anchorId: anchorEl ? c!.id : null, y0, st0, lastSt: scroller ? scroller.scrollTop : 0, share,
      closingIds: tracks.filter((t) => closing.has(t.id)).map((t) => t.id),
      start: now, elapsed: 0, last: now, raf: 0,
      end: Math.max(...tracks.map((t) => t.delay + t.dur)),
      lit: null,
    };
    if (gliding && anchorEl) { run.lit = anchorEl; this.light(anchorEl); }
    this.run = run;
    run.raf = requestAnimationFrame(this.tick);
    return doneNow;
  }

  /**
   * A scroll made from outside since the last frame (mouse wheel, keyboard, scrollIntoView) is the
   * user's: move the baseline by it so the hold keeps the row where the user put it, instead of
   * writing the old position back on the next frame. Read at the START of a frame, before this
   * frame's heights are written, so the browser's own clamp after a fold step is never mistaken
   * for an outside scroll.
   */
  private absorb(run: Run) {
    if (!run.anchorId || !run.scroller) return;
    const u = run.scroller.scrollTop - run.lastSt;
    if (Math.abs(u) < 0.5) return;
    run.st0 += u;
    run.y0 -= u;
    run.lastSt = run.scroller.scrollTop;
  }

  private hold(run: Run) {
    if (!run.anchorId || !run.scroller) return;
    const a = this.card(run.anchorId);
    if (!a) return;
    const sc = run.scroller;
    const raw = (a.getBoundingClientRect().top - run.y0) + (sc.scrollTop - run.st0);
    const st = Math.max(0, run.st0 + raw * (1 - run.share));
    if (Math.abs(st - sc.scrollTop) >= 0.01) sc.scrollTop = st;
    run.lastSt = sc.scrollTop;
  }

  private tick = (now: number) => {
    const run = this.run;
    if (!run) return;
    // a stalled frame (first layout of a big card) must not skip the motion: count it as one frame
    // and a slow-but-steady frame (30 fps) advances at most 24 ms, so a gliding row never steps
    // more than about 36 px between two frames
    let dt = now - run.last; run.last = now;
    if (dt > 80) dt = 16;
    else if (dt > 24) dt = 24;
    if (dt < 0) dt = 0;
    run.elapsed += dt;
    this.apply(run, run.elapsed);
    if (run.elapsed >= run.end) { this.finish(); return; }
    run.raf = requestAnimationFrame(this.tick);
  };

  private apply(run: Run, ms: number) {
    this.absorb(run);
    for (const t of run.tracks) {
      const el = this.card(t.id);
      if (!el) continue;
      const p = ease(t.ease, (ms - t.delay) / t.dur);
      el.style.overflow = 'hidden';
      el.style.height = `${t.from + (t.to - t.from) * p}px`;
    }
    this.hold(run);
  }

  /** End of a fold: commit the closed cards, drop every inline style, one last hold. */
  private finish() {
    const run = this.run;
    if (!run) return;
    this.run = null;
    cancelAnimationFrame(run.raf);
    this.apply(run, run.end);
    if (run.closingIds.length) this.onClosed(run.closingIds); // synchronous commit (flushSync)
    for (const t of run.tracks) { const el = this.card(t.id); if (el) { el.style.height = ''; el.style.overflow = ''; } }
    this.hold(run);
    if (run.scroller) run.scroller.style.overflowAnchor = '';
    if (run.lit) { const lit = run.lit; const id = window.setTimeout(() => { this.litTimers.delete(id); this.unlight(lit); }, HIGHLIGHT_MS); this.litTimers.add(id); }
  }

  private holdAfter(c: Capture | null) {
    if (!c) return;
    const el = this.card(c.id); const sc = scrollParent(el);
    if (!el || !sc) return;
    const d = el.getBoundingClientRect().top - c.top;
    if (Math.abs(d) >= 0.5) sc.scrollTop = Math.max(0, sc.scrollTop + d);
  }

  private light(el: HTMLElement) {
    const HL = 'hsl(var(--glass-glow))';
    el.style.transition = 'box-shadow 600ms ease, border-color 600ms ease';
    el.style.borderColor = HL;
    el.style.boxShadow = `0 12px 40px hsl(var(--glass-shadow)), 0 0 0 1px ${HL}, 0 0 20px ${HL}`;
  }

  private unlight(el: HTMLElement | null) {
    if (!el) return;
    el.style.borderColor = ''; el.style.boxShadow = '';
    window.setTimeout(() => { if (!el.style.boxShadow) el.style.transition = ''; }, 650);
  }

  /** Stop everything at once and clear every inline style (unmount, density change, hidden list). */
  cancel() {
    const run = this.run;
    this.run = null;
    if (!run) return;
    cancelAnimationFrame(run.raf);
    for (const t of run.tracks) { const el = this.card(t.id); if (el) { el.style.height = ''; el.style.overflow = ''; } }
    if (run.scroller) run.scroller.style.overflowAnchor = '';
    if (run.lit) { run.lit.style.borderColor = ''; run.lit.style.boxShadow = ''; run.lit.style.transition = ''; }
  }

  dispose() {
    this.cancel();
    for (const id of this.litTimers) window.clearTimeout(id);
    this.litTimers.clear();
  }

  get running() { return !!this.run; }
}
