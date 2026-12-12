// PROJECTS PANEL PACE PICKER (2026-12-12, Focus OS task 4b86efc4). Igor: on the phone the Projects
// panel is "way too fast", not like an iPhone app. Step 1 is a pace picker inside the ?tweaks motion
// panel (src/components/dev/MotionTweaks.tsx) so he can try three paces on his iPhone:
//   Now    380 ms in / 260 ms out, cubic-bezier(0.32, 0.72, 0, 1)   (the pace shipped before 12 Dec)
//   Calm   500 ms in / 340 ms out, cubic-bezier(0.33, 1, 0.68, 1)
//   Calmer 600 ms in / 400 ms out, a critically damped spring as linear(...)
// Step 2 (12 Dec 2026, Igor: "calmer is good"): Calmer is the DEFAULT below 768 px (index.css, same
// breakpoint as useIsMobile). At 768 px and wider (touch or mouse) the default stays Now. Without
// ?tweaks a stored pick is never applied. With ?tweaks and nothing stored, the panel highlights the
// default for the current width, and RESET returns to it.
//
// Real demo account (sign-in only, nothing is created or changed in the backend). Phone size 390x844,
// mobile-touch project. The open is fired by a real touch tap on the dock's Projects button.
//
// Run: PW_PORT=8097 npx playwright test --project=mobile-touch tests/drawer-pace-tweaks.spec.ts
// (add PACE_SHOTS_DIR=/abs/folder to save one screenshot per preset)
import { test, expect, type Page, type Browser } from '@playwright/test';
import { signIn } from './helpers/readViewEnv';

const PANEL = 'div.lg-side[data-state][role="dialog"]';
const DOCK_BTN = 'div.fixed.bottom-0 button';
const PACE_KEY = 'focusos_tweaks_drawer_pace';
// Screenshots go to PACE_SHOTS_DIR when it is set (no screenshots otherwise).
const SHOTS = process.env.PACE_SHOTS_DIR ?? '';

const SPRING =
  'linear(0, 0.0354 4.2%, 0.1173 8.3%, 0.22 12.5%, 0.3277 16.7%, 0.4313 20.8%, 0.526 25%, 0.6096 29.2%, 0.6817 33.3%, 0.7428 37.5%, 0.7938 41.7%, 0.836 45.8%, 0.8705 50%, 0.8985 54.2%, 0.9211 58.3%, 0.9392 62.5%, 0.9537 66.7%, 0.9652 70.8%, 0.9743 75%, 0.9815 79.2%, 0.9872 83.3%, 0.9916 87.5%, 0.9951 91.7%, 0.9979 95.8%, 1)';

type PaceId = 'now' | 'calm' | 'calmer';
const PACES: { id: PaceId; inMs: number; outMs: number; ease: string; t80: number }[] = [
  { id: 'now', inMs: 380, outMs: 260, ease: 'cubic-bezier(0.32, 0.72, 0, 1)', t80: 100 },
  { id: 'calm', inMs: 500, outMs: 340, ease: 'cubic-bezier(0.33, 1, 0.68, 1)', t80: 210 },
  { id: 'calmer', inMs: 600, outMs: 400, ease: SPRING, t80: 255 },
];
const T80_TOL = 60;

let authStorage: { name: string; value: string }[] = [];

