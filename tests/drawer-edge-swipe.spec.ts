// EDGE SWIPE OPENS PROJECTS (2026-12-05), reworked 2026-12-06 into a GESTURE. Igor (5 Dec): "I want to
// be able to swipe from the left for the projects". Igor (6 Dec): "The jitter happens because it
// follows my thumb as I move it across rather than it just being a gesture that opens and closes it at
// our pre conceived pace". On a phone (below 768 px, touch only) a swipe that starts at the left edge
// of the screen and is RECOGNISED (30 px mostly rightward, or a flick faster than 0.5 px/ms over at
// least 15 px) triggers the same open the Projects button does: the panel plays its own CSS open
// transition (600 ms on the phone since 12 Dec 2026, the Calmer spring; was 380 ms) from fully closed,
// and never moves with the finger, before or after. A leftward swipe on the open panel, recognised the
// same way, triggers the overlay tap's close (400 ms on the phone; was 260 ms).
// Width: both gestures live below 768 px only. At 768 px and wider (an iPad upright, about 820 px) a
// touch on the open overlay drawer still gets the OLD grab-and-throw, unchanged (fix round 2: the brief
// says 768 px and wider must not change, and no ruling extends the gesture there). Mouse unchanged.
//
// Real demo account, real backend, real touch drags through CDP Input.dispatchTouchEvent (the browser
// then makes real pointer events, pointercancel included). Seeds one zz project with zz tasks, deletes
// exactly those after, and proves the demo baseline.
//
// Run: PW_PORT=8095 npx playwright test --project=mobile-touch tests/drawer-edge-swipe.spec.ts
import { test, expect, type Page, type Browser } from '@playwright/test';
import {
  BASELINE_PROJECTS, BASELINE_TASKS, type Session,
  restSignIn, restInsert, restDelete, restCount, signIn, onebarPick, readSheet, editSheet, scrollState,
  ANON_KEY, SUPABASE_URL,
} from './helpers/readViewEnv';

const stamp = Date.now().toString().slice(-6);
const PROJECT = `zz Swipe ${stamp}`;
const TASKS = Array.from({ length: 20 }, (_, i) => `zz Swipe task ${String(i + 1).padStart(2, '0')} ${stamp}`);
const PANEL = 'div.lg-side[data-state][role="dialog"]';
const OVERLAY = 'div.lg-side-overlay[data-state]';
const EDGE_LIMIT = 20; // the start zone: x from 0 to 20 px, full height

let s: Session;
let projectId = '';
const taskIds: string[] = [];
let authStorage: { name: string; value: string }[] = [];

test.beforeAll(async ({ browser, request }: { browser: Browser; request: import('@playwright/test').APIRequestContext }) => {
  s = await restSignIn(request);
  projectId = await restInsert(request, s, 'focusos_projects', { name: PROJECT, color: '#8b5cf6', user_id: s.userId });
  for (const title of TASKS) {
    taskIds.push(await restInsert(request, s, 'focusos_tasks', {
      user_id: s.userId, project_id: projectId, title, description: 'zz swipe body', status: 'todo', priority: 'high',
    }));
  }
  const ctx = await browser.newContext({ storageState: undefined, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await signIn(p);
  const st = await ctx.storageState();
  authStorage = st.origins.flatMap((o) => o.localStorage);
  await ctx.close();
});

// sign in once (beforeAll), then hand each test's page the same saved session
test.beforeEach(async ({ page }) => {
  await page.context().addInitScript((entries: { name: string; value: string }[]) => {
    for (const e of entries) if (localStorage.getItem(e.name) === null) localStorage.setItem(e.name, e.value);
  }, authStorage);
});

test.afterAll(async ({ request }) => {
  const leaks: string[] = [];
  for (const id of taskIds) { const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
  if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
  console.log(`[cleanup] task rows deleted: ${taskIds.length}, project: 1`);
  expect(leaks, 'every row this run created must be deleted').toEqual([]);
  expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
});

// ---------- helpers ----------
type Pt = { x: number; y: number };

/** A real touch drag: start, `steps` moves `stepMs` apart along a straight line, optional hold, end. */
const touchDrag = async (page: Page, from: Pt, to: Pt, steps = 14, stepMs = 16, opts: { holdMs?: number; end?: 'end' | 'cancel' | 'second-finger'; stampEvents?: boolean } = {}) => {
  const cdp = await page.context().newCDPSession(page);
  // stampEvents: give each event an exact timestamp stepMs apart, so the page's velocity reading is
  // the gesture's own speed and not the speed of this loaded Mac's CDP round trips.
  const t0 = Date.now() / 1000;
  const ts = (i: number) => (opts.stampEvents ? { timestamp: t0 + (i * stepMs) / 1000 } : {});
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }], ...ts(0) });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }], ...ts(i) });
      if (stepMs) await page.waitForTimeout(stepMs);
    }
    if (opts.holdMs) await page.waitForTimeout(opts.holdMs);
    if (opts.end === 'cancel') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    } else if (opts.end === 'second-finger') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: to.x, y: to.y }, { x: 300, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x + 30, y: to.y }, { x: 310, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], ...ts(steps) });
    }
  } finally {
    await cdp.detach();
  }
};

/** A real touch path through several points: start at the first, `stepsPerLeg` moves per leg, optional hold, end. */
const touchPath = async (page: Page, pts: Pt[], stepsPerLeg = 10, stepMs = 16, opts: { holdMs?: number; holdAt?: number; end?: 'end' | 'cancel' | 'second-finger' } = {}) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pts[0].x, y: pts[0].y }] });
    let last = pts[0];
    for (let leg = 1; leg < pts.length; leg++) {
      const a = pts[leg - 1]; const b = pts[leg];
      for (let i = 1; i <= stepsPerLeg; i++) {
        last = { x: a.x + ((b.x - a.x) * i) / stepsPerLeg, y: a.y + ((b.y - a.y) * i) / stepsPerLeg };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [last] });
        if (stepMs) await page.waitForTimeout(stepMs);
      }
      if (opts.holdMs && opts.holdAt === leg) await page.waitForTimeout(opts.holdMs);
    }
    if (opts.holdMs && opts.holdAt === undefined) await page.waitForTimeout(opts.holdMs);
    if (opts.end === 'cancel') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    } else if (opts.end === 'second-finger') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [last, { x: 300, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: last.x + 30, y: last.y }, { x: 310, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
  } finally {
    await cdp.detach();
  }
};

// ---------- per-frame recorder ----------
// Every animation frame: the panel's COMPUTED translateX (what is on screen), its inline transform and
// data-dragging. Plus: every touchmove (x, y, when), every data-state flip of the panel, every inline
// style / data-dragging write on it, element nodes added or removed anywhere, and transitions that
// start on the panel. All times are performance.now() in the page.
type Frame = { t: number; x: number; inline: string; dragging: boolean; state: string | null };
type Rec = {
  fr: Frame[]; st: { t: number; x: number; y: number }[]; mv: { t: number; x: number; y: number }[]; flips: { t: number; state: string | null }[];
  attr: string[]; mut: { t: number; d: string; drawer: boolean }[]; trans: { t: number; d: string }[];
  samePanel: boolean; sameOverlay: boolean;
};

