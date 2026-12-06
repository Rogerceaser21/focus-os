// Task list: a task that ARRIVES in a list that is already on screen eases in (Stage 5.1, Task
// Experience, 2026-12-06). Before this the list jumped by a whole row in one frame.
//
// What Igor sees: the new row's height opens from 0 to its full height while it fades in and rises
// a few px; the rows below glide down with it. Calm register: 380 ms (up to 520 ms for a batch), ease-out (sine), no bounce, no
// stagger, no highlight. A batch of arrivals starts together.
//
// How it works (one controller per DraggableTaskList, plain DOM, never React state), same house
// style as taskFold.ts:
// - begin(ids) is called from DraggableTaskList's layout effect, right after the commit that added
//   the rows and BEFORE the browser paints, so the full-size row is never seen for a frame. It
//   writes inline height 0 + opacity 0 on the [data-task-card] root only (that element has no
//   React `style` prop, so a re-render mid-motion never fights it).
// - Every frame each card gets height = natural height x progress. The natural height is MEASURED
//   every frame (inline height cleared, read, written back), so a card whose content changes
//   mid-motion (a density change, a late photo) still lands on its real height with no snap at the
//   end. Each card has its own clock, so a second arrival mid-motion simply adds a track and never
//   re-times the first (no snap).
// - Only height, padding, border width, opacity, overflow and a small `top` offset are written. No transform, no
//   will-change: nothing here creates a compositing layer at the row's birth (the iOS white-flash
//   law). `top` needs a positioned box, so a static card gets position:relative for the motion.
// - finish(ids) / finishAll() / cancel() clear every inline style this module wrote. A click on the
//   arriving row calls finish(id) first so the fold or the read sheet takes over from the row's
//   real size.

const DUR = 380;
/** A batch gets a little longer so its first frames are gentler: 380 ms for one row, +28 ms per extra row, 520 ms at most. */
const batchDur = (n: number) => Math.min(520, DUR + 28 * Math.max(0, n - 1));
const RISE_PX = 6;
/** The rows below never move by more than this in one frame, whatever the batch size: when the eased
 * step of all the arriving rows together would be bigger, the clock of this frame is slowed to fit. */
const FRAME_CAP_PX = 22;
/** A group header that appears with the first row of a new priority group is tracked under this prefix. */
const HEAD = 'head:';

/** Sine ease-out (GSAP sine.out): the softest start of the ease-out family, so a batch of arrivals
 * does not push the rows below by a whole row in its first frame. */
const easeOut = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.sin((t * Math.PI) / 2));

/** Natural (full) size of a row, measured with its inline sizes off. */
interface Nat { natural: number; pt: number; pb: number; bt: number; bb: number }
interface Track { id: string; elapsed: number; dur: number; p: number; p0: number; tail: boolean; wallFrom: number; token: number; madeRelative: boolean; frozen: boolean; settled: boolean; nat: Nat; startedAt: number; beganAt: number; wall: number; measured: boolean; lastH: number }
/** A row is re-measured at most this often (a forced layout of the whole list is the slow part on a 200-row list). */
const REMEASURE_MS = 150;
/** Wall-clock ceiling after a row's first frame: whatever the frame rate, a row is snapped to its real size by then (the 1 s no-inline-style rule). */
const WALL_MAX_MS = 900;
/** After a press ends (or the 700 ms hold lapses) the rest of the height eases over this long, never snaps. */
const TAIL_MS = 200;
/** Progress of a track: the normal ease, or (tail) the remaining stretch from where the press stopped it. */
const prog = (t: Track, el: number) => (t.tail ? t.p0 + (1 - t.p0) * easeOut(el / t.dur) : easeOut(el / t.dur));

export class TaskArrivalController {
  private root: HTMLElement | null = null;
  private tracks = new Map<string, Track>();
  private raf = 0;
  private last = 0;
  private lastMeasure = 0;
  /** Rows begun since the last frame: their first frame counts as one 16 ms frame and starts their wall clock (a stall before the first frame is the browser's, not part of the motion). */
  private fresh = false;

  setRoot(el: HTMLElement | null) { this.root = el; }