test.beforeAll(async ({ browser }: { browser: Browser }) => {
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

// ---------- helpers ----------
const gotoApp = async (page: Page, url: string) => {
  await page.goto(url);
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await expect(page.locator(DOCK_BTN).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1500);
};

const tapCentre = async (page: Page, selector: string) => {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  const b = (await loc.boundingBox())!;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
};

const setTweaksOpen = async (page: Page, want: boolean) => {
  const isOpen = (await page.locator('[data-testid="motion-tweaks-panel"]').count()) > 0;
  if (isOpen !== want) await tapCentre(page, '[data-testid="motion-tweaks-toggle"]');
  await expect(page.locator('[data-testid="motion-tweaks-panel"]')).toHaveCount(want ? 1 : 0);
};

const pickPace = async (page: Page, id: PaceId) => {
  await setTweaksOpen(page, true);
  await tapCentre(page, `[data-testid="pace-${id}"]`);
  await expect(page.locator(`[data-testid="pace-${id}"]`)).toHaveAttribute('aria-pressed', 'true');
};

/** What the browser itself writes for a timing function, so linear(...) is compared like for like. */
const computedEase = (page: Page, ease: string) =>
  page.evaluate((e) => {
    const d = document.createElement('div');
    d.style.transitionTimingFunction = e;
    document.body.appendChild(d);
    const v = getComputedStyle(d).transitionTimingFunction;
    d.remove();
    return v;
  }, ease);

const panelTransition = (page: Page) =>
  page.locator(PANEL).first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { dur: cs.transitionDuration, ease: cs.transitionTimingFunction, prop: cs.transitionProperty };
  });

const htmlVars = (page: Page) =>
  page.evaluate(() => {
    const s = document.documentElement.style;
    return {
      inMs: s.getPropertyValue('--dur-drawer-in'),
      outMs: s.getPropertyValue('--dur-drawer-out'),
      ease: s.getPropertyValue('--ease-drawer'),
    };
  });

// Per-frame recorder: the panel element is looked up ONCE; every animation frame reads its computed
// transform (translateX) and bounding box left, stamped with the frame time. The running transition's
// own start time and duration are read too, so a frame time maps onto the transition's clock.
const startRec = (page: Page) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    type F = { t: number; x: number; left: number; ct: number | null };
    const w = window as unknown as { __pace: { fr: F[]; start: number | null; dur: number | null; tstart: number | null; done: boolean } };
    const rec = { fr: [] as F[], start: null as number | null, dur: null as number | null, tstart: null as number | null, done: false };
    w.__pace = rec;
    el.addEventListener('transitionstart', (e) => { if (rec.tstart === null) rec.tstart = e.timeStamp; }, { once: true });
    const t0 = performance.now();
    const frame = (ts: number) => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      const anim = el.getAnimations().find((a) => (a as CSSTransition).transitionProperty === 'transform');
      if (anim && rec.start === null && anim.startTime !== null) {
        rec.start = Number(anim.startTime);
        rec.dur = Number(anim.effect?.getComputedTiming().duration ?? NaN);
      }
      rec.fr.push({ t: ts, x: m.m41, left: el.getBoundingClientRect().left, ct: anim ? Number(anim.currentTime) : null });
      if (performance.now() - t0 < 1400) requestAnimationFrame(frame);
      else rec.done = true;
    };
    requestAnimationFrame(frame);
  }, PANEL);

type Motion = { x0: number; x1: number; t80: number; t80ct: number | null; dur: number | null; frames: number };
const readRec = async (page: Page, opening: boolean): Promise<Motion> => {
  await page.waitForFunction(() => (window as unknown as { __pace: { done: boolean } }).__pace.done, null, { timeout: 10000 });
  const r = await page.evaluate(() => (window as unknown as { __pace: { fr: { t: number; x: number; left: number; ct: number | null }[]; start: number | null; dur: number | null; tstart: number | null } }).__pace);
  const fr = r.fr;
  const x0 = fr[0].x;
  const x1 = fr[fr.length - 1].x;
  const target = x0 + 0.8 * (x1 - x0);
  const passed = (x: number) => (opening ? x >= target : x <= target);
  const i = fr.findIndex((f) => passed(f.x));
  expect(i, '80% of the travel was reached').toBeGreaterThan(0);
  const a = fr[i - 1];
  const b = fr[i];
  const k = (target - a.x) / (b.x - a.x);
  const tCross = a.t + k * (b.t - a.t);
  // Clock start: the transition's own start time; fall back to transitionstart, then the last still frame.
  const origin = r.start ?? r.tstart ?? fr[Math.max(0, fr.findIndex((f) => f.x !== x0) - 1)].t;
  let t80ct: number | null = null;
  if (a.ct !== null && b.ct !== null) t80ct = a.ct + k * (b.ct - a.ct);
  return { x0, x1, t80: tCross - origin, t80ct, dur: r.dur, frames: fr.length };
};