const startRec = (page: Page) => page.evaluate(({ sel, ov }) => {
  type W = { __rec: Omit<Rec, 'samePanel' | 'sameOverlay'>; __recOn?: boolean; __recPanel: HTMLElement; __recOverlay: Element | null };
  const w = window as unknown as W;
  w.__rec = { fr: [], st: [], mv: [], flips: [], attr: [], mut: [], trans: [] };
  if (w.__recOn) return;
  w.__recOn = true;
  const panel = document.querySelector(sel) as HTMLElement;
  w.__recPanel = panel;
  w.__recOverlay = document.querySelector(ov);
  const tick = () => {
    const tr = getComputedStyle(panel).transform;
    const x = tr && tr !== 'none' ? new DOMMatrixReadOnly(tr).m41 : 0;
    w.__rec.fr.push({ t: performance.now(), x, inline: panel.style.transform, dragging: panel.hasAttribute('data-dragging'), state: panel.getAttribute('data-state') });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  // Touch times are the events' own timeStamp (the clock the page's recogniser reads), which shares
  // performance.now()'s time origin with the frames.
  window.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t && e.touches.length === 1) w.__rec.st.push({ t: e.timeStamp, x: t.clientX, y: t.clientY }); }, { passive: true, capture: true });
  window.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (t) w.__rec.mv.push({ t: e.timeStamp, x: t.clientX, y: t.clientY }); }, { passive: true, capture: true });
  new MutationObserver((recs) => {
    const now = performance.now();
    for (const r of recs) {
      if (r.attributeName === 'data-state') w.__rec.flips.push({ t: now, state: panel.getAttribute('data-state') });
      else w.__rec.attr.push(`${r.attributeName}=${panel.getAttribute(r.attributeName ?? '')}`);
    }
  }).observe(panel, { attributes: true, attributeFilter: ['data-state', 'style', 'data-dragging'] });
  new MutationObserver((recs) => {
    const now = performance.now();
    const ov = w.__recOverlay;
    for (const r of recs) {
      // drawer: the change is the panel or the overlay themselves, contains them, or happens inside them
      const touches = (n: Node) => n === panel || n === ov || n.contains(panel) || (!!ov && n.contains(ov));
      const inside = panel.contains(r.target) || (!!ov && ov.contains(r.target));
      r.addedNodes.forEach((n) => { if (n.nodeType === 1) w.__rec.mut.push({ t: now, drawer: inside || touches(n), d: `+${(n as Element).tagName}.${String((n as Element).className).split(' ')[0]}` }); });
      r.removedNodes.forEach((n) => { if (n.nodeType === 1) w.__rec.mut.push({ t: now, drawer: inside || touches(n), d: `-${(n as Element).tagName}.${String((n as Element).className).split(' ')[0]}` }); });
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('transitionstart', (e) => { if (e.target === panel) w.__rec.trans.push({ t: performance.now(), d: (e as TransitionEvent).propertyName }); }, true);
}, { sel: PANEL, ov: OVERLAY });

const readRec = (page: Page): Promise<Rec> => page.evaluate(({ sel, ov }) => {
  const w = window as unknown as { __rec: Omit<Rec, 'samePanel' | 'sameOverlay'>; __recPanel: Element; __recOverlay: Element | null };
  return { ...w.__rec, samePanel: w.__recPanel === document.querySelector(sel) && w.__recPanel.isConnected, sameOverlay: w.__recOverlay === document.querySelector(ov) && !!w.__recOverlay?.isConnected };
}, { sel: PANEL, ov: OVERLAY });

type Motion = { x0: number; x1: number; start: number; end: number; dur: number; between: number; backwards: number; curve: { tau: number; x: number }[] };
/** The one run of motion in the frames: from the last frame at rest to the first frame at the final value. */
const motionOf = (fr: Frame[]): Motion | null => {
  if (fr.length < 3) return null;
  const x0 = fr[0].x; const x1 = fr[fr.length - 1].x;
  const s = fr.findIndex((f) => Math.abs(f.x - x0) > 0.1);
  let e = -1;
  for (let i = fr.length - 1; i >= 0; i--) if (Math.abs(fr[i].x - x1) > 0.1) { e = i; break; }
  if (s < 1 || e < s || e + 1 >= fr.length) return null;
  const start = (fr[s - 1].t + fr[s].t) / 2; const end = (fr[e].t + fr[e + 1].t) / 2;
  const dir = Math.sign(x1 - x0);
  let backwards = 0;
  for (let i = s; i <= e + 1; i++) if ((fr[i].x - fr[i - 1].x) * dir < -0.1) backwards++;
  const between = fr.slice(s, e + 1).filter((f) => Math.abs(f.x - x0) > 0.1 && Math.abs(f.x - x1) > 0.1).length;
  return { x0, x1, start, end, dur: end - start, between, backwards, curve: fr.slice(s - 1, e + 2).map((f) => ({ tau: f.t - start, x: f.x })) };
};
/** Largest gap between two motion curves at the same time since their own start. */
const curveGap = (a: Motion, b: Motion) => {
  const at = (m: Motion, tau: number) => {
    const c = m.curve;
    if (tau <= c[0].tau) return c[0].x;
    for (let i = 1; i < c.length; i++) if (c[i].tau >= tau) {
      const k = (tau - c[i - 1].tau) / Math.max(1e-6, c[i].tau - c[i - 1].tau);
      return c[i - 1].x + k * (c[i].x - c[i - 1].x);
    }
    return c[c.length - 1].x;
  };
  let worst = 0;
  for (const p of a.curve) if (p.tau >= 0 && p.tau <= Math.min(a.dur, b.dur)) worst = Math.max(worst, Math.abs(p.x - at(b, p.tau)));
  return worst;
};
const fmt = (m: Motion | null) => (m ? `x ${m.x0.toFixed(1)} -> ${m.x1.toFixed(1)} over ${m.dur.toFixed(0)} ms, ${m.between} in-between frames, ${m.backwards} backward steps` : 'NO MOTION');

/**
 * The moment the page must recognise the swipe, worked out from the recorded moves with the page's own
 * rule: 30 px of travel in the swipe direction (more sideways than vertical), or a flick of at least
 * 15 px faster than 0.5 px/ms over the last 100 ms.
 */
const recognitionMove = (mv: Rec['mv'], dir: 1 | -1, startX: number, startY: number, startT: number) => {
  const hist = [{ x: startX, t: startT }];
  for (const q of mv) {
    hist.push({ x: q.x, t: q.t });
    const travel = (q.x - startX) * dir;
    if (travel < 15 || travel <= Math.abs(q.y - startY)) continue;
    if (travel >= 30) return q;
    const ref = hist.find((h) => q.t - h.t <= 100) ?? q;
    if (((q.x - ref.x) / Math.max(1, q.t - ref.t)) * dir > 0.5) return q;
  }
  return undefined;
};

/**
 * The no-follow + pace checks for one recorded gesture. Every frame before the finger has travelled
 * 15 px (the floor: under it nothing may ever happen) must sit at rest, and the motion must start at the
 * recognition move (the page's own rule replayed on the recorded moves) and run at the CSS pace.
 */
const expectGesture = (r: Rec, what: string, o: { dir: 1 | -1; startX: number; startY: number; minMs: number; maxMs: number }) => {
  const m = motionOf(r.fr);
  expect(r.st.length, `${what}: one touchstart recorded`).toBe(1);
  const recogMove = recognitionMove(r.mv, o.dir, r.st[0].x, r.st[0].y, r.st[0].t);
  const floorMove = r.mv.find((q) => (q.x - o.startX) * o.dir >= 15);
  const beforeFloor = floorMove ? r.fr.filter((f) => f.t < floorMove.t) : [];
  const movedEarly = beforeFloor.filter((f) => Math.abs(f.x - r.fr[0].x) > 0.1);
  const inlines = r.fr.filter((f) => f.inline !== '' || f.dragging).length;
  const attrBad = r.attr.filter((a) => a.includes('transform') || a.startsWith('data-dragging'));
  console.log(`[${what}] ${fmt(m)}; frames before the 15 px floor ${beforeFloor.length} (moved: ${movedEarly.length}); 15 px move t=${floorMove?.t.toFixed(0)}, recognition move t=${recogMove?.t.toFixed(0)} (travel ${recogMove ? ((recogMove.x - o.startX) * o.dir).toFixed(0) : '?'} px), motion start t=${m?.start.toFixed(0)}; frames with inline/data-dragging ${inlines}; style/dragging writes ${JSON.stringify(attrBad)}; flips ${r.flips.map((f) => f.state).join(',')}`);
  expect(m, `${what}: the panel moved`).not.toBeNull();
  expect(recogMove, `${what}: the finger reached the recognition point`).toBeTruthy();
  expect(beforeFloor.length, `${what}: frames were sampled before the 15 px floor`).toBeGreaterThan(0);
  expect(movedEarly.length, `${what}: the panel did not move before the finger travelled 15 px`).toBe(0);
  expect(inlines, `${what}: no frame carried an inline transform or data-dragging`).toBe(0);
  expect(attrBad, `${what}: no inline transform or data-dragging was ever written`).toEqual([]);
  expect(m!.start, `${what}: the motion starts at recognition, not before`).toBeGreaterThanOrEqual(recogMove!.t - 50);
  expect(m!.start - recogMove!.t, `${what}: the motion starts within 150 ms of recognition`).toBeLessThanOrEqual(150);
  expect(m!.dur, `${what}: duration ${m!.dur.toFixed(0)} ms`).toBeGreaterThanOrEqual(o.minMs);
  expect(m!.dur, `${what}: duration ${m!.dur.toFixed(0)} ms`).toBeLessThanOrEqual(o.maxMs);
  expect(m!.between, `${what}: at least 5 in-between positions`).toBeGreaterThanOrEqual(5);
  expect(m!.backwards, `${what}: the panel only ever moves one way`).toBe(0);
  expect(r.flips.length, `${what}: exactly one open/close per touch`).toBe(1);
  return m!;
};

const panelState = (page: Page) => page.locator(PANEL).first().getAttribute('data-state');

const expectClosedClean = async (page: Page, what: string) => {
  await page.waitForTimeout(500);
  const r = await page.locator(PANEL).first().evaluate((el) => ({
    state: el.getAttribute('data-state'), inline: (el as HTMLElement).style.transform, dragging: el.hasAttribute('data-dragging'),
  }));
  expect(r, `${what}: panel closed, no inline transform, no data-dragging`).toEqual({ state: 'closed', inline: '', dragging: false });
};

const expectOpen = async (page: Page, what: string) => {
  await expect(page.locator(PANEL).first(), what).toHaveAttribute('data-state', 'open', { timeout: 5000 });
  await page.waitForTimeout(450);
  const r = await page.locator(PANEL).first().evaluate((el) => ({ inline: (el as HTMLElement).style.transform, dragging: el.hasAttribute('data-dragging'), left: Math.round(el.getBoundingClientRect().left) }));
  expect(r.inline, `${what}: inline transform cleared after open`).toBe('');
  expect(r.dragging, `${what}: data-dragging cleared after open`).toBe(false);
  expect(r.left, `${what}: panel settled fully open`).toBeGreaterThanOrEqual(0);
};

const closeByOverlay = async (page: Page) => {
  await page.touchscreen.tap(360, 200);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'closed', { timeout: 5000 });
  await page.waitForTimeout(450);
};