  private card(id: string): HTMLElement | null {
    if (!this.root) return null;
    if (id.startsWith(HEAD)) return this.root.querySelector<HTMLElement>(`[data-prio-head="${CSS.escape(id.slice(HEAD.length))}"]`);
    return this.root.querySelector<HTMLElement>(`[data-task-card][data-task-id="${CSS.escape(id)}"]`);
  }

  isVisible() { return !!this.root && this.root.getClientRects().length > 0; }
  get running() { return this.tracks.size > 0; }
  /** Rows moving right now. */
  get size() { let n = 0; for (const id of this.tracks.keys()) if (!id.startsWith(HEAD)) n++; return n; }
  has(id: string) { return this.tracks.has(id); }

  /** Pre-paint: hide the new rows at height 0 and start the clock for all of them together. */
  begin(ids: string[], headPriorities: string[] = []) {
    let started = 0;
    const dur = batchDur(ids.length);
    for (const id of [...headPriorities.map((p) => HEAD + p), ...ids]) {
      if (this.tracks.has(id)) continue;
      const el = this.card(id);
      if (!el || !el.getClientRects().length) continue;
      const cs0 = getComputedStyle(el);
      const nat: Nat = {
        natural: el.getBoundingClientRect().height,
        pt: parseFloat(cs0.paddingTop) || 0, pb: parseFloat(cs0.paddingBottom) || 0,
        bt: parseFloat(cs0.borderTopWidth) || 0, bb: parseFloat(cs0.borderBottomWidth) || 0,
      };
      const madeRelative = cs0.position === 'static';
      if (madeRelative) el.style.position = 'relative';
      el.style.overflow = 'hidden';
      el.style.height = '0px';
      el.style.paddingTop = '0px'; el.style.paddingBottom = '0px';
      el.style.borderTopWidth = '0px'; el.style.borderBottomWidth = '0px';
      el.style.opacity = '0';
      el.style.top = `${RISE_PX}px`;
      this.tracks.set(id, { id, elapsed: 0, dur, p: 0, p0: 0, tail: false, wallFrom: 0, token: 0, madeRelative, frozen: false, settled: false, nat, startedAt: 0, beganAt: performance.now(), wall: WALL_MAX_MS, measured: false, lastH: 0 });
      started++;
    }
    if (started) this.fresh = true;
    if (started && !this.raf) {
      this.last = performance.now();
      this.lastMeasure = this.last;
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.raf = 0;
    // the clock follows the wall clock (a stall on a long list must not stretch the motion past its time); the per-frame
    // growth cap below keeps the rows underneath from jumping after a stall
    let dt = now - this.last; this.last = now;
    if (dt > 250) dt = 250; if (dt < 0) dt = 0;
    if (this.fresh) { dt = Math.min(dt, 16); this.fresh = false; }
    // a stall between begin() and the first frame (a long list re-rendering) shortens the motion by the time lost, down to
    // 60 percent of it, so the whole thing still ends within about 0.6 s of the row appearing (the growth cap keeps each frame small)
    for (const t of this.tracks.values()) if (!t.startedAt) { t.startedAt = now; t.wallFrom = now; t.dur = Math.max(t.dur * 0.6, t.dur - Math.max(0, now - t.beganAt - 32)); }
    // pass 1: sizes are measured once at begin() and re-measured only every REMEASURE_MS (a forced
    // layout of a 200-row list every frame is what made the clock fall behind); between measures a
    // frame only WRITES styles, never reads layout.
    interface M { t: Track; el: HTMLElement; natural: number; pt: number; pb: number; bt: number; bb: number }
    const ms: M[] = [];
    const gone: string[] = [];
    const remeasure = now - this.lastMeasure >= REMEASURE_MS || [...this.tracks.values()].some((t) => t.tail && t.settled);
    if (remeasure) this.lastMeasure = now;
    for (const t of this.tracks.values()) {
      const el = this.card(t.id);
      if (!el) { gone.push(t.id); continue; }
      if (t.frozen) continue;
      // hard backstop, counted from the last thaw: the rest eases over TAIL_MS, never snaps
      if (!t.tail && now - t.wallFrom >= t.wall) this.enterTail(t); // a press is on this row: its geometry stays still until the gesture ends
      // the size taken at begin() can be a few px off (the row is still settling in that commit): the first frame measures again, and takes the new size whatever it is
      const first = !t.measured; t.measured = true;
      if (remeasure || first) {
        el.style.height = ''; el.style.paddingTop = ''; el.style.paddingBottom = '';
        el.style.borderTopWidth = ''; el.style.borderBottomWidth = '';
        const cs = getComputedStyle(el);
        const m2: Nat = {
          natural: el.getBoundingClientRect().height,
          pt: parseFloat(cs.paddingTop) || 0, pb: parseFloat(cs.paddingBottom) || 0,
          bt: parseFloat(cs.borderTopWidth) || 0, bb: parseFloat(cs.borderBottomWidth) || 0,
        };
        // a sub-pixel difference is measurement noise: keeping the old numbers stops the row shrinking by a hair
        if (first || Math.abs(m2.natural - t.nat.natural) >= 2) t.nat = m2;
      }
      ms.push({ t, el, ...t.nat });
    }
    const growth = (f: number) => ms.reduce((sum, m) => sum + m.natural * (prog(m.t, m.t.elapsed + dt * f) - m.t.p), 0);
    let f = 1;
    for (let i = 0; i < 5 && growth(f) > FRAME_CAP_PX; i++) f *= Math.max(0.1, (FRAME_CAP_PX / growth(f)) * 0.97);
    // pass 2: write
    const done: string[] = [...gone];
    for (const m of ms) {
      const t = m.t;
      t.elapsed += dt * f;
      // finish only once the (growth-capped) progress has really reached 1, never by snapping the last stretch
      const p = prog(t, t.elapsed); t.p = p;
      if (p >= 1) { done.push(t.id); continue; }
      const el = m.el;
      // the row only ever grows: if its real size shrinks a few px while it eases in (content settling), the written height waits
      const h = Math.min(m.natural, Math.max(m.natural * p, t.lastH)); t.lastH = h;
      el.style.height = `${h}px`;
      el.style.paddingTop = `${m.pt * p}px`; el.style.paddingBottom = `${m.pb * p}px`;
      el.style.borderTopWidth = `${m.bt * p}px`; el.style.borderBottomWidth = `${m.bb * p}px`;
      el.style.opacity = String(p);
      el.style.top = `${RISE_PX * (1 - p)}px`;
    }
    for (const id of done) this.finish([id]);
    if (this.tracks.size) this.raf = requestAnimationFrame(this.tick);
  };

  /** A press is on this row: hold it exactly as it is, so the press and the release (and the click
   * that follows) hit the same element. The press guards on the card compare the two targets. */
  freeze(id: string): number { const t = this.tracks.get(id); if (!t) return 0; t.frozen = true; return ++t.token; }
  /** The gesture is over without a click taking the row over: the rest of its height eases in over TAIL_MS (no snap). A stale token (a newer press) is ignored. */
  thaw(id: string, token?: number) {
    const t = this.tracks.get(id);
    if (!t || !t.frozen || (token !== undefined && token !== t.token)) return;
    t.frozen = false;
    this.enterTail(t);
    t.wallFrom = performance.now();
  }
  /** A click or tap on the row (read sheet, edit pane, open in place): it stays where it is and the rest of its height eases in over TAIL_MS, never snaps. */
  settle(id: string) {
    const t = this.tracks.get(id);
    if (!t) return;
    t.frozen = false; t.settled = true; // a clicked row re-measures every frame: opening it changes its full size
    if (!t.tail) this.enterTail(t);
  }
  private enterTail(t: Track) { t.tail = true; t.p0 = t.p; t.elapsed = 0; t.dur = TAIL_MS; t.wallFrom = performance.now(); t.wall = Infinity; }

  /** Snap these rows to their real size and clear every inline style written for them. */
  finish(ids: Iterable<string>) {
    for (const id of ids) {
      const t = this.tracks.get(id);
      if (!t) continue;
      this.tracks.delete(id);
      const el = this.card(id);
      if (el) {
        el.style.height = ''; el.style.overflow = ''; el.style.opacity = ''; el.style.top = '';
        el.style.paddingTop = ''; el.style.paddingBottom = '';
        el.style.borderTopWidth = ''; el.style.borderBottomWidth = '';
        if (t.madeRelative) el.style.position = '';
      }
    }
    if (!this.tracks.size && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  finishAll() { this.finish([...this.tracks.keys()]); }
  cancel() { this.finishAll(); }
  dispose() { this.finishAll(); }
}