const median = (v: number[]) => [...v].sort((p, q) => p - q)[Math.floor(v.length / 2)];

const openByDock = async (page: Page) => {
  await startRec(page);
  await tapCentre(page, DOCK_BTN);
  const m = await readRec(page, true);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'open');
  return m;
};

const closeByOverlay = async (page: Page) => {
  await startRec(page);
  await page.touchscreen.tap(360, 200);
  const m = await readRec(page, false);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'closed');
  return m;
};

// ---------- (a) without ?tweaks the phone default is Calmer ----------
test('(a) without ?tweaks at 390 wide: open 600 ms and close 400 ms on the Calmer spring, 80% of the open at about 255 ms; no tweaks panel', async ({ page }) => {
  test.setTimeout(90_000);
  await gotoApp(page, '/app');
  await expect(page.locator('[data-testid="motion-tweaks"]')).toHaveCount(0);
  const want = await computedEase(page, SPRING);
  const closed = await panelTransition(page);
  console.log(`[a] closed: ${JSON.stringify(closed)}`);
  expect(closed.dur).toBe('0.4s');
  expect(closed.ease).toBe(want);
  const t80: number[] = [];
  for (let rep = 0; rep < 3; rep++) {
    const mo = await openByDock(page);
    const open = await panelTransition(page);
    console.log(`[a] open: ${JSON.stringify(open)}; 80% at ${mo.t80.toFixed(0)} ms (anim clock ${mo.t80ct?.toFixed(0)}), ran ${mo.dur} ms`);
    expect(open.dur).toBe('0.6s');
    expect(open.ease).toBe(want);
    expect(mo.dur).toBe(600);
    expect(mo.x0, 'started closed').toBeLessThanOrEqual(-300);
    expect(Math.abs(mo.x1), 'ended open').toBeLessThanOrEqual(0.5);
    t80.push(mo.t80);
    await page.waitForTimeout(200);
    const mc = await closeByOverlay(page);
    expect(mc.dur).toBe(400);
    await page.waitForTimeout(300);
  }
  console.log(`[a] 80% of open travel at ${t80.map((v) => v.toFixed(0)).join(', ')} ms (median ${median(t80).toFixed(0)})`);
  expect(Math.abs(median(t80) - 255), '80% at about 255 ms').toBeLessThanOrEqual(T80_TOL);
  expect(await htmlVars(page)).toEqual({ inMs: '', outMs: '', ease: '' });
});