const gotoApp = async (page: Page) => {
  await page.goto(`/app?view=${projectId}`);
  await expect(page.locator('[data-testid="onebar-title"]')).toBeVisible({ timeout: 30000 });
  await onebarPick(page, 'onebar-view-list');
  await onebarPick(page, 'onebar-density-compact');
  await expect(page.locator('[data-task-card]:visible').filter({ hasText: TASKS[0] }).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  await expect(page.locator(PANEL)).toHaveCount(1);
};
const gotoHome = async (page: Page) => {
  await page.goto('/home');
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await page.waitForTimeout(1500);
};
const gotoMeetings = async (page: Page) => {
  await page.goto('/meetings');
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await page.waitForTimeout(1500);
};

const MID = 422;
// Phone pace since 12 Dec 2026 (index.css, below 768 px): Calmer, 600 ms open / 400 ms close on a
// linear() spring. Same tolerance style as the old 380/260 bands (-80/+120 and -60/+90).
const OPEN_MS = { minMs: 520, maxMs: 720 }; // the Projects button's own 600 ms open
const CLOSE_MS = { minMs: 340, maxMs: 490 }; // the overlay tap's own 400 ms close
const expectRestPositions = (m: Motion, what: string, opening: boolean) => {
  // closed = translateX(-100% - 60px) = -340 px; open = 0
  const [from, to] = opening ? [m.x0, m.x1] : [m.x1, m.x0];
  expect(from, `${what}: closed position`).toBeLessThanOrEqual(-300);
  expect(Math.abs(to), `${what}: open position`).toBeLessThanOrEqual(0.5);
};

// ---------- (1) the swipe opens the drawer: a gesture at the button's pace, never following the finger ----------
test.describe('(1) edge swipe opens Projects', () => {
  for (const [name, go] of [['/app', gotoApp], ['/home', gotoHome], ['/meetings', gotoMeetings]] as const) {
    test(`${name}: swipe x=4 -> 220 opens at the button's pace; the panel never follows the finger (starts 4, 1, zone limit); nothing created or destroyed before recognition`, async ({ page }) => {
      await go(page);
      for (const sx of [4, 1, EDGE_LIMIT]) {
        await startRec(page);
        await touchDrag(page, { x: sx, y: MID }, { x: 220, y: MID }, 18, 16);
        await page.waitForTimeout(700);
        const r = await readRec(page);
        const m = expectGesture(r, `${name} start x=${sx}`, { dir: 1, startX: sx, startY: MID, ...OPEN_MS });
        expectRestPositions(m, `${name} start x=${sx}`, true);
        const recogT = recognitionMove(r.mv, 1, r.st[0].x, r.st[0].y, r.st[0].t)!.t;
        const earlyMut = r.mut.filter((q) => q.t < recogT && q.drawer).map((q) => q.d);
        const panelTrans = r.trans.filter((q) => q.d === 'transform');
        console.log(`[${name} start x=${sx}] drawer nodes +/- before recognition ${earlyMut.length}; all nodes +/- during the run ${r.mut.length} (${r.mut.slice(0, 6).map((q) => `${q.d}${q.drawer ? ' [drawer]' : ''} @${(q.t - recogT).toFixed(0)}ms`).join(' | ')}); panel transform transitions started ${panelTrans.length}`);
        // White-flash law: nothing is created or destroyed by the gesture itself, and the panel and the
        // overlay are the same, already-rastered elements throughout (what mounts inside the panel when
        // it opens mounts exactly as it does for the Projects button).
        expect(earlyMut, 'no drawer element created or destroyed before the swipe was recognised').toEqual([]);
        expect(r.samePanel && r.sameOverlay, 'the panel and the overlay are the same elements (never re-created)').toBe(true);
        // The one transition that starts on the panel is its own CSS open, at recognition.
        expect(panelTrans.length, 'exactly one transform transition starts on the panel (its own open)').toBe(1);
        expect(panelTrans[0].t, 'it starts at recognition').toBeGreaterThanOrEqual(recogT - 50);
        await expectOpen(page, `${name} swipe from x=${sx}`);
        await closeByOverlay(page);
        await expectClosedClean(page, `${name} after overlay close (start x=${sx})`);
      }
    });
  }

  test('/app: the open plays at the Projects button\'s own pace whatever the thumb does after recognition (keeps going, holds still, goes back left)', async ({ page }) => {
    await gotoApp(page);
    const dockBtn = page.locator('div.fixed.bottom-0 button').first();
    const db = (await dockBtn.boundingBox())!;
    await startRec(page);
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await page.waitForTimeout(800);
    const rb = await readRec(page);
    const button = motionOf(rb.fr);
    console.log(`[pace] Projects button open: ${fmt(button)}`);
    expect(button, 'the button open moved the panel').not.toBeNull();
    expectRestPositions(button!, 'button open', true);
    await closeByOverlay(page);
    await expectClosedClean(page, 'after the button open');
    const variants: [string, Pt[], { holdMs?: number; holdAt?: number }][] = [
      ['keeps going to x=300', [{ x: 4, y: MID }, { x: 300, y: MID }], {}],
      ['stops at x=50 and holds 700 ms', [{ x: 4, y: MID }, { x: 50, y: MID }], { holdMs: 700, holdAt: 1 }],
      ['goes right 60 px then back left to x=8', [{ x: 4, y: MID }, { x: 64, y: MID }, { x: 8, y: MID }], {}],
    ];
    for (const [label, pts, opts] of variants) {
      await startRec(page);
      await touchPath(page, pts, 10, 16, opts);
      await page.waitForTimeout(700);
      const r = await readRec(page);
      const m = expectGesture(r, `pace: ${label}`, { dir: 1, startX: 4, startY: MID, ...OPEN_MS });
      expectRestPositions(m, `pace: ${label}`, true);
      const gap = curveGap(m, button!);
      console.log(`[pace] ${label}: duration ${m.dur.toFixed(0)} ms vs button ${button!.dur.toFixed(0)} ms; worst gap to the button's curve ${gap.toFixed(1)} px; flips ${r.flips.map((f) => f.state).join(',')}`);
      expect(Math.abs(m.dur - button!.dur), `${label}: same duration as the button open (within 80 ms)`).toBeLessThanOrEqual(80);
      expect(gap, `${label}: same curve as the button open (within a quarter of the travel)`).toBeLessThanOrEqual(85);
      expect(r.flips.map((f) => f.state), `${label}: opened once, never closed`).toEqual(['open']);
      await expectOpen(page, `pace: ${label}`);
      await closeByOverlay(page);
      await expectClosedClean(page, `after pace: ${label}`);
    }
  });

  test('/app: start x=1 opens; start at the outer limit of the zone opens; just outside it does not', async ({ page }) => {
    await gotoApp(page);
    await touchDrag(page, { x: 1, y: 300 }, { x: 220, y: 300 });
    await expectOpen(page, 'start x=1');
    await closeByOverlay(page);
    await touchDrag(page, { x: EDGE_LIMIT, y: 600 }, { x: 240, y: 600 });
    await expectOpen(page, `start x=${EDGE_LIMIT}`);
    await closeByOverlay(page);
    await touchDrag(page, { x: EDGE_LIMIT + 10, y: 600 }, { x: 250, y: 600 });
    await expectClosedClean(page, `start x=${EDGE_LIMIT + 10} (outside the zone)`);
  });

  test('/app: a flick (60 px in 80 ms) opens', async ({ page }) => {
    await gotoApp(page);
    const v = await page.evaluate(() => {
      const w = window as unknown as { __ft: number[] };
      w.__ft = [];
      document.addEventListener('touchstart', (e) => w.__ft.push(e.timeStamp), { capture: true });
      document.addEventListener('touchmove', (e) => w.__ft.push(e.timeStamp), { capture: true });
      return true;
    });
    expect(v).toBeTruthy();
    await touchDrag(page, { x: 4, y: MID }, { x: 64, y: MID }, 5, 16, { stampEvents: true });
    const ft = await page.evaluate(() => (window as unknown as { __ft: number[] }).__ft);
    console.log(`[flick] event timeStamps relative to start (ms): ${ft.map((t) => (t - ft[0]).toFixed(0)).join(', ')}`);
    await expectOpen(page, 'flick');
  });

  test('/app: thresholds. 12 px fast never opens (the browser may treat it as a tap); 20 px faster than 0.5 px/ms opens; slow 40 px opens; a slow vertical move does nothing', async ({ page }) => {
    const logEvents = () => page.evaluate(() => {
      const w = window as unknown as { __ft: string[] };
      w.__ft = [];
      document.addEventListener('touchstart', (e) => w.__ft.push(`start ${e.timeStamp.toFixed(1)} x${e.touches[0]?.clientX}`), { capture: true });
      document.addEventListener('touchmove', (e) => w.__ft.push(`move ${e.timeStamp.toFixed(1)} x${e.touches[0]?.clientX} cancelable=${e.cancelable}`), { capture: true });
      document.addEventListener('click', (e) => w.__ft.push(`CLICK on ${(e.target as Element).tagName}.${String((e.target as Element).className).split(' ')[0]}`), { capture: true });
    });
    const events = async () => (await page.evaluate(() => (window as unknown as { __ft: string[] }).__ft)).join(' | ');
    // each case starts on a fresh page
    // 12 px in 3 moves 4 ms apart (1 px/ms): under the 15 px floor the gesture never fires. (Chromium
    // delivers no touchmove inside its 15 px touch slop, so here the browser treats the touch as a tap
    // on whatever is under it; that tap is the browser's, logged, not asserted.)
    await gotoApp(page);
    const url0 = page.url();
    await logEvents();
    await startRec(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 16, y: MID }, 3, 4, { stampEvents: true });
    await expectClosedClean(page, '12 px fast swipe');
    const ev12 = await events();
    console.log(`[12 px] events: ${ev12}; url ${page.url() === url0 ? 'unchanged' : page.url()}; read view ${await readSheet(page).isVisible()}`);
    expect((await readRec(page)).flips, '12 px: no data-state change at all').toEqual([]);
    // 20 px in 2 moves 16 ms apart (0.625 px/ms): a flick, opens
    await gotoApp(page);
    await logEvents();
    await touchDrag(page, { x: 4, y: MID }, { x: 24, y: MID }, 2, 16, { stampEvents: true });
    console.log(`[20 px flick] events: ${await events()}`);
    await expectOpen(page, '20 px flick');
    // 40 px slowly (10 moves 60 ms apart, 0.07 px/ms): past the 30 px travel, opens
    await gotoApp(page);
    await logEvents();
    await touchDrag(page, { x: 4, y: MID }, { x: 44, y: MID }, 10, 60, { stampEvents: true });
    console.log(`[slow 40 px] events: ${await events()}`);
    await expectOpen(page, 'slow 40 px');
    // a slow vertical move starting in the zone
    await gotoApp(page);
    await startRec(page);
    await touchDrag(page, { x: 6, y: 300 }, { x: 14, y: 560 }, 12, 40, { stampEvents: true });
    await expectClosedClean(page, 'slow vertical move');
    expect((await readRec(page)).flips, 'vertical: no data-state change at all').toEqual([]);
  });

  test('/app: a slow 25 px drag (under the 30 px travel) then release stays closed, nothing left behind, next tap under the path works at once', async ({ page }) => {
    await gotoApp(page);
    await startRec(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 29, y: MID }, 10, 60, { holdMs: 300, stampEvents: true });
    await expectClosedClean(page, 'slow 25 px');
    const r = await readRec(page);
    expect(r.flips, 'slow 25 px: no data-state change').toEqual([]);
    expect(r.fr.filter((f) => Math.abs(f.x - r.fr[0].x) > 0.1).length, 'slow 25 px: the panel never moved').toBe(0);
    const hits = await page.evaluate(({ y }) => [4, 14, 24, 34, 44].map((x) => {
      const el = document.elementFromPoint(x, y);
      return el ? `${el.tagName}.${String(el.className).split(' ')[0]}${el.closest('.lg-side,.lg-side-overlay') ? ' DRAWER' : ''}` : 'null';
    }), { y: MID });
    console.log(`[slow] elementFromPoint along the path: ${hits.join(' | ')}`);
    for (const h of hits) expect(h, 'nothing of the drawer sits on the path').not.toContain('DRAWER');
    // the next tap on the task card the finger's path crossed (the card at y=MID) opens the read view at once
    const tb = await page.evaluate((y) => {
      const card = document.elementFromPoint(200, y)?.closest('[data-task-card]');
      const h = card?.querySelector('h3');
      const r = h?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height, title: h!.textContent } : null;
    }, MID);
    console.log(`[slow] card on the path: ${JSON.stringify(tb)}`);
    expect(tb, 'a task card sits on the path').not.toBeNull();
    await page.touchscreen.tap(tb!.x + Math.min(40, tb!.w / 2), tb!.y + tb!.h / 2);
    await expect(readSheet(page), 'the next tap works at once').toBeVisible({ timeout: 3000 });
  });

  test('/app: touchcancel or a second finger BEFORE recognition leaves it closed; AFTER recognition the open plays on, once', async ({ page }) => {
    await gotoApp(page);
    // before: 4 -> 24 px slowly, then cancel / second finger
    await touchPath(page, [{ x: 4, y: MID }, { x: 24, y: MID }], 10, 40, { end: 'cancel' });
    await expectClosedClean(page, 'touchcancel before recognition');
    await touchPath(page, [{ x: 4, y: MID }, { x: 24, y: MID }], 10, 40, { end: 'second-finger' });
    await expectClosedClean(page, 'second finger before recognition');
    // after: 4 -> 150 px, then cancel / second finger
    for (const end of ['cancel', 'second-finger'] as const) {
      await startRec(page);
      await touchPath(page, [{ x: 4, y: MID }, { x: 150, y: MID }], 10, 16, { end });
      await page.waitForTimeout(700);
      const r = await readRec(page);
      console.log(`[${end} after recognition] flips ${r.flips.map((f) => f.state).join(',')}`);
      expect(r.flips.map((f) => f.state), `${end} after recognition: opened once, nothing else`).toEqual(['open']);
      await expectOpen(page, `${end} after recognition`);
      await closeByOverlay(page);
      await expectClosedClean(page, `after ${end} after recognition`);
    }
  });
});

