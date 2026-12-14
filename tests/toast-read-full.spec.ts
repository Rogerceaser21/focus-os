/**
 * Phone: tap a cut-off message pill to read the whole message (Focus OS task
 * f5e82aab). mobile-touch, 390x844. Desktop half: desktop-toast-read-full.spec.ts.
 *
 * (a) a long pill tapped -> full text in a centred panel, fully readable, the
 *     text outlives the pill, a tap (on the dim or on the card) closes it
 * (b) a pill with a description shows the description in the panel
 * (c) Undo runs its action and opens no panel; the x closes an error pill and
 *     opens no panel
 * (d) swipe up still dismisses a pill and opens no panel
 * (e) a short pill tapped opens nothing
 * (f) prefers-reduced-motion: the panel shows and hides in the first frame
 *     (control: with normal motion the first frame is mid-fade)
 * (h) panel text contrast >= 4.5:1 on light, default liquid-glass, dark wallpapers
 *
 * HERMETIC (helpers/toastReaderEnv.ts). Screenshots go to $PILL_SHOTS when set.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  LONG_DESC, LONG_TITLE, boot, card, dismissAll, expectReaderStaysClosed, fire, live,
  panelContrast, panelGeometry, reader, toastBox, waitShown,
} from './helpers/toastReaderEnv';

const SHOTS = process.env.PILL_SHOTS || '';

test.use({ timezoneId: 'UTC' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'mobile-touch', 'phone only'));

async function expectOpen(page: Page) {
  await expect(reader(page)).toHaveAttribute('data-state', 'open');
  await page.waitForTimeout(400); // 0.24 s fade + 0.26 s scale settle
}

async function expectClosedSettled(page: Page) {
  await expect(reader(page)).toHaveAttribute('data-state', 'closed');
  await page.waitForTimeout(400);
  const st = await reader(page).evaluate((el) => ({ o: getComputedStyle(el).opacity, pe: getComputedStyle(el).pointerEvents }));
  expect(st).toEqual({ o: '0', pe: 'none' });
  // the page underneath is hit-testable again
  const hitsReader = await page.evaluate(() => {
    const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    return !!top && !!top.closest('[data-testid="toast-reader"]');
  });
  expect(hitsReader).toBe(false);
}

test('(a) long pill: tap shows the whole text in a centred panel; it outlives the pill; a tap closes it', async ({ page, context }) => {
  await boot(page, context);
  await expect(reader(page)).toHaveAttribute('data-state', 'closed');
  await fire(page, 'success', LONG_TITLE);
  await waitShown(page);
  const b = await toastBox(page);
  console.log('A_PILL_BOX', JSON.stringify(b));
  expect(b.titleOverflow).toBe(true);
  expect(b.h).toBeLessThanOrEqual(48); // the pill itself stays small
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-390-pill-long.png` });

  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  const g = await panelGeometry(page);
  console.log('A_PANEL', JSON.stringify(g));
  expect(g.titleText).toBe(LONG_TITLE);
  expect(g.descText).toBeNull();
  expect(g.opacity).toBe('1');
  expect(g.centreHitsCard).toBe(true);
  expect(Math.abs(g.card.x + g.card.w / 2 - g.vw / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(g.card.y + g.card.h / 2 - g.vh / 2)).toBeLessThanOrEqual(2);
  expect(g.card.x).toBeGreaterThanOrEqual(0);
  expect(g.card.x + g.card.w).toBeLessThanOrEqual(g.vw);
  expect(g.card.y).toBeGreaterThanOrEqual(0);
  expect(g.card.y + g.card.h).toBeLessThanOrEqual(g.vh);
  // fully readable: nothing cut, no inner scroll needed for this message
  expect(g.title!.sw).toBeLessThanOrEqual(g.title!.cw);
  expect(g.title!.sh).toBeLessThanOrEqual(g.title!.ch);
  expect(g.cardScroll.sh).toBeLessThanOrEqual(g.cardScroll.ch);
  expect(g.cardScroll.sw).toBeLessThanOrEqual(g.cardScroll.cw);
  // the panel is above the pill: a tap where the pill sits lands on the panel layer
  const pillHit = await page.evaluate(([x, y]) => {
    const top = document.elementFromPoint(x, y);
    return !!top && !!top.closest('[data-testid="toast-reader"]');
  }, [b.x + b.w / 2, b.y + b.h / 2]);
  expect(pillHit).toBe(true);
  // the dim is a light see-through shade: no frost and no house dialog
  // material over the whole page (the page behind stays visible)
  const dim = await reader(page).evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, bf: cs.backdropFilter, wbf: (cs as any).webkitBackdropFilter ?? 'none' };
  });
  console.log('A_DIM', JSON.stringify(dim));
  expect(dim.bg).toBe('rgba(0, 0, 0, 0.32)');
  expect(dim.bf).toBe('none');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-390-panel-open-default.png` });

  // the pill leaves (dismissed here: sonner pauses a touched pill's timer
  // until the next touch elsewhere); the text being read stays
  await dismissAll(page);
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });
  await page.waitForTimeout(300);
  await expect(reader(page)).toHaveAttribute('data-state', 'open');
  await expect(page.getByTestId('toast-reader-title')).toHaveText(LONG_TITLE);

  // a tap on the dim closes it
  await page.touchscreen.tap(195, 800);
  await expectClosedSettled(page);

  // opened and closed again with the pill still there: after the closing tap
  // the pill is not stuck paused, it times out on its own
  await fire(page, 'success', LONG_TITLE);
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  await page.touchscreen.tap(195, 800);
  await expectClosedSettled(page);
  await expect(live(page)).toHaveCount(0, { timeout: 4000 });

  // a tap on the card itself closes it too ("a tap anywhere")
  await fire(page, 'error', LONG_TITLE);
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  await card(page).tap();
  await expectClosedSettled(page);
  await dismissAll(page);
});

test('(b) a pill with a description shows the description in the panel', async ({ page, context }) => {
  await boot(page, context);
  await fire(page, 'success', 'Moved 3 tasks', { description: LONG_DESC });
  await waitShown(page);
  const b = await toastBox(page);
  expect(b.titleOverflow).toBe(false); // short title: the hidden description is the reason
  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  const g = await panelGeometry(page);
  console.log('B_PANEL', JSON.stringify(g));
  expect(g.titleText).toBe('Moved 3 tasks');
  expect(g.descText).toBe(LONG_DESC);
  expect(g.desc!.sw).toBeLessThanOrEqual(g.desc!.cw);
  expect(g.desc!.sh).toBeLessThanOrEqual(g.desc!.ch);
  expect(g.cardScroll.sh).toBeLessThanOrEqual(g.cardScroll.ch);
  await expect(page.getByTestId('toast-reader-description')).toBeVisible();
  await page.touchscreen.tap(195, 60);
  await expectClosedSettled(page);
});

test('(c) Undo runs its action and opens no panel; the x closes an error pill and opens no panel', async ({ page, context }) => {
  await boot(page, context);
  // long title + description: a tap on the body WOULD open the panel
  await fire(page, 'success', LONG_TITLE, { __action: true, description: LONG_DESC, duration: 6000 });
  await waitShown(page);
  const undo = live(page).first().locator('[data-button]');
  await expect(undo).toHaveText('Undo');
  await undo.tap();
  expect(await page.evaluate(() => (window as any).__undoRan)).toBe(true);
  await expectReaderStaysClosed(page);
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });

  await fire(page, 'error', LONG_TITLE, { description: LONG_DESC });
  await waitShown(page);
  const x = live(page).first().locator('[data-close-button]');
  await expect(x).toBeVisible();
  await x.tap();
  await expectReaderStaysClosed(page);
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });

  // control: the same kind of pill, tapped on its text, DOES open
  await fire(page, 'error', LONG_TITLE, { description: LONG_DESC });
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  await page.touchscreen.tap(195, 800);
  await expectClosedSettled(page);
  await dismissAll(page);
});

test('(d) swipe up still dismisses a pill and opens no panel', async ({ page, context, browserName }) => {
  await boot(page, context);
  // 1) real touch drag through CDP (Chromium only; the browser decides whether a click follows)
  if (browserName === 'chromium') {
  await fire(page, 'error', LONG_TITLE);
  await waitShown(page);
  const b = await toastBox(page);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
  for (let i = 1; i <= 8; i++) {
    await page.waitForTimeout(16);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx, y: Math.max(0, cy - i * 6) }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });
  await expectReaderStaysClosed(page);
  }

  // 2) worst case: synthetic pointer swipe (as toast-slim) followed by a click
  //    at the release point; the travel guard must keep the panel shut
  await fire(page, 'error', LONG_TITLE);
  await waitShown(page);
  await page.evaluate(async () => {
    const toast = document.querySelector('[data-sonner-toast]:not([data-removed="true"])') as HTMLElement;
    const title = toast.querySelector('[data-title]') as HTMLElement;
    const r = toast.getBoundingClientRect();
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    const ev = (type: string, y: number) =>
      new PointerEvent(type, { clientX: cx, clientY: y, pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true, bubbles: true, cancelable: true });
    const wait = () => new Promise((res) => setTimeout(res, 16));
    title.dispatchEvent(ev('pointerdown', cy));
    for (let i = 1; i <= 8; i++) {
      await wait();
      toast.dispatchEvent(ev('pointermove', cy - i * 12));
    }
    toast.dispatchEvent(ev('pointerup', cy - 96));
    title.dispatchEvent(new MouseEvent('click', { clientX: cx, clientY: cy - 96, bubbles: true, cancelable: true }));
  });
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });
  await expectReaderStaysClosed(page);
});

test('(e) a short pill tapped opens nothing', async ({ page, context }) => {
  await boot(page, context);
  await fire(page, 'error', 'Task created');
  await waitShown(page);
  const b = await toastBox(page);
  expect(b.titleOverflow).toBe(false);
  await live(page).first().locator('[data-title]').tap();
  await expectReaderStaysClosed(page);
  await live(page).first().tap();
  await expectReaderStaysClosed(page);
  await expect(live(page)).toHaveCount(1); // the pill is untouched
  await dismissAll(page);
});

async function recordFirstFrames(page: Page) {
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="toast-reader"]') as HTMLElement;
    const c = el.querySelector('[data-testid="toast-reader-card"]') as HTMLElement;
    const w = window as any;
    w.__frames = [];
    new MutationObserver(() => {
      const state = el.dataset.state;
      requestAnimationFrame(() =>
        w.__frames.push({ state, opacity: getComputedStyle(el).opacity, transform: getComputedStyle(c).transform }),
      );
    }).observe(el, { attributes: true, attributeFilter: ['data-state'] });
  });
}
const frames = (page: Page) => page.evaluate(() => (window as any).__frames as { state: string; opacity: string; transform: string }[]);

test('(f) prefers-reduced-motion: the panel shows and hides in the first frame', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await boot(page, context);
  await recordFirstFrames(page);
  await fire(page, 'error', LONG_TITLE);
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expect(reader(page)).toHaveAttribute('data-state', 'open');
  await page.waitForTimeout(100);
  await page.touchscreen.tap(195, 800);
  await expect(reader(page)).toHaveAttribute('data-state', 'closed');
  await page.waitForTimeout(100);
  const f = await frames(page);
  console.log('F_REDUCED_FRAMES', JSON.stringify(f));
  expect(f.length).toBe(2);
  expect(f[0]).toMatchObject({ state: 'open', opacity: '1' });
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(f[0].transform);
  expect(f[1]).toMatchObject({ state: 'closed', opacity: '0' });
  await dismissAll(page);
});

test('(f control) normal motion: the first frame is mid-fade and the panel settles within 0.3 s', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await boot(page, context);
  await recordFirstFrames(page);
  await fire(page, 'error', LONG_TITLE);
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expect(reader(page)).toHaveAttribute('data-state', 'open');
  const settled = await reader(page).evaluate(async (el) => {
    const t0 = performance.now();
    return await new Promise<number>((res) => {
      const tick = () => {
        if (getComputedStyle(el).opacity === '1' || performance.now() - t0 > 2000) res(performance.now() - t0);
        else requestAnimationFrame(tick);
      };
      tick();
    });
  });
  const f = await frames(page);
  console.log('F_NORMAL_FRAMES', JSON.stringify(f), 'SETTLED_MS', Math.round(settled));
  expect(f[0].state).toBe('open');
  expect(Number(f[0].opacity)).toBeLessThan(1);
  expect(settled).toBeLessThan(400);
  await page.touchscreen.tap(195, 800);
  await expectClosedSettled(page);
  await dismissAll(page);
});

test('the reader also works between 600 and 767 px (the phone query)', async ({ page, context }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await boot(page, context);
  await fire(page, 'error', 'Saved', { description: LONG_DESC });
  await waitShown(page);
  await live(page).first().locator('[data-title]').tap();
  await expectOpen(page);
  const g = await panelGeometry(page);
  expect(g.descText).toBe(LONG_DESC);
  expect(Math.abs(g.card.x + g.card.w / 2 - g.vw / 2)).toBeLessThanOrEqual(2);
  await page.touchscreen.tap(350, 860);
  await expectClosedSettled(page);
  await dismissAll(page);
});

for (const theme of [
  { name: 'light-plain-white', kv: { 'focusos-wallpaper': 'plain', 'focusos-plain-color': '#ffffff' } },
  { name: 'liquid-glass-default', kv: {} as Record<string, string> },
  { name: 'dark-plain', kv: { 'focusos-wallpaper': 'plain', 'focusos-plain-color': '#111418' } },
  { name: 'dark-starry', kv: { 'focusos-wallpaper': 'starry' } },
]) {
  test(`(h) panel text contrast >= 4.5 on ${theme.name}`, async ({ page, context }) => {
    await boot(page, context, theme.kv);
    await fire(page, 'error', LONG_TITLE, { description: LONG_DESC });
    await waitShown(page);
    await live(page).first().locator('[data-title]').tap();
    await expectOpen(page);
    const c = await panelContrast(page);
    const env = await page.evaluate(() => ({
      wallpaper: document.documentElement.dataset.wallpaper,
      plainTone: document.documentElement.dataset.plainTone,
      cls: document.documentElement.className,
    }));
    console.log('H_CONTRAST', theme.name, JSON.stringify(env), JSON.stringify(c));
    expect(c.bgImage).toBe('none');
    expect(c.title).toBeGreaterThanOrEqual(4.5);
    expect(c.desc).toBeGreaterThanOrEqual(4.5);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-390-panel-open-${theme.name}.png` });
    await page.touchscreen.tap(195, 800);
    await expectClosedSettled(page);
    await dismissAll(page);
  });
}
