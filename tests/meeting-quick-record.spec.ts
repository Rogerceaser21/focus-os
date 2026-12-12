/**
 * One tap on Record Meeting starts recording (Focus OS task c905d632).
 *
 * HERMETIC: fake microphone (Chromium flags), seeded session, every edge function
 * intercepted (tests/helpers/meetingRecorderEnv.ts), plus a stub for the new
 * calendar lookup focusos-calendar-now (tests/helpers/quickRecordEnv.ts).
 *
 * Runs in BOTH projects. The repo playwright.config only gives desktop-mouse the
 * desktop-* files, so run it with a config that matches this file in both
 * projects (390x844 touch and 1335x792 mouse), e.g.
 * /Users/igor/wt/overnight-cfg/pw-rec.config.ts. Under the repo config it runs in
 * mobile-touch only.
 *
 * Cannot prove: a real microphone, iOS Safari, the iPhone native recorder, or the
 * real Google Calendar answer (the edge function is not deployed yet).
 */
import { test, expect, type Page, type Locator } from '@playwright/test';
import { FAKE_MIC_ARGS, RECORDS_KEY, readRecords, spaGo, bootRig } from './helpers/meetingRecorderEnv';
import { mouseClick, touchTap } from './helpers/pillScenario';
import { stubCalendar, DATE_TITLE_RE, denyMicrophone, SHOTS_DIR } from './helpers/quickRecordEnv';

test.use({
  timezoneId: 'Asia/Dubai',
  permissions: ['microphone'],
  launchOptions: { args: FAKE_MIC_ARGS },
});

const isDesktop = () => test.info().project.name.includes('desktop');
const click = (page: Page, target: Locator) => (isDesktop() ? mouseClick(page, target) : touchTap(page, target));

/** Wait until the element stops moving (the FAB's spring-out). */
async function settled(target: Locator) {
  let last = '';
  for (let i = 0; i < 40; i++) {
    const b = JSON.stringify(await target.boundingBox());
    if (b === last && b !== 'null') return;
    last = b;
    await target.page().waitForTimeout(150);
  }
}

async function openHome(page: Page) {
  await page.goto('/home');
  const btn = page.getByTestId('home-record-meeting');
  await expect(btn).toBeVisible({ timeout: 30_000 });
  return btn;
}

