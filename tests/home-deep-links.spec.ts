/**
 * Deep links into Home (build 6, the Claude Home Screen widget).
 * /home?record=1 starts a meeting recording at once, the same call as the
 * Record Meeting button. The iOS app moves an already-open page to such a link
 * with history.pushState + popstate (no reload), so the latch must re-arm.
 *
 * HERMETIC: fake microphone, seeded session, every edge function intercepted
 * (tests/helpers/meetingRecorderEnv.ts), calendar stub (quickRecordEnv.ts).
 * Cannot prove: the iOS universal link itself, a real microphone, the native recorder.
 */
import { test, expect, type Page } from '@playwright/test';
import { FAKE_MIC_ARGS, bootRig } from './helpers/meetingRecorderEnv';
import { stubCalendar } from './helpers/quickRecordEnv';

test.use({
  timezoneId: 'Asia/Dubai',
  permissions: ['microphone'],
  launchOptions: { args: FAKE_MIC_ARGS },
});

const pill = (page: Page) => page.getByTestId('recording-pill');

/** What the iOS app runs on a warm link: ShellLinks.inPageNavigation. */
async function inPageLink(page: Page, path: string) {
  await page.evaluate((p) => {
    window.history.pushState(null, '', p);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, path);
}

test('cold link /home?record=1 starts recording once and clears the param', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await page.goto('/home?record=1');
  await expect(pill(page)).toBeVisible({ timeout: 30_000 });
  await expect(pill(page)).toHaveAttribute('data-phase', 'recording');
  await expect.poll(() => new URL(page.url()).searchParams.get('record'), { timeout: 5000 }).toBeNull();
  await page.waitForTimeout(1500);
  expect(rig.startCalls, 'recorder start called once').toBe(1);
});

test('warm link on an open Home starts recording without a reload', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await page.goto('/home');
  await expect(page.getByTestId('home-record-meeting')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { (window as any).__noReload = 1; });
  await inPageLink(page, '/home?record=1');
  await expect(pill(page)).toBeVisible({ timeout: 15_000 });
  await expect(pill(page)).toHaveAttribute('data-phase', 'recording');
  expect(await page.evaluate(() => (window as any).__noReload), 'same page, no reload').toBe(1);
  expect(rig.startCalls).toBe(1);
});

test('a second record link while recording starts nothing new', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await page.goto('/home?record=1');
  await expect(pill(page)).toHaveAttribute('data-phase', 'recording', { timeout: 30_000 });
  await expect.poll(() => new URL(page.url()).searchParams.get('record'), { timeout: 5000 }).toBeNull();
  await inPageLink(page, '/home?record=1');
  await expect.poll(() => new URL(page.url()).searchParams.get('record'), { timeout: 5000 }).toBeNull();
  await page.waitForTimeout(1500);
  expect(rig.startCalls, 'still one recorder start').toBe(1);
  await expect(pill(page)).toHaveAttribute('data-phase', 'recording');
});