// ---------- (a2) the breakpoint: 767 is a phone; 768, 1024 (touch) and 1512 (mouse) keep Now ----------
// /home mounts the overlay drawer (.lg-side[data-state]) at EVERY width; /app at 768 px and wider has the
// in-flow sidebar div with no data-state, so it has no drawer transition to check.
test('(a2) default by width: 767 -> 600/400 spring; 768 and 1024 touch, 1512 mouse -> 380/260 cubic-bezier(0.32, 0.72, 0, 1); /app at 768+ has no data-state panel', async ({ browser }) => {
  test.setTimeout(180_000);
  const sizes = [
    { w: 767, h: 1024, touch: true, inS: '0.6s', outS: '0.4s', ease: SPRING, inMs: 600, outMs: 400 },
    { w: 768, h: 1024, touch: true, inS: '0.38s', outS: '0.26s', ease: 'cubic-bezier(0.32, 0.72, 0, 1)', inMs: 380, outMs: 260 },
    { w: 1024, h: 1366, touch: true, inS: '0.38s', outS: '0.26s', ease: 'cubic-bezier(0.32, 0.72, 0, 1)', inMs: 380, outMs: 260 },
    { w: 1512, h: 982, touch: false, inS: '0.38s', outS: '0.26s', ease: 'cubic-bezier(0.32, 0.72, 0, 1)', inMs: 380, outMs: 260 },
  ];
  for (const z of sizes) {
    const ctx = await browser.newContext({ viewport: { width: z.w, height: z.h }, hasTouch: z.touch, isMobile: z.touch });
    await ctx.addInitScript((entries: { name: string; value: string }[]) => {
      for (const e of entries) if (localStorage.getItem(e.name) === null) localStorage.setItem(e.name, e.value);
    }, authStorage);
    const page = await ctx.newPage();
    await page.goto('/home');
    await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const want = await computedEase(page, z.ease);
    const closed = await panelTransition(page);
    const btn = page.locator('[data-home-tour-step="projects"]').first();
    await expect(btn).toBeVisible({ timeout: 30000 });
    if (z.touch) await btn.tap(); else await btn.click();
    await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'open');
    const open = await panelTransition(page);
    const running = await page.locator(PANEL).first().evaluate((el) => {
      const a = el.getAnimations().find((x) => (x as CSSTransition).transitionProperty === 'transform');
      return a ? Number(a.effect?.getComputedTiming().duration) : null;
    });
    console.log(`[a2] ${z.w}x${z.h} ${z.touch ? 'touch' : 'mouse'} /home: closed ${JSON.stringify(closed)}; open ${JSON.stringify(open)}; running open ${running} ms`);
    expect(closed.dur, `${z.w}: close duration`).toBe(z.outS);
    expect(closed.ease, `${z.w}: close curve`).toBe(want);
    expect(open.dur, `${z.w}: open duration`).toBe(z.inS);
    expect(open.ease, `${z.w}: open curve`).toBe(want);
    expect(running, `${z.w}: running open transition`).toBe(z.inMs);
    if (z.w === 767 || z.w === 1024) {
      // ?tweaks with nothing stored highlights the live default for this width
      await page.goto('/home?tweaks');
      await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
      await setTweaksOpen(page, true);
      const id = z.inMs === 600 ? 'calmer' : 'now';
      await expect(page.locator(`[data-testid="pace-${id}"]`)).toHaveAttribute('aria-pressed', 'true');
      const ls = await page.locator('[data-testid="motion-tweaks-panel"] label').evaluateAll((x) => x.map((l) => l.textContent ?? ''));
      expect(ls.find((t) => t.startsWith('Drawer in'))).toContain(`${z.inMs}ms`);
      expect(ls.find((t) => t.startsWith('Drawer out'))).toContain(`${z.outMs}ms`);
      console.log(`[a2] ${z.w} ?tweaks: ${id} highlighted, sliders ${z.inMs}/${z.outMs}`);
    }
    if (z.w >= 768) {
      await page.goto('/app');
      await expect(page.locator('.lg-side').first()).toBeVisible({ timeout: 30000 });
      const n = await page.locator('.lg-side[data-state]').count();
      console.log(`[a2] ${z.w} /app: .lg-side[data-state] count ${n}`);
      expect(n, `${z.w} /app: in-flow sidebar, no data-state drawer`).toBe(0);
    }
    await ctx.close();
  }
});

// ---------- (a3) reduced motion still wins: 150 ms ----------
test('(a3) reduced motion at 390 wide: open and close 150 ms', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoApp(page, '/app');
  const closed = await panelTransition(page);
  await tapCentre(page, DOCK_BTN);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'open');
  const open = await panelTransition(page);
  console.log(`[a3] reduced motion: closed ${JSON.stringify(closed)}; open ${JSON.stringify(open)}`);
  expect(closed.dur).toBe('0.15s');
  expect(open.dur).toBe('0.15s');
});