// ---------- (3) nothing else changed near the edge (these pass before AND after) ----------
test.describe('(3) nothing else near the edge changed', () => {
  test('/app: vertical scrolls starting inside the edge zone behave as before (x=6 and x=16)', async ({ page }) => {
    await gotoApp(page);
    const sel = '[data-task-card]';
    const total = async () => Object.values(await scrollState(page, sel)).reduce((a, b) => a + b, 0);
    const reset = async () => {
      await page.evaluate((sel) => {
        let el = document.querySelector(sel)?.parentElement ?? null;
        while (el) { el.scrollTop = 0; el = el.parentElement; }
        window.scrollTo(0, 0);
      }, sel);
      await page.waitForTimeout(400);
    };
    const scrollFrom = async (x: number) => {
      await reset();
      const t0 = await total();
      await touchDrag(page, { x, y: 650 }, { x, y: 400 }, 12, 16, { holdMs: 250 });
      await page.waitForTimeout(600);
      return (await total()) - t0;
    };
    const mid = await scrollFrom(195);
    const x6 = await scrollFrom(6);
    const x16 = await scrollFrom(16);
    const what6 = await page.evaluate(() => { const e = document.elementFromPoint(6, 650); return `${e?.tagName}.${String(e?.className).split(' ')[0]}`; });
    const what16 = await page.evaluate(() => { const e = document.elementFromPoint(16, 650); return `${e?.tagName}.${String(e?.className).split(' ')[0]}`; });
    console.log(`[scroll] middle start scrolled ${mid}px; x=6 start (${what6}) scrolled ${x6}px; x=16 start (${what16}) scrolled ${x16}px`);
    expect(mid, 'the list really scrolls').toBeGreaterThan(100);
    // Untouched 0f26a1e measured x=6 -> 0 px: at x=6 the finger is outside the list's scroll box, so the
    // list never moved from there. It must still move by the same amount it did before (within 10 px).
    expect(Math.abs(x6 - 0), `x=6 scroll ${x6} vs the untouched 0 px`).toBeLessThanOrEqual(10);
    expect(Math.abs(x16 - mid), `x=16 scroll ${x16} vs middle scroll ${mid}`).toBeLessThanOrEqual(10);
    await expectClosedClean(page, 'after vertical scrolls');
  });

  test('/app: a tap at the left edge of a task card opens the read view; a tap on its checkbox completes it', async ({ page, request }) => {
    await gotoApp(page);
    const c = page.locator('[data-task-card]:visible').filter({ hasText: TASKS[1] }).first();
    await c.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const b = (await c.boundingBox())!;
    console.log(`[card edge tap] card box ${JSON.stringify(b)}`);
    await page.touchscreen.tap(b.x + 4, b.y + b.height / 2);
    await expect(readSheet(page), 'card tap at its left edge opens the read view').toBeVisible({ timeout: 5000 });
    await expectClosedClean(page, 'after card tap');
    await page.goBack().catch(() => {});
    await gotoApp(page);
    const c2 = page.locator('[data-task-card]:visible').filter({ hasText: TASKS[19] }).first();
    await c2.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const box = c2.locator('button[role="checkbox"]:visible').first();
    const bb = (await box.boundingBox())!;
    await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await expect.poll(async () => {
      const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=status&id=eq.${taskIds[19]}`, {
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${s.token}` },
      });
      return (await res.json())[0]?.status;
    }, { timeout: 15000 }).toBe('completed');
    await expectClosedClean(page, 'after checkbox tap');
  });

  test('/home: the row swipe still moves the row when it starts at the row\'s left end; the drawer stays shut', async ({ page }) => {
    await gotoHome(page);
    const row = page.locator('.lg-utask').first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const b = (await row.boundingBox())!;
    const y = b.y + b.height / 2;
    // 50 px right: past the 12 px intent, short of the 72 px action, so nothing is written
    const cdp = await page.context().newCDPSession(page);
    let moved = 0;
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 3, y }] });
      for (let i = 1; i <= 10; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b.x + 3 + 5 * i, y }] });
        await page.waitForTimeout(20);
      }
      moved = await row.evaluate((el) => { const t = getComputedStyle(el).transform; return t && t !== 'none' ? new DOMMatrixReadOnly(t).m41 : 0; });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await cdp.detach(); }
    console.log(`[home row] row start x=${b.x.toFixed(0)}, row moved ${moved.toFixed(1)}px during the drag`);
    expect(moved, 'the row follows the finger').toBeGreaterThan(20);
    await expectClosedClean(page, 'home row swipe');
  });

  test('/app: a tap on the dock\'s first button (Projects) still opens the drawer', async ({ page }) => {
    await gotoApp(page);
    const btn = page.locator('div.fixed.bottom-0 button').first();
    const b = (await btn.boundingBox())!;
    console.log(`[dock] first button at x=${b.x.toFixed(0)} text="${(await btn.innerText()).trim()}"`);
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expectOpen(page, 'dock first button');
  });

  test('/app: with the read view or the Edit form open an edge drag does nothing', async ({ page }) => {
    await gotoApp(page);
    const tt = page.getByText(TASKS[2], { exact: true }).locator('visible=true').first();
    await tt.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const b = (await tt.boundingBox())!;
    const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${String(e?.className).slice(0, 60)} url=${location.pathname}${location.search}`; }, [b.x + Math.min(40, b.width / 2), b.y + b.height / 2]);
    console.log(`[readview tap] ${JSON.stringify(b)} hit ${hit}`);
    await page.touchscreen.tap(b.x + Math.min(40, b.width / 2), b.y + b.height / 2);
    await expect(readSheet(page)).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(500);
    await touchDrag(page, { x: 4, y: 300 }, { x: 220, y: 300 });
    await expectClosedClean(page, 'edge drag over the read view');
    await expect(readSheet(page), 'read view still there').toBeVisible();
    const edit = readSheet(page).getByRole('button', { name: 'Edit', exact: true });
    const eb = (await edit.boundingBox())!;
    await page.touchscreen.tap(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await expect(editSheet(page)).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await touchDrag(page, { x: 4, y: 300 }, { x: 220, y: 300 });
    await expectClosedClean(page, 'edge drag over the Edit form');
  });

  test('/app: with a text field focused (search box) an edge drag does nothing', async ({ page }) => {
    await gotoApp(page);
    const btn = page.getByRole('button', { name: 'Search tasks' }).first();
    const sb = (await btn.boundingBox())!;
    await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(600);
    let focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? '');
    if (focused !== 'INPUT' && focused !== 'TEXTAREA') {
      await page.locator('input:visible').first().focus();
      focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? '');
    }
    console.log(`[focused field] activeElement ${focused}`);
    expect(['INPUT', 'TEXTAREA']).toContain(focused);
    await touchDrag(page, { x: 4, y: MID }, { x: 220, y: MID });
    await expectClosedClean(page, 'edge drag with a text field focused');
  });

  test('at 800 px wide, and with a mouse at 390, an edge drag does not open the drawer', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 844 });
    await gotoHome(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 260, y: MID });
    await expectClosedClean(page, '/home at 800 px');
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page);
    await page.mouse.move(4, MID);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) { await page.mouse.move(4 + (216 * i) / 14, MID); await page.waitForTimeout(16); }
    await page.mouse.up();
    await expectClosedClean(page, 'mouse at 390');
  });
});

// ---------- (4) after a swipe-open everything closes as before, and a leftward swipe on the panel closes it ----------
test.describe('(4) after a swipe-open', () => {
  const swipeOpen = async (page: Page) => {
    await touchDrag(page, { x: 4, y: MID }, { x: 220, y: MID });
    await expectOpen(page, 'swipe open');
  };
  test('/app: overlay tap, Escape, Projects-button spot and swipe-to-close all close it', async ({ page }) => {
    await gotoApp(page);
    await swipeOpen(page);
    await closeByOverlay(page);
    await expectClosedClean(page, 'overlay tap');
    await swipeOpen(page);
    await page.keyboard.press('Escape');
    await expectClosedClean(page, 'Escape');
    // The Projects button spot: whatever a tap there does after a BUTTON open, it must do the same
    // after a swipe open.
    const dockBtn = page.locator('div.fixed.bottom-0 button').first();
    const db = (await dockBtn.boundingBox())!;
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await expectOpen(page, 'button open');
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await page.waitForTimeout(600);
    const afterButtonOpen = await panelState(page);
    if (afterButtonOpen === 'open') await closeByOverlay(page);
    await swipeOpen(page);
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await page.waitForTimeout(600);
    const afterSwipeOpen = await panelState(page);
    console.log(`[dock spot] tap on the Projects button spot: after a button open -> ${afterButtonOpen}; after a swipe open -> ${afterSwipeOpen}`);
    expect(afterSwipeOpen, 'same result as after a button open').toBe(afterButtonOpen);
    if (afterSwipeOpen === 'open') await closeByOverlay(page);
    await expectClosedClean(page, 'after the dock spot check');
    // Swipe-to-close (was drag-to-close): a gesture at the overlay tap's pace, the panel never follows.
    await swipeOpen(page);
    await startRec(page);
    await touchDrag(page, { x: 220, y: 500 }, { x: 20, y: 500 }, 14, 16);
    await page.waitForTimeout(600);
    const r = await readRec(page);
    const m = expectGesture(r, 'swipe-to-close 220 -> 20', { dir: -1, startX: 220, startY: 500, ...CLOSE_MS });
    expectRestPositions(m, 'swipe-to-close', false);
    await expectClosedClean(page, 'swipe-to-close');
  });

  // Skeptic round (6 Dec): a leftward swipe that started on the panel's UNFOCUSED search box (or the
  // padding just below it, which Chromium's touch adjustment moves onto the box) did not close; the
  // base closed from there. Only a FOCUSED field keeps the finger.
  test('/home: a leftward swipe starting on the unfocused search box closes (slow and flick); with the box focused it does not', async ({ page }) => {
    await gotoHome(page);
    await swipeOpen(page);
    const input = page.locator(`${PANEL} input:visible`).first();
    const ib = (await input.boundingBox())!;
    expect(ib, 'the panel has a search box').not.toBeNull();
    const ys = [ib.y + 1, ib.y + ib.height / 2, ib.y + ib.height - 1, ib.y + ib.height + 9];
    let first = true;
    for (const y of ys) {
      for (const [label, steps, stepMs] of [['slow', 14, 16], ['flick', 4, 8]] as const) {
        if (!first) await swipeOpen(page);
        first = false;
        const ae = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? '');
        await touchDrag(page, { x: 220, y }, { x: 20, y }, steps, stepMs);
        console.log(`[search box close] start y=${y.toFixed(0)} ${label}; focused before ${ae}`);
        await expectClosedClean(page, `leftward ${label} swipe from the unfocused search box, y=${y.toFixed(0)}`);
      }
    }
    // focused: a leftward drag inside the box moves the caret / selects text, never closes the panel
    await swipeOpen(page);
    await input.focus();
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? ''), 'the search box is focused').toBe('INPUT');
    await touchDrag(page, { x: 220, y: ib.y + ib.height / 2 }, { x: 20, y: ib.y + ib.height / 2 }, 14, 16);
    await page.waitForTimeout(600);
    expect(await panelState(page), 'leftward drag inside the FOCUSED search box: still open').toBe('open');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await closeByOverlay(page);
    await expectClosedClean(page, 'after the focused search box check');
  });

  test('/app: the close plays at the overlay tap\'s own pace whatever the thumb does after recognition; thresholds', async ({ page }) => {
    await gotoApp(page);
    await swipeOpen(page);
    await startRec(page);
    await page.touchscreen.tap(360, 200);
    await page.waitForTimeout(700);
    const tap = motionOf((await readRec(page)).fr);
    console.log(`[close pace] overlay tap close: ${fmt(tap)}`);
    expect(tap, 'the overlay tap close moved the panel').not.toBeNull();
    expectRestPositions(tap!, 'overlay tap close', false);
    await expectClosedClean(page, 'after the overlay tap close');
    const variants: [string, Pt[], { holdMs?: number; holdAt?: number }][] = [
      ['keeps going to x=5', [{ x: 220, y: 500 }, { x: 5, y: 500 }], {}],
      ['stops at x=175 and holds 700 ms', [{ x: 220, y: 500 }, { x: 175, y: 500 }], { holdMs: 700, holdAt: 1 }],
      ['goes left 60 px then back right to x=260', [{ x: 220, y: 500 }, { x: 160, y: 500 }, { x: 260, y: 500 }], {}],
    ];
    for (const [label, pts, opts] of variants) {
      await swipeOpen(page);
      await startRec(page);
      await touchPath(page, pts, 10, 16, opts);
      await page.waitForTimeout(600);
      const r = await readRec(page);
      const m = expectGesture(r, `close pace: ${label}`, { dir: -1, startX: 220, startY: 500, ...CLOSE_MS });
      expectRestPositions(m, `close pace: ${label}`, false);
      const gap = curveGap(m, tap!);
      console.log(`[close pace] ${label}: duration ${m.dur.toFixed(0)} ms vs overlay tap ${tap!.dur.toFixed(0)} ms; worst gap ${gap.toFixed(1)} px; flips ${r.flips.map((f) => f.state).join(',')}`);
      expect(Math.abs(m.dur - tap!.dur), `${label}: same duration as the overlay tap close (within 60 ms)`).toBeLessThanOrEqual(60);
      expect(gap, `${label}: same curve as the overlay tap close (within a quarter of the travel)`).toBeLessThanOrEqual(85);
      expect(r.flips.map((f) => f.state), `${label}: closed once, never reopened`).toEqual(['closed']);
      await expectClosedClean(page, `after close pace: ${label}`);
    }
    // thresholds on the open panel, each from a fresh page
    await gotoApp(page);
    await swipeOpen(page);
    const url0 = page.url();
    const rowBox = await page.locator(PANEL).getByText(PROJECT, { exact: true }).first().boundingBox();
    expect(rowBox, 'a project row in the panel').not.toBeNull();
    const ry = rowBox!.y + rowBox!.height / 2;
    const rx = Math.min(rowBox!.x + rowBox!.width - 10, 220);
    // 12 px fast leftward on an empty spot of the panel: no close (on a row: see the short-moves case below)
    const blank = await page.locator(PANEL).first().evaluate((panel) => {
      for (let y = 820; y > 300; y -= 10) {
        const el = document.elementFromPoint(200, y);
        if (el && panel.contains(el) && !el.closest('button, a, [role="button"], [role="link"], [data-project-id], [draggable]')) return { y, what: `${el.tagName}.${String(el.className).split(' ')[0]}` };
      }
      return null;
    });
    console.log(`[close 12 px] empty spot in the panel: ${JSON.stringify(blank)}`);
    expect(blank, 'an empty spot in the panel').not.toBeNull();
    await startRec(page);
    await touchDrag(page, { x: 200, y: blank!.y }, { x: 188, y: blank!.y }, 3, 4, { stampEvents: true });
    await page.waitForTimeout(800);
    console.log(`[close 12 px] url ${page.url() === url0 ? 'unchanged' : page.url()}; state ${await panelState(page)}`);
    expect((await readRec(page)).flips, '12 px fast leftward: no data-state change').toEqual([]);
    expect(await panelState(page), '12 px fast leftward: still open').toBe('open');
    // a slow vertical move in the panel: no close (whether the short list scrolls is logged)
    const sc = () => page.locator(PANEL).first().evaluate((el) => Array.from(el.querySelectorAll('*')).filter((n) => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)).map((n) => `${n.scrollTop}/${n.scrollHeight - n.clientHeight}`).join(','));
    const sc0 = await sc();
    await startRec(page);
    await touchDrag(page, { x: 220, y: 600 }, { x: 214, y: 340 }, 12, 40, { stampEvents: true });
    await page.waitForTimeout(600);
    console.log(`[close vertical] panel scroll boxes scrollTop/max before ${sc0 || 'none'} after ${(await sc()) || 'none'}`);
    expect((await readRec(page)).flips, 'slow vertical move in the panel: no data-state change').toEqual([]);
    expect(await panelState(page), 'slow vertical move in the panel: still open').toBe('open');
    // 20 px leftward in 2 moves 16 ms apart (0.625 px/ms): a flick, closes
    await gotoApp(page);
    await swipeOpen(page);
    await touchDrag(page, { x: rx, y: ry }, { x: rx - 20, y: ry }, 2, 16, { stampEvents: true });
    await expectClosedClean(page, '20 px leftward flick (2 moves 16 ms apart, 0.625 px/ms)');
    expect(page.url(), '20 px leftward flick on a row: did not tap the row').toBe(url0);
    // 40 px leftward slowly on a row (10 moves 60 ms apart): past the 30 px travel, closes
    await swipeOpen(page);
    await touchDrag(page, { x: rx, y: ry }, { x: rx - 40, y: ry }, 10, 60, { stampEvents: true });
    await expectClosedClean(page, 'slow 40 px leftward on a row');
    expect(page.url(), 'slow 40 px leftward on a row: did not tap the row').toBe(url0);
  });

  test('800 px wide, touch, /home: the overlay drawer (opened by the Projects button) keeps the old grab-and-throw, unchanged', async ({ page }) => {
    // Was (round 1): "closes on a leftward swipe as a gesture too". Fix round 2 keeps 768 px and wider
    // exactly as on the base (8c1f866): a slow drag on the panel header follows the finger (inline
    // transform + data-dragging) and lets go into the close; a flick left on the project list closes;
    // a slow drag on the list is taken by the browser (pointercancel) and the panel stays open. The
    // new touch listener cancels nothing here. The same case passes on the base copy (control).
    await page.setViewportSize({ width: 800, height: 844 });
    await gotoHome(page);
    const btn = page.locator('div.fixed.bottom-0 button').first();
    const b = (await btn.boundingBox())!;
    console.log(`[800 px] first dock button "${(await btn.innerText()).trim()}" at ${JSON.stringify(b)}`);
    const openByButton = async () => {
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await expectOpen(page, '800 px button open');
    };
    await page.evaluate(() => {
      const w = window as unknown as { __mvPrev: boolean[] };
      w.__mvPrev = [];
      document.addEventListener('touchmove', (e) => setTimeout(() => w.__mvPrev.push(e.defaultPrevented), 0), { capture: true, passive: true });
    });
    const prevented = () => page.evaluate(() => { const w = window as unknown as { __mvPrev: boolean[] }; const n = w.__mvPrev.filter(Boolean).length; w.__mvPrev = []; return n; });
    // (a) slow drag on the header: follows the finger, closes on release
    await openByButton();
    await prevented();
    await startRec(page);
    await touchDrag(page, { x: 200, y: 60 }, { x: 20, y: 60 }, 14, 40);
    await page.waitForTimeout(600);
    const ra = await readRec(page);
    const followed = ra.fr.filter((f) => f.inline !== '' && f.dragging).length;
    console.log(`[800 px header drag] frames with inline transform + data-dragging ${followed}; flips ${ra.flips.map((f) => f.state).join(',')}; touchmoves prevented by the page ${await prevented()}`);
    expect(followed, '800 px header drag: the panel follows the finger, as on the base').toBeGreaterThan(5);
    expect(ra.flips.map((f) => f.state), '800 px header drag: closes on release, as on the base').toEqual(['closed']);
    await expectClosedClean(page, '800 px header drag');
    // (b) flick left on the list: closes, as on the base
    await openByButton();
    await touchDrag(page, { x: 220, y: 500 }, { x: 120, y: 500 }, 4, 8);
    await page.waitForTimeout(600);
    console.log(`[800 px list flick] state ${await panelState(page)}; touchmoves prevented by the page ${await prevented()}`);
    await expectClosedClean(page, '800 px list flick');
    // (c) slow drag on the list: the browser takes the touch, the panel stays open, as on the base
    await openByButton();
    await touchDrag(page, { x: 220, y: 500 }, { x: 20, y: 500 }, 14, 40);
    await page.waitForTimeout(600);
    const pc = await prevented();
    console.log(`[800 px list slow drag] state ${await panelState(page)}; touchmoves prevented by the page ${pc}`);
    expect(await panelState(page), '800 px slow list drag: stays open, as on the base').toBe('open');
    expect(pc, '800 px: the page cancelled no touchmove of the slow list drag').toBe(0);
  });

  test('/home: short moves on a project row in the open panel are what they were on the base: over 10 px sideways is not a tap (also inside the browser\'s 15 px slop), 8 px is a tap', async ({ page }) => {
    // Skeptic round 2, defect 3: a fast 12 px leftward move on a row opened that project (Chromium sends
    // no touchmove inside its 15 px slop, so the swipe never saw it). The base swallowed it (its pointer
    // drag claimed at 10 px). Every outcome below is the base's (builder/fix2/m-base.log).
    await gotoHome(page);
    const btn = page.locator('div.fixed.bottom-0 button').first();
    const b = (await btn.boundingBox())!;
    const variants: [string, number, number, number, boolean][] = [
      // name, dx, moves, ms between moves, navigates
      ['12 px left, 2 moves 8 ms apart (fast)', -12, 2, 8, false],
      ['14 px left, 2 moves 8 ms apart (fast)', -14, 2, 8, false],
      ['12 px left, 3 moves 16 ms apart', -12, 3, 16, false],
      ['12 px RIGHT, 2 moves 8 ms apart (fast)', 12, 2, 8, false],
      ['18 px left slowly, 9 moves 60 ms apart', -18, 9, 60, false],
      ['8 px left, 2 moves 8 ms apart (a tap)', -8, 2, 8, true],
    ];
    for (const [name, dx, steps, ms, navigates] of variants) {
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await expectOpen(page, `${name}: button open`);
      const row = page.locator(PANEL).getByText(PROJECT, { exact: true }).first();
      await expect(row).toBeVisible({ timeout: 15000 });
      const rb = (await row.boundingBox())!;
      const y = rb.y + rb.height / 2;
      const x = dx < 0 ? Math.min(rb.x + rb.width - 4, 250) : Math.max(rb.x + 4, 200);
      const url0 = page.url();
      await startRec(page);
      await touchDrag(page, { x, y }, { x: x + dx, y }, steps, ms);
      await page.waitForTimeout(800);
      const r = await readRec(page);
      const nav = page.url() !== url0;
      console.log(`[row ${name}] from ${Math.round(x)},${Math.round(y)}: navigated ${nav} (${page.url()}); flips ${r.flips.map((f) => f.state).join(',') || 'none'}`);
      expect(nav, `${name}: ${navigates ? 'a tap opens the project' : 'not a tap, the project does not open'}`).toBe(navigates);
      if (!navigates) {
        expect(r.flips, `${name}: under the 30 px travel and not a flick: the panel stays open`).toEqual([]);
        await closeByOverlay(page);
      } else {
        await gotoHome(page);
      }
    }
  });

  test('/home: a scroll in the open panel whose first moves drift a little sideways is never cancelled; a clearly leftward move is', async ({ page }) => {
    // Skeptic round 2, defect 2: the close swipe cancelled the FIRST touchmove of a near-vertical scroll
    // that drifted 1 to 3 px left (WebKit delivers moves that small; Chromium's CDP touch does not, so
    // this case dispatches the touch events itself). The base had no touch listener on the panel.
    // Rule now: the close swipe holds the pan off only past 4 px leftward, strictly more sideways than
    // vertical.
    await gotoHome(page);
    const btn = page.locator('div.fixed.bottom-0 button').first();
    const b = (await btn.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expectOpen(page, 'button open');
    const row = page.locator(PANEL).getByText(PROJECT, { exact: true }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const rb = (await row.boundingBox())!;
    const start = { x: Math.round(rb.x + rb.width / 2), y: Math.round(rb.y + rb.height / 2) };
    const synth = (pts: Pt[]) => page.evaluate(async (pts) => {
      const target = document.elementFromPoint(pts[0].x, pts[0].y)!;
      const mk = (p: { x: number; y: number }) => new Touch({ identifier: 41, target, clientX: p.x, clientY: p.y, pageX: p.x, pageY: p.y, screenX: p.x, screenY: p.y });
      const fire = (type: string, touches: Touch[], changed: Touch[]) => {
        const e = new TouchEvent(type, { bubbles: true, cancelable: true, composed: true, touches, targetTouches: touches, changedTouches: changed });
        target.dispatchEvent(e);
        return e.defaultPrevented;
      };
      const out: boolean[] = [];
      fire('touchstart', [mk(pts[0])], [mk(pts[0])]);
      for (let i = 1; i < pts.length; i++) { out.push(fire('touchmove', [mk(pts[i])], [mk(pts[i])])); await new Promise((r) => setTimeout(r, 16)); }
      fire('touchend', [], [mk(pts[pts.length - 1])]);
      return { moves: out, target: `${target.tagName} "${(target.textContent || '').trim().slice(0, 24)}"` };
    }, pts);
    const scrollPath = (d: Pt) => {
      const first = { x: start.x + d.x, y: start.y + d.y };
      const pts: Pt[] = [start, first];
      for (let i = 1; i <= 8; i++) pts.push({ x: first.x, y: first.y - i * 6 }); // then straight up, 48 px
      return pts;
    };
    for (let rep = 1; rep <= 3; rep++) {
      for (const [name, d] of [['dx-2 dy-1', { x: -2, y: -1 }], ['dx-1 dy-1', { x: -1, y: -1 }], ['dx-3 dy-2', { x: -3, y: -2 }], ['dx-4 dy-1', { x: -4, y: -1 }], ['dx0 dy-2', { x: 0, y: -2 }], ['dx+2 dy-1', { x: 2, y: -1 }]] as const) {
        const q = await synth(scrollPath(d));
        console.log(`[panel scroll ${name} rep${rep}] on ${q.target}: moves cancelled ${q.moves.filter(Boolean).length}/${q.moves.length} (${q.moves.map((m) => (m ? 'X' : '.')).join('')})`);
        expect(q.moves.filter(Boolean).length, `${name}: no move of a near-vertical scroll is cancelled`).toBe(0);
        expect(await panelState(page), `${name}: still open`).toBe('open');
      }
    }
    // Positive control: a clearly leftward move is cancelled from the first move past 4 px, and a 40 px
    // leftward path closes the panel.
    const left: Pt[] = [start];
    for (let i = 1; i <= 8; i++) left.push({ x: start.x - i * 5, y: start.y });
    const c = await synth(left);
    console.log(`[panel leftward control] moves cancelled ${c.moves.filter(Boolean).length}/${c.moves.length} (${c.moves.map((m) => (m ? 'X' : '.')).join('')})`);
    expect(c.moves[0], 'first move 5 px left: cancelled (the close swipe holds the pan off)').toBe(true);
    await expectClosedClean(page, 'synthetic 40 px leftward swipe');
  });

  test('/home: after a swipe-open a project row tap navigates', async ({ page }) => {
    await gotoHome(page);
    await swipeOpen(page);
    const row = page.locator(PANEL).getByText(PROJECT, { exact: true }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const b = (await row.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page).toHaveURL(new RegExp(`/app.*${projectId}`), { timeout: 10000 });
  });
});

// ---------- what the first swipe on /home shows while the finger is still down (the project list loads at open) ----------
test('/home, fresh load: screenshot while the finger is still down after recognition', async ({ page }) => {
  await gotoHome(page);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: MID }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 4 + 16 * i, y: MID }] });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(500);
    const info = await page.locator(PANEL).first().evaluate((el) => ({
      state: el.getAttribute('data-state'), left: Math.round(el.getBoundingClientRect().left),
      inline: (el as HTMLElement).style.transform, dragging: el.hasAttribute('data-dragging'),
      text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 160),
    }));
    console.log(`[home finger down] ${JSON.stringify(info)}`);
    // Was: the panel's right edge sat under the finger mid-drag (data-dragging). Now: the swipe was
    // recognised at 30 px and the open played on its own, finger still down at x=164.
    expect(info.state, 'opened while the finger is still down').toBe('open');
    expect(info.inline, 'no inline transform while the finger is down').toBe('');
    expect(info.dragging, 'no data-dragging while the finger is down').toBe(false);
    expect(info.left, 'fully open while the finger is still down').toBeGreaterThanOrEqual(0);
    await page.screenshot({ path: `${process.env.EVIDENCE_DIR ?? 'test-results'}/home-first-swipe-finger-down.png` });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await cdp.detach(); }
  await expectOpen(page, 'first swipe on /home');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${process.env.EVIDENCE_DIR ?? 'test-results'}/home-first-swipe-open.png` });
});

