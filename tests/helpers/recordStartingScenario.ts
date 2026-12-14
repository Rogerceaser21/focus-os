/**
 * "Starting…" on every Record entry point (Focus OS task b9ae34f5). Shared by
 * tests/meeting-record-starting.spec.ts (mobile-touch 390x844, touch taps) and
 * tests/desktop-meeting-record-starting.spec.ts (desktop-mouse 1335x792, real
 * page.mouse clicks at coordinates). Not a *.spec.ts.
 *
 * HERMETIC: seeded session, every edge function intercepted (meetingRecorderEnv),
 * calendar-now stubbed (quickRecordEnv), and getUserMedia replaced on
 * MediaDevices.prototype by a GATE: the mic "answers" only when the test calls
 * releaseMic() (a synthetic oscillator stream) or refuseMic() (NotAllowedError).
 * So "still Starting…" and "clears when live" are deterministic, never timed.
 *
 * Cannot prove: a real microphone prompt, iOS Safari, the iPhone native recorder
 * (its session request and auth run before the mic prompt), real edge-function
 * latency.
 */
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { bootRig, readRecords, type RecorderRig } from './meetingRecorderEnv';
import { stubCalendar, type CalStubEvent } from './quickRecordEnv';
import type { Click } from './pillScenario';

export const SHOTS = '/Users/igor/wt/overnight-cfg/scratch-rec2/shots';
export const STARTING = 'Starting…';
export const DENIED = 'Microphone access denied. Check browser permissions.';

export type EntryName = 'home' | 'fab' | 'meetings' | 'card';
export const ENTRIES: EntryName[] = ['home', 'fab', 'meetings', 'card'];

const NOW_EVENT: CalStubEvent = {
  summary: 'Grade 10 planning',
  start: -10,
  end: 35,
  attendees: [{ email: 'jane.doe@ais.ae', name: 'Jane Doe' }],
};

interface Entry {
  button: string; // data-testid of the pressed control
  label: string; // data-testid of its StartingLabel / bubble
  open: (page: Page, click: Click) => Promise<void>;
  /** The normal recording UI for this surface is on screen. */
  recordingUi: (page: Page) => Promise<void>;
}

async function settled(target: Locator) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await target.boundingBox());
    if (b === last && b !== 'null') return;
    last = b;
    await target.page().waitForTimeout(150);
  }
}