// ---------- (b) each preset: computed transition + measured 80% time ----------
test('(b) with ?tweaks: each preset gives its duration, curve and 80%-of-travel time; close shorter than open', async ({ page }) => {
  test.setTimeout(180_000);
  await gotoApp(page, '/app?tweaks');
  const results: Record<string, { t80: number[]; t80ct: number[]; openDur: number; closeDur: number }> = {};
  for (const p of PACES) {
    await pickPace(page, p.id);
    expect(await htmlVars(page)).toEqual({ inMs: `${p.inMs}ms`, outMs: `${p.outMs}ms`, ease: p.ease });
    // the Drawer in/out sliders moved to match
    const sliders = await page.locator('[data-testid="motion-tweaks-panel"] label').evaluateAll((ls) =>
      ls.map((l) => l.textContent ?? ''),
    );
    expect(sliders.find((s) => s.startsWith('Drawer in'))).toContain(`${p.inMs}ms`);
    expect(sliders.find((s) => s.startsWith('Drawer out'))).toContain(`${p.outMs}ms`);
    await setTweaksOpen(page, false);
    const want = await computedEase(page, p.ease);
    const t80: number[] = [];
    const t80ct: number[] = [];
    let openDur = 0;
    let closeDur = 0;
    for (let rep = 0; rep < 3; rep++) {
      const mo = await openByDock(page);
      const open = await panelTransition(page);
      expect(open.dur, `${p.id}: open duration`).toBe(`${p.inMs / 1000}s`);
      expect(open.ease, `${p.id}: open curve`).toBe(want);
      expect(mo.x0, `${p.id}: started closed`).toBeLessThanOrEqual(-300);
      expect(Math.abs(mo.x1), `${p.id}: ended open`).toBeLessThanOrEqual(0.5);
      t80.push(mo.t80);
      if (mo.t80ct !== null) t80ct.push(mo.t80ct);
      openDur = mo.dur ?? NaN;
      await page.waitForTimeout(200);
      const mc = await closeByOverlay(page);
      const closed = await panelTransition(page);
      expect(closed.dur, `${p.id}: close duration`).toBe(`${p.outMs / 1000}s`);
      expect(closed.ease, `${p.id}: close curve`).toBe(want);
      closeDur = mc.dur ?? NaN;
      await page.waitForTimeout(300);
    }
    results[p.id] = { t80, t80ct, openDur, closeDur };
    console.log(`[b] ${p.id}: 80% of open travel at ${t80.map((v) => v.toFixed(0)).join(', ')} ms (median ${median(t80).toFixed(0)}; anim clock ${t80ct.map((v) => v.toFixed(0)).join(', ')}); running open ${openDur} ms, close ${closeDur} ms`);
    expect(openDur, `${p.id}: running open transition`).toBe(p.inMs);
    expect(closeDur, `${p.id}: running close transition`).toBe(p.outMs);
    expect(closeDur, `${p.id}: close shorter than open`).toBeLessThan(openDur);
    expect(Math.abs(median(t80) - p.t80), `${p.id}: 80% at about ${p.t80} ms`).toBeLessThanOrEqual(T80_TOL);
  }
  expect(median(results.now.t80), 'Now reaches 80% clearly before Calm').toBeLessThan(median(results.calm.t80) - 40);
  expect(median(results.calm.t80), 'Calm reaches 80% before Calmer').toBeLessThan(median(results.calmer.t80) - 15);
});