async function tapHomeRecord(page: Page) {
  const btn = await openHome(page);
  const before = page.url();
  await click(page, btn);
  await expect(page.getByTestId('recording-pill')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');
  expect(page.url(), 'the user stays on the page').toBe(before);
}

const liveTitle = async (page: Page) => {
  const recs = await readRecords(page);
  const vals = Object.values(recs) as any[];
  return vals.length ? vals[vals.length - 1] : null;
};

test('Home: one tap records at once, calendar event names it and adds its guests', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  const cal = await stubCalendar(context, {
    events: [
      { summary: 'Older overlap', start: -50, end: 30, attendees: [{ email: 'old.one@ais.ae' }] },
      {
        summary: 'Grade 10 planning',
        start: -10,
        end: 40,
        attendees: [
          { email: 'jane.doe@ais.ae', name: 'Jane Doe' },
          { email: 'bob.smith@ais.ae' },
        ],
      },
    ],
  });
  const tag = isDesktop() ? 'desktop' : 'phone';
  await openHome(page);
  await page.screenshot({ path: `${SHOTS_DIR}/${tag}-1-home-before.png` });
  await tapHomeRecord(page);
  expect(rig.startCalls, 'recorder start called once').toBe(1);
  expect(cal.calls).toBe(1);
  await page.screenshot({ path: `${SHOTS_DIR}/${tag}-2-home-after-tap.png` });

  await expect.poll(async () => (await liveTitle(page))?.title, { timeout: 5000 }).toBe('Grade 10 planning');
  const rec = await liveTitle(page);
  expect(rec.participants).toEqual([
    { name: 'Jane Doe', email: 'jane.doe@ais.ae' },
    { name: 'Bob Smith', email: 'bob.smith@ais.ae' },
  ]);

  // Pill tap opens the meeting on /meetings with editable name and people.
  await click(page, page.getByTestId('recording-pill-open'));
  await expect(page).toHaveURL(/\/meetings$/);
  const card = page.getByTestId('meeting-details-card');
  await expect(card).toHaveAttribute('data-state', 'open');
  await expect(card).toHaveAttribute('data-live', 'true');
  await expect(page.getByLabel('Meeting name')).toHaveValue('Grade 10 planning');
  await expect(page.getByPlaceholder('Name 1')).toHaveValue('Jane Doe');
  await expect(page.getByPlaceholder('Name 2')).toHaveValue('Bob Smith');
  await expect(page.getByRole('button', { name: 'Start Recording' })).toHaveCount(0);
  await expect(page.getByText('Recording...').first()).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS_DIR}/${tag}-3-meetings-edit-while-recording.png` });
});

test('FAB: one tap records at once with the date-time title when no event is on', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await page.goto('/app');
  const fab = page.locator('[data-tour-step="menu-fab"]');
  await expect(fab).toBeVisible({ timeout: 30_000 });
  const before = page.url();
  const mainBtn = fab.locator('button').last();
  await page.waitForTimeout(1500); // /app paints a brief cover over the FAB on first load (desktop)
  await click(page, mainBtn);
  const meetingBtn = page.getByTestId('fab-record-meeting');
  await expect(meetingBtn).toBeVisible();
  await settled(meetingBtn);
  await click(page, meetingBtn);
  await expect(page.getByTestId('recording-pill')).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toBe(before);
  expect(rig.startCalls).toBe(1);
  await page.waitForTimeout(1000);
  const rec = await liveTitle(page);
  expect(rec.title).toMatch(DATE_TITLE_RE);
  expect(rec.participants).toEqual([]);
});

for (const mode of ['error', 'slow'] as const) {
  test(`calendar ${mode}: recording already started, date-time title kept, no error toast`, async ({ page, context }) => {
    test.setTimeout(90_000);
    const rig = await bootRig(page, context);
    const cal = await stubCalendar(context, {
      ...(mode === 'error' ? { status: 500 } : { delayMs: 6000 }),
      events: [{ summary: 'Too late', start: -5, end: 30, attendees: [{ email: 'late@ais.ae' }] }],
    });
    await tapHomeRecord(page);
    if (mode === 'slow') expect(cal.answered, 'recording was live before the calendar answered').toBe(false);
    expect(rig.startCalls).toBe(1);
    expect(cal.calls).toBe(1);
    expect((await liveTitle(page)).title).toMatch(DATE_TITLE_RE);
    await page.waitForTimeout(mode === 'slow' ? 7000 : 3500);
    const rec = await liveTitle(page);
    expect(rec.title, 'a late or failed answer never renames').toMatch(DATE_TITLE_RE);
    expect(rec.participants).toEqual([]);
    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
  });
}

test('an edit made while recording is saved by Stop', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context, { tuning: { flushMs: 1500, backoffMs: 200 } });
  await stubCalendar(context, { events: [] });
  await tapHomeRecord(page);
  await click(page, page.getByTestId('recording-pill-open'));
  await expect(page).toHaveURL(/\/meetings$/);
  const name = page.getByLabel('Meeting name');
  await expect(name).toHaveValue(DATE_TITLE_RE);
  await name.fill('Budget review');
  await page.getByPlaceholder('Name 1').fill('Carol Ng');
  await page.getByPlaceholder('Email (optional)').first().fill('carol.ng@ais.ae');
  expect((await liveTitle(page)).title).toBe('Budget review');
  await page.waitForTimeout(2000);
  await click(page, page.getByRole('button', { name: 'Stop' }).first());
  await expect.poll(() => rig.processBodies.length, { timeout: 20_000 }).toBe(1);
  expect(rig.processBodies[0].title).toBe('Budget review');
  expect(rig.processBodies[0].participants).toEqual([{ name: 'Carol Ng', email: 'carol.ng@ais.ae' }]);
});

test('an edit made after Stop, while the save waits for the connection, is saved', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context, { tuning: { flushMs: 1500, backoffMs: 200 } });
  await stubCalendar(context, { events: [] });
  await tapHomeRecord(page);
  await click(page, page.getByTestId('recording-pill-open'));
  await expect(page).toHaveURL(/\/meetings$/);
  await page.waitForTimeout(2000);
  rig.offline = true;
  await click(page, page.getByRole('button', { name: 'Stop' }).first());
  const name = page.getByLabel('Meeting name');
  await expect(page.getByTestId('meeting-details-card')).toHaveAttribute('data-live', 'true');
  await name.fill('Named after stop');
  await page.waitForTimeout(1000);
  expect(rig.processBodies.length, 'save still waiting').toBe(0);
  rig.offline = false;
  await expect.poll(() => rig.processBodies.length, { timeout: 30_000 }).toBe(1);
  expect(rig.processBodies[0].title).toBe('Named after stop');
});

test('FAB meeting button while a meeting records opens the meeting', async ({ page, context }) => {
  test.setTimeout(90_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await tapHomeRecord(page);
  await spaGo(page, '/app');
  const fab = page.locator('[data-tour-step="menu-fab"]');
  await expect(fab).toBeVisible({ timeout: 30_000 });
  // On desktop the "Recording started" toast sits bottom right, over the FAB, for a few seconds.
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(500);
  await click(page, fab.locator('button').last());
  await settled(page.getByTestId('fab-record-meeting'));
  await click(page, page.getByTestId('fab-record-meeting'));
  await expect(page).toHaveURL(/\/meetings$/);
  expect(rig.startCalls).toBe(1);
});

test('microphone refused: message shown, nothing recorded, no meeting row', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  await denyMicrophone(page);
  const cal = await stubCalendar(context, { events: [] });
  const btn = await openHome(page);
  await click(page, btn);
  await expect(page.getByText('Microphone access denied. Check browser permissions.')).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('recording-pill')).toHaveCount(0);
  expect(rig.startCalls, 'no recording session created').toBe(0);
  expect(rig.processBodies.length, 'no meeting row').toBe(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), RECORDS_KEY) ?? '{}').toBe('{}');
  expect(cal.calls).toBeLessThanOrEqual(1);
  // The page is still usable: the button is still there.
  await expect(page.getByTestId('home-record-meeting')).toBeVisible();
  void spaGo;
});