const pillLive = async (page: Page) => {
  await expect(page.getByTestId('recording-pill')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');
};
const meetingsLive = async (page: Page) => {
  await expect(page.getByTestId('recording-banner')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Recording...').first()).toBeVisible();
};

export const ENTRY: Record<EntryName, Entry> = {
  home: {
    button: 'home-record-meeting',
    label: 'home-record-meeting-label',
    open: async (page) => {
      await page.goto('/home');
      await expect(page.getByTestId('home-record-meeting')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(800);
    },
    recordingUi: pillLive,
  },
  fab: {
    button: 'fab-record-meeting',
    label: 'fab-record-meeting-label',
    open: async (page, click) => {
      await page.goto('/app');
      const fab = page.locator('[data-tour-step="menu-fab"]');
      await expect(fab).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(1500); // /app paints a brief cover over the FAB on first load (desktop)
      await click(page, fab.locator('button').last());
      const meetingBtn = page.getByTestId('fab-record-meeting');
      await expect(meetingBtn).toBeVisible();
      await settled(meetingBtn);
    },
    recordingUi: async (page) => {
      await pillLive(page);
      await expect(page.getByTestId('fab-record-meeting'), 'menu closes once live').toHaveCount(0);
    },
  },
  meetings: {
    button: 'meetings-new-meeting',
    label: 'meetings-new-meeting-label',
    open: async (page) => {
      await page.goto('/meetings');
      await expect(page.getByTestId('meetings-new-meeting')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(800);
    },
    recordingUi: meetingsLive,
  },
  card: {
    button: 'happening-now-record',
    label: 'happening-now-record-label',
    open: async (page) => {
      await page.goto('/meetings');
      await expect(page.getByTestId('happening-now-record')).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(800);
    },
    recordingUi: async (page) => {
      await meetingsLive(page);
      await expect(page.getByTestId('happening-now-card'), 'card hides once live').toHaveCount(0);
    },
  },
};

/** getUserMedia behind a gate the test opens (release) or refuses. Counts calls. */
export async function installMicGate(page: Page) {
  await page.addInitScript(() => {
    const G: any = ((window as any).__mic = { calls: 0, pending: [] as any[] });
    const makeStream = () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const dest = ctx.createMediaStreamDestination();
      osc.connect(dest);
      osc.start();
      return dest.stream;
    };
    (MediaDevices.prototype as any).getUserMedia = function () {
      G.calls += 1;
      return new Promise((resolve, reject) => G.pending.push({ resolve, reject }));
    };
    (window as any).__micRelease = () => {
      const p = G.pending.splice(0);
      p.forEach((x: any) => x.resolve(makeStream()));
      return p.length;
    };
    (window as any).__micRefuse = () => {
      const p = G.pending.splice(0);
      p.forEach((x: any) => x.reject(new DOMException('denied', 'NotAllowedError')));
      return p.length;
    };
  });
}

export const micCalls = (page: Page) => page.evaluate(() => (window as any).__mic.calls as number);
export const releaseMic = (page: Page) => page.evaluate(() => (window as any).__micRelease() as number);
export const refuseMic = (page: Page) => page.evaluate(() => (window as any).__micRefuse() as number);

export async function boot(page: Page, context: BrowserContext, entry: EntryName): Promise<RecorderRig> {
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: entry === 'card' ? [NOW_EVENT] : [] });
  await installMicGate(page);
  return rig;
}

export interface FirstFrame {
  state: string | null;
  busyVisible: boolean;
  idleVisible: boolean | null;
  busyText: string;
  w: number;
  h: number;
  ariaBusy: string | null;
  dotAnimation: string;
}

/**
 * Arms a capture-phase click listener: on the click that reaches `buttonId`, a
 * requestAnimationFrame callback reads the label as it will be painted in the
 * very next frame (no fixed ms anywhere).
 */
export async function armFirstFrameProbe(page: Page, e: Entry) {
  await page.evaluate(({ button, label }) => {
    const W = window as any;
    W.__firstFrame = null;
    const onClick = (ev: Event) => {
      const btn = document.querySelector(`[data-testid="${button}"]`) as HTMLElement | null;
      if (!btn || !(ev.target instanceof Node) || !btn.contains(ev.target)) return;
      document.removeEventListener('click', onClick, true);
      requestAnimationFrame(() => {
        const lab = document.querySelector(`[data-testid="${label}"]`) as HTMLElement | null;
        const busy = lab ? (lab.classList.contains('lg-startbubble') ? lab : (lab.querySelector('.lg-startlabel-busy') as HTMLElement | null)) : null;
        const idle = lab ? (lab.querySelector('.lg-startlabel-idle') as HTMLElement | null) : null;
        const dot = busy ? (busy.querySelector('.lg-startdot') as HTMLElement | null) : null;
        const b = document.querySelector(`[data-testid="${button}"]`) as HTMLElement | null;
        W.__firstFrame = {
          state: lab?.getAttribute('data-state') ?? null,
          busyVisible: !!busy && getComputedStyle(busy).visibility === 'visible' && busy.getBoundingClientRect().width > 0,
          idleVisible: idle ? getComputedStyle(idle).visibility === 'visible' : null,
          busyText: busy?.textContent ?? '',
          w: b?.offsetWidth ?? -1,
          h: b?.offsetHeight ?? -1,
          ariaBusy: b?.getAttribute('aria-busy') ?? null,
          dotAnimation: dot ? getComputedStyle(dot).animationName : 'no-dot',
        };
      });
    };
    document.addEventListener('click', onClick, true);
  }, { button: e.button, label: e.label });
}

export const readFirstFrame = async (page: Page): Promise<FirstFrame> => {
  await expect.poll(() => page.evaluate(() => (window as any).__firstFrame !== null), { timeout: 5000 }).toBe(true);
  return page.evaluate(() => (window as any).__firstFrame as FirstFrame);
};

const layoutBox = (btn: Locator) => btn.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }));