// ---------- (c) persistence and RESET ----------
test('(c) nothing stored = Calmer highlighted at 390; a pick survives a reload with ?tweaks; RESET returns to Calmer (the phone default); without ?tweaks a stored pick is not applied', async ({ page }) => {
  await gotoApp(page, '/app?tweaks');
  console.log(`[c] after load the address is ${page.url()}`);
  // nothing stored: the live phone default is highlighted and the sliders show it
  await setTweaksOpen(page, true);
  await expect(page.locator('[data-testid="pace-calmer"]')).toHaveAttribute('aria-pressed', 'true');
  const fresh = await page.locator('[data-testid="motion-tweaks-panel"] label').evaluateAll((ls) => ls.map((l) => l.textContent ?? ''));
  expect(fresh.find((t) => t.startsWith('Drawer in'))).toContain('600ms');
  expect(fresh.find((t) => t.startsWith('Drawer out'))).toContain('400ms');
  expect(await htmlVars(page)).toEqual({ inMs: '', outMs: '', ease: '' });
  await setTweaksOpen(page, false);
  await pickPace(page, 'calm');
  expect(await page.evaluate((k) => localStorage.getItem(k), PACE_KEY)).toBe('calm');

  // fresh load with ?tweaks
  await gotoApp(page, '/app?tweaks');
  expect(await htmlVars(page)).toEqual({ inMs: '500ms', outMs: '340ms', ease: 'cubic-bezier(0.33, 1, 0.68, 1)' });
  await setTweaksOpen(page, true);
  await expect(page.locator('[data-testid="pace-calm"]')).toHaveAttribute('aria-pressed', 'true');
  await setTweaksOpen(page, false);
  expect((await panelTransition(page)).dur).toBe('0.34s');

  // a browser reload of the same address (does the router keep ?tweaks?)
  const before = page.url();
  await page.reload();
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const keptTweaks = new URL(page.url()).searchParams.has('tweaks');
  console.log(`[c] reload: before ${before}, after ${page.url()}, ?tweaks kept: ${keptTweaks}`);
  expect(keptTweaks, 'the address keeps ?tweaks across a reload').toBe(true);
  expect(await htmlVars(page)).toEqual({ inMs: '500ms', outMs: '340ms', ease: 'cubic-bezier(0.33, 1, 0.68, 1)' });

  // RESET returns to the phone default (Calmer), with no inline values left
  await setTweaksOpen(page, true);
  await tapCentre(page, '[data-testid="motion-tweaks-panel"] button:has-text("RESET")');
  await expect(page.locator('[data-testid="pace-calmer"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await htmlVars(page)).toEqual({ inMs: '', outMs: '', ease: '' });
  expect(await page.evaluate((k) => localStorage.getItem(k), PACE_KEY)).toBeNull();
  const afterReset = await page.locator('[data-testid="motion-tweaks-panel"] label').evaluateAll((ls) => ls.map((l) => l.textContent ?? ''));
  expect(afterReset.find((t) => t.startsWith('Drawer in'))).toContain('600ms');
  expect(afterReset.find((t) => t.startsWith('Drawer out'))).toContain('400ms');
  await setTweaksOpen(page, false);
  const def = await panelTransition(page);
  expect(def.dur).toBe('0.4s');
  expect(def.ease).toBe(await computedEase(page, SPRING));

  // store Now (not the default), then load WITHOUT ?tweaks
  await pickPace(page, 'now');
  await gotoApp(page, '/app');
  expect(await page.evaluate((k) => localStorage.getItem(k), PACE_KEY), 'the pick is still stored').toBe('now');
  await expect(page.locator('[data-testid="motion-tweaks"]')).toHaveCount(0);
  expect(await htmlVars(page)).toEqual({ inMs: '', outMs: '', ease: '' });
  const plain = await panelTransition(page);
  expect(plain.dur).toBe('0.4s');
  expect(plain.ease).toBe(await computedEase(page, SPRING));
  const mo = await openByDock(page);
  expect(mo.dur, 'stored Now not applied without ?tweaks').toBe(600);
});

// ---------- (d) fits a 390x844 phone; MOTION button above the dock; taps land ----------
test('(d) the open tweaks panel fits 390x844, MOTION sits above the dock, every control can be tapped; screenshots per preset', async ({ page }) => {
  await gotoApp(page, '/app?tweaks');
  const vp = page.viewportSize()!;
  expect(vp).toEqual({ width: 390, height: 844 });
  await setTweaksOpen(page, true);
  const dock = (await page.locator('.lg-dock').first().boundingBox())!;
  const toggle = (await page.locator('[data-testid="motion-tweaks-toggle"]').boundingBox())!;
  const panel = (await page.locator('[data-testid="motion-tweaks-panel"]').boundingBox())!;
  const scroll = await page.locator('[data-testid="motion-tweaks-panel"]').evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
  console.log(`[d] dock top ${dock.y.toFixed(0)}; MOTION ${toggle.y.toFixed(0)}-${(toggle.y + toggle.height).toFixed(0)}; panel ${panel.y.toFixed(0)}-${(panel.y + panel.height).toFixed(0)} x ${panel.x.toFixed(0)}-${(panel.x + panel.width).toFixed(0)}; scroll ${scroll.sh}/${scroll.ch}`);
  expect(panel.y, 'panel top on screen').toBeGreaterThanOrEqual(0);
  expect(panel.x, 'panel left on screen').toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width, 'panel right on screen').toBeLessThanOrEqual(vp.width);
  expect(panel.y + panel.height, 'panel bottom above the MOTION button').toBeLessThanOrEqual(toggle.y);
  expect(toggle.y + toggle.height, 'MOTION button above the dock').toBeLessThanOrEqual(dock.y);
  // the dock's Projects button is not covered by the tweaks panel
  const projects = (await page.locator(DOCK_BTN).first().boundingBox())!;
  const hitProjects = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return !!el && !!el.closest('div.fixed.bottom-0');
  }, [projects.x + projects.width / 2, projects.y + projects.height / 2]);
  expect(hitProjects, 'dock Projects button is on top at its centre').toBe(true);

  // every control in the panel is on top where it sits (scrolled into view first)
  const controls = ['[data-testid="pace-now"]', '[data-testid="pace-calm"]', '[data-testid="pace-calmer"]', '[data-testid="motion-tweaks-panel"] button:has-text("COPY CSS")', '[data-testid="motion-tweaks-panel"] button:has-text("RESET")', '[data-testid="motion-tweaks-toggle"]'];
  for (const sel of controls) {
    const loc = page.locator(sel).first();
    await loc.scrollIntoViewIfNeeded();
    const b = (await loc.boundingBox())!;
    expect(b.y, `${sel} on screen`).toBeGreaterThanOrEqual(0);
    expect(b.y + b.height, `${sel} on screen`).toBeLessThanOrEqual(vp.height);
    const onTop = await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && (hit === el || el.contains(hit));
    });
    expect(onTop, `${sel} is on top at its centre`).toBe(true);
  }
  for (const id of ['now', 'calm', 'calmer']) {
    const h = (await page.locator(`[data-testid="pace-${id}"]`).boundingBox())!.height;
    expect(h, `${id} button at least 44 px tall`).toBeGreaterThanOrEqual(44);
  }

  // with the Projects panel OPEN, the tweaks controls still take a tap
  await setTweaksOpen(page, false);
  await tapCentre(page, DOCK_BTN);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'open');
  await page.waitForTimeout(500);
  await setTweaksOpen(page, true);
  await tapCentre(page, '[data-testid="pace-calm"]');
  await expect(page.locator('[data-testid="pace-calm"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator(PANEL).first().getAttribute('data-state'), 'drawer stayed open').toBe('open');
  expect((await htmlVars(page)).inMs).toBe('500ms');
  await setTweaksOpen(page, false);
  await page.touchscreen.tap(360, 200);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'closed');
  await page.waitForTimeout(600);

  // (f) screenshots, one per preset, tweaks panel open and scrolled to the top
  await setTweaksOpen(page, true);
  for (const id of ['now', 'calm', 'calmer'] as const) {
    await tapCentre(page, `[data-testid="pace-${id}"]`);
    await expect(page.locator(`[data-testid="pace-${id}"]`)).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-testid="motion-tweaks-panel"]').evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(200);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tweaks-pace-${id}-390x844.png` });
  }
});

// ---------- (d2) a short Safari-sized viewport: the panel scrolls inside itself ----------
test('(d2) at 390x660 (iPhone Safari with its bars) the tweaks panel scrolls inside, pace row visible at the top, RESET reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 660 });
  await gotoApp(page, '/app?tweaks');
  await setTweaksOpen(page, true);
  const panelLoc = page.locator('[data-testid="motion-tweaks-panel"]');
  const dock = (await page.locator('.lg-dock').first().boundingBox())!;
  const toggle = (await page.locator('[data-testid="motion-tweaks-toggle"]').boundingBox())!;
  const panel = (await panelLoc.boundingBox())!;
  const scroll = await panelLoc.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, top: el.scrollTop }));
  console.log(`[d2] dock top ${dock.y.toFixed(0)}; MOTION ${toggle.y.toFixed(0)}-${(toggle.y + toggle.height).toFixed(0)}; panel ${panel.y.toFixed(0)}-${(panel.y + panel.height).toFixed(0)}; scroll ${scroll.sh}/${scroll.ch}`);
  expect(panel.y, 'panel top on screen').toBeGreaterThanOrEqual(0);
  expect(scroll.sh, 'panel content is taller than the panel: it scrolls inside').toBeGreaterThan(scroll.ch);
  expect(toggle.y + toggle.height, 'MOTION button above the dock').toBeLessThanOrEqual(dock.y);
  for (const id of ['now', 'calm', 'calmer']) {
    const b = (await page.locator(`[data-testid="pace-${id}"]`).boundingBox())!;
    expect(b.y, `${id} visible without scrolling`).toBeGreaterThanOrEqual(panel.y);
    expect(b.y + b.height, `${id} visible without scrolling`).toBeLessThanOrEqual(panel.y + panel.height);
  }
  await tapCentre(page, '[data-testid="pace-now"]');
  await expect(page.locator('[data-testid="pace-now"]')).toHaveAttribute('aria-pressed', 'true');
  const reset = page.locator('[data-testid="motion-tweaks-panel"] button:has-text("RESET")');
  await reset.scrollIntoViewIfNeeded();
  expect(await panelLoc.evaluate((el) => el.scrollTop), 'the panel itself scrolled').toBeGreaterThan(0);
  const onTop = await reset.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(onTop, 'RESET on top at its centre after scrolling').toBe(true);
  await tapCentre(page, '[data-testid="motion-tweaks-panel"] button:has-text("RESET")');
  await expect(page.locator('[data-testid="pace-calmer"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await htmlVars(page)).toEqual({ inMs: '', outMs: '', ease: '' });
});

// ---------- (copy) COPY CSS carries --ease-drawer ----------
test('(copy) COPY CSS includes the drawer durations and --ease-drawer of the picked pace', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are granted in Chromium only');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await gotoApp(page, '/app?tweaks');
  await pickPace(page, 'calmer');
  await tapCentre(page, '[data-testid="motion-tweaks-panel"] button:has-text("COPY CSS")');
  await expect(page.locator('[data-testid="motion-tweaks-panel"] button:has-text("COPIED")')).toHaveCount(1);
  const text = await page.evaluate(() => navigator.clipboard.readText());
  console.log(`[copy] ${text.split('\n').filter((l) => l.includes('drawer')).join(' | ')}`);
  expect(text).toContain('--dur-drawer-in: 600ms;');
  expect(text).toContain('--dur-drawer-out: 400ms;');
  expect(text).toContain(`--ease-drawer: ${SPRING};`);
  expect(text).toContain('--ease-sheet: cubic-bezier(0.32, 0.72, 0, 1);');
});