const labelState = (page: Page, e: Entry) => page.getByTestId(e.label);

/** (a) first frame + (f) box + (b) clears when live, with a screenshot of Starting…. */
export async function startingThenLive(page: Page, context: BrowserContext, name: EntryName, click: Click, tag: string) {
  const e = ENTRY[name];
  const rig = await boot(page, context, name);
  await e.open(page, click);
  const btn = page.getByTestId(e.button);
  const idleBox = await layoutBox(btn);
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'idle');
  await armFirstFrameProbe(page, e);
  await click(page, btn);
  const f = await readFirstFrame(page);
  // (a) "Starting…" is what the first frame after the tap paints.
  expect(f.state, 'first frame: label state').toBe('starting');
  expect(f.busyVisible, 'first frame: Starting… visible').toBe(true);
  if (f.idleVisible !== null) expect(f.idleVisible, 'first frame: idle words hidden').toBe(false);
  expect(f.busyText).toBe(STARTING);
  expect(f.ariaBusy).toBe('true');
  expect(f.dotAnimation, 'the dot pulses (control for the reduced-motion case)').toBe('lg-start-pulse');
  // (f) same layout box idle vs Starting… (within 1 px).
  expect(Math.abs(f.w - idleBox.w), `width idle ${idleBox.w} vs starting ${f.w}`).toBeLessThanOrEqual(1);
  expect(Math.abs(f.h - idleBox.h), `height idle ${idleBox.h} vs starting ${f.h}`).toBeLessThanOrEqual(1);
  // Still Starting… while the mic has not answered (the gate holds).
  await page.waitForTimeout(400);
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'starting');
  const busyBox = await layoutBox(btn);
  expect(Math.abs(busyBox.w - idleBox.w)).toBeLessThanOrEqual(1);
  expect(Math.abs(busyBox.h - idleBox.h)).toBeLessThanOrEqual(1);
  expect(await micCalls(page)).toBe(1);
  expect(rig.startCalls, 'no session before the mic answers').toBe(0);
  await page.screenshot({ path: `${SHOTS}/${tag}-${name}-starting.png` });
  // (b) mic answers -> live: label gone/idle, normal recording UI.
  expect(await releaseMic(page)).toBe(1);
  await e.recordingUi(page);
  const lab = labelState(page, e);
  if ((await lab.count()) > 0) await expect(lab).toHaveAttribute('data-state', 'idle');
  expect(rig.startCalls).toBe(1);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${tag}-${name}-live.png` });
  return { idleBox, firstFrame: f };
}

/** (c) mic refused: label clears, the existing message shows once, nothing recorded. */
export async function startingThenRefused(page: Page, context: BrowserContext, name: EntryName, click: Click, tag: string) {
  const e = ENTRY[name];
  const rig = await boot(page, context, name);
  await e.open(page, click);
  await click(page, page.getByTestId(e.button));
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'starting');
  expect(await refuseMic(page)).toBe(1);
  await expect(page.getByText(DENIED)).toBeVisible({ timeout: 10_000 });
  const lab = labelState(page, e);
  if ((await lab.count()) > 0) await expect(lab).toHaveAttribute('data-state', 'idle');
  await page.waitForTimeout(1200);
  await expect(page.locator('[data-sonner-toast][data-type="error"]'), 'one message for one failure').toHaveCount(1);
  await expect(page.getByText(DENIED)).toHaveCount(1);
  await expect(page.getByTestId('recording-pill')).toHaveCount(0);
  expect(rig.startCalls, 'no recording session').toBe(0);
  expect(Object.keys(await readRecords(page)).length).toBe(0);
  if (name === 'fab') await expect(page.getByTestId('fab-record-meeting'), 'menu closed after the failure').toHaveCount(0);
  else await expect(page.getByTestId(e.button), 'pressable again').not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: `${SHOTS}/${tag}-${name}-refused.png` });
}

/** (d) a double tap (real second tap while starting, plus two clicks in one task) = one session. */
export async function doubleTapOneSession(
  page: Page,
  context: BrowserContext,
  name: EntryName,
  click: Click,
  desktop: boolean,
  variant: 'real' | 'same-task',
) {
  const e = ENTRY[name];
  const rig = await boot(page, context, name);
  await e.open(page, click);
  const btn = page.getByTestId(e.button);
  if (variant === 'same-task') {
    // Two clicks inside ONE task, before React has re-rendered the busy state.
    await btn.evaluate((el) => {
      (el as HTMLElement).click();
      (el as HTMLElement).click();
    });
  } else {
    const box = (await btn.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (desktop) {
      await page.mouse.click(x, y);
      await page.mouse.click(x, y);
    } else {
      await page.touchscreen.tap(x, y);
      await page.touchscreen.tap(x, y);
    }
  }
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'starting');
  await expect(btn, 'button stays on screen while starting').toBeVisible();
  // One more press while Starting… shows: does nothing. (By coordinates: the button
  // is aria-disabled now, and Playwright's own tap/click would wait for it to enable.)
  const b2 = (await btn.boundingBox())!;
  if (desktop) await page.mouse.click(b2.x + b2.width / 2, b2.y + b2.height / 2);
  else await page.touchscreen.tap(b2.x + b2.width / 2, b2.y + b2.height / 2);
  expect(await micCalls(page), 'one mic request for all taps').toBe(1);
  await releaseMic(page);
  await e.recordingUi(page);
  await page.waitForTimeout(1500);
  expect(await micCalls(page)).toBe(1);
  expect(rig.startCalls, 'exactly one recording session').toBe(1);
  expect(Object.keys(await readRecords(page)).length).toBe(1);
}

/** (e) reduced motion: the words still change, the dot does not pulse. */
export async function reducedMotion(page: Page, context: BrowserContext, name: EntryName, click: Click) {
  const e = ENTRY[name];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await boot(page, context, name);
  await e.open(page, click);
  const btn = page.getByTestId(e.button);
  const idleBox = await layoutBox(btn);
  await armFirstFrameProbe(page, e);
  await click(page, btn);
  const f = await readFirstFrame(page);
  expect(f.state).toBe('starting');
  expect(f.busyVisible, 'label still shows').toBe(true);
  expect(f.busyText).toBe(STARTING);
  expect(f.dotAnimation, 'no pulse with reduced motion').toBe('none');
  expect(Math.abs(f.w - idleBox.w)).toBeLessThanOrEqual(1);
  expect(Math.abs(f.h - idleBox.h)).toBeLessThanOrEqual(1);
  await releaseMic(page);
  await e.recordingUi(page);
}

/** Any other start failure (the recording-session request answers 500): label clears, one message. */
export async function startingThenServerFails(page: Page, context: BrowserContext, name: EntryName, click: Click, tag: string) {
  const e = ENTRY[name];
  const rig = await boot(page, context, name);
  // Registered after bootRig, so it wins for this one function.
  let sessionCalls = 0;
  await context.route('**/functions/v1/focusos-start-recording-session', (route) => {
    sessionCalls += 1;
    return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"rig: refused"}' });
  });
  await e.open(page, click);
  await click(page, page.getByTestId(e.button));
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'starting');
  expect(await releaseMic(page)).toBe(1);
  await expect(page.getByText('Failed to start recording. Check your microphone.')).toBeVisible({ timeout: 10_000 });
  const lab = labelState(page, e);
  if ((await lab.count()) > 0) await expect(lab).toHaveAttribute('data-state', 'idle');
  await page.waitForTimeout(1200);
  expect(sessionCalls).toBe(1);
  await expect(page.locator('[data-sonner-toast][data-type="error"]'), 'one message for one failure').toHaveCount(1);
  await expect(page.getByTestId('recording-pill')).toHaveCount(0);
  expect(rig.startCalls).toBe(0);
  expect(Object.keys(await readRecords(page)).length).toBe(0);
  if (name === 'fab') await expect(page.getByTestId('fab-record-meeting')).toHaveCount(0);
  else await expect(page.getByTestId(e.button), 'pressable again').not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: `${SHOTS}/${tag}-${name}-server-failed.png` });
}

/**
 * FAB only (skeptic T9): a tap outside the open menu, or on the main FAB, while the
 * start is pending does NOT close the menu, so "Starting…" stays in view until
 * live. Once live the menu closes by itself and a tap outside closes it again.
 */
export async function fabOutsideTapKeepsStarting(page: Page, context: BrowserContext, click: Click, desktop: boolean, tag: string) {
  const e = ENTRY.fab;
  const rig = await boot(page, context, 'fab');
  await e.open(page, click);
  await click(page, page.getByTestId(e.button));
  await expect(labelState(page, e)).toHaveAttribute('data-state', 'starting');
  const visibleStarting = () =>
    page.evaluate(() => {
      const lab = document.querySelector('[data-testid="fab-record-meeting-label"]') as HTMLElement | null;
      if (!lab || lab.getAttribute('data-state') !== 'starting') return false;
      const r = lab.getBoundingClientRect();
      return getComputedStyle(lab).visibility === 'visible' && r.width > 0 && r.bottom > 0 && r.top < innerHeight;
    });
  // 1. Tap outside the menu (on the backdrop, proven by elementFromPoint).
  const pt = desktop ? { x: 300, y: 300 } : { x: 120, y: 400 };
  const hit = await page.evaluate((p) => {
    const el = document.elementFromPoint(p.x, p.y) as HTMLElement | null;
    return el ? el.className.toString() : null;
  }, pt);
  expect(hit, 'the outside tap lands on the menu backdrop').toContain('inset-0');
  if (desktop) await page.mouse.click(pt.x, pt.y);
  else await page.touchscreen.tap(pt.x, pt.y);
  await page.waitForTimeout(800);
  await expect(page.getByTestId(e.button), 'menu stays open while starting').toBeVisible();
  expect(await visibleStarting(), 'Starting… still in view after a tap outside').toBe(true);
  // 2. A tap on the main FAB (its toggle) does not close it either.
  await page.locator('[data-tour-step="menu-fab"]').locator('button').last().evaluate((el) => (el as HTMLElement).click());
  await page.waitForTimeout(800);
  expect(await visibleStarting(), 'Starting… still in view after a tap on the main button').toBe(true);
  await page.screenshot({ path: `${SHOTS}/${tag}-fab-outside-tap-starting.png` });
  expect(await micCalls(page)).toBe(1);
  // 3. Live: the menu closes by itself, one session.
  expect(await releaseMic(page)).toBe(1);
  await e.recordingUi(page);
  expect(rig.startCalls).toBe(1);
  // 4. Control: once live, a tap outside closes the menu as before.
  await page.locator('[data-tour-step="menu-fab"]').locator('button').last().evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId(e.button)).toBeVisible();
  await page.waitForTimeout(600);
  if (desktop) await page.mouse.click(pt.x, pt.y);
  else await page.touchscreen.tap(pt.x, pt.y);
  await expect(page.getByTestId(e.button), 'after live a tap outside closes the menu').toHaveCount(0);
}
