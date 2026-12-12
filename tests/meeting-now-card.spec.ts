/**
 * Meetings page "Happening now" card + one-tap New Meeting (Focus OS task f37480dc).
 *
 * HERMETIC: fake microphone, seeded session, every edge function intercepted
 * (tests/helpers/meetingRecorderEnv.ts), calendar-now stubbed
 * (tests/helpers/quickRecordEnv.ts). Run in BOTH projects with
 * /Users/igor/wt/overnight-cfg/pw-now.config.ts (390x844 touch, 1335x792 mouse).
 *
 * Cannot prove: a real microphone, iOS Safari, the iPhone native recorder, the
 * real Google Calendar answer.
 */
import { test, expect, type Page, type Locator } from '@playwright/test';
import { FAKE_MIC_ARGS, readRecords, bootRig } from './helpers/meetingRecorderEnv';
import { mouseClick, touchTap } from './helpers/pillScenario';
import { stubCalendar, DATE_TITLE_RE, denyMicrophone, type CalStubEvent } from './helpers/quickRecordEnv';

const SHOTS = '/Users/igor/wt/overnight-cfg/scratch-now/shots';

test.use({
  timezoneId: 'Asia/Dubai',
  permissions: ['microphone'],
  launchOptions: { args: FAKE_MIC_ARGS },
});

const isDesktop = () => test.info().project.name.includes('desktop');
const tag = () => (isDesktop() ? 'desktop' : 'phone');
const click = (page: Page, target: Locator) => (isDesktop() ? mouseClick(page, target) : touchTap(page, target));

const EVENT: CalStubEvent = {
  summary: 'Grade 10 planning',
  start: -10,
  end: 35,
  attendees: [
    { email: 'jane.doe@ais.ae', name: 'Jane Doe' },
    { email: 'bob.smith@ais.ae' },
  ],
};

const lastRecord = async (page: Page) => {
  const vals = Object.values(await readRecords(page)) as any[];
  return vals.length ? vals[vals.length - 1] : null;
};

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

async function openMeetings(page: Page, path = '/meetings') {
  await page.goto(path);
  await expect(page.getByRole('button', { name: /New Meeting/ })).toBeVisible({ timeout: 30_000 });
}

test('card shows title, time range and guest count when an event is on', async ({ page, context }) => {
  test.setTimeout(60_000);
  await bootRig(page, context);
  const cal = await stubCalendar(context, {
    events: [{ summary: 'Older overlap', start: -50, end: 30, attendees: [{ email: 'a@ais.ae' }] }, EVENT],
  });
  await openMeetings(page);
  const card = page.getByTestId('happening-now-card');
  await expect(card).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('happening-now-title')).toHaveText('Grade 10 planning');
  await expect(page.getByTestId('happening-now-guests')).toHaveText('2 guests');
  // Same clock the page uses (Asia/Dubai inside the browser).
  const expected = await page.evaluate(() => {
    const now = Date.now();
    const f = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { s: f(new Date(now - 10 * 60_000)), e: f(new Date(now + 35 * 60_000)) };
  });
  const time = (await page.getByTestId('happening-now-time').textContent()) || '';
  expect(time).toMatch(/^\d{2}:\d{2} to \d{2}:\d{2}$/);
  // Allow a minute of clock tick between stub and assertion.
  const [s, e] = time.split(' to ');
  expect([expected.s, hhmm(new Date(Date.parse(`2000-01-01T${expected.s}:00`) - 60_000))]).toContain(s);
  expect([expected.e, hhmm(new Date(Date.parse(`2000-01-01T${expected.e}:00`) - 60_000))]).toContain(e);
  await expect(page.getByTestId('happening-now-record')).toBeVisible();
  expect(cal.calls).toBe(1);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${tag()}-1-meetings-with-card.png` });

  // Tab returns to the foreground: asked again.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => cal.calls).toBe(2);
});

for (const mode of ['none', 'not-connected', 'error', 'slow'] as const) {
  test(`card hidden: ${mode}`, async ({ page, context }) => {
    test.setTimeout(60_000);
    await bootRig(page, context);
    if (mode === 'not-connected') {
      await context.route('**/functions/v1/focusos-calendar-now', (r) =>
        r.fulfill({ status: 200, contentType: 'application/json', body: '{"connected":false}' }),
      );
    } else {
      await stubCalendar(context, {
        events: mode === 'none' ? [] : [EVENT],
        ...(mode === 'error' ? { status: 500 } : {}),
        ...(mode === 'slow' ? { delayMs: 4500 } : {}),
      });
    }
    await openMeetings(page);
    await page.waitForTimeout(mode === 'slow' ? 6000 : 2500);
    await expect(page.getByTestId('happening-now-card')).toHaveCount(0);
    if (mode === 'none') await page.screenshot({ path: `${SHOTS}/${tag()}-2-meetings-no-event.png` });
  });
}

test('card Record: starts once with the event title and guests, URL unchanged, card hides', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  const cal = await stubCalendar(context, { events: [EVENT] });
  await openMeetings(page);
  const rec = page.getByTestId('happening-now-record');
  await expect(rec).toBeVisible({ timeout: 5000 });
  const before = page.url();
  await click(page, rec);
  await expect(page.getByText('Recording...').first()).toBeVisible({ timeout: 15_000 });
  expect(page.url()).toBe(before);
  expect(rig.startCalls).toBe(1);
  expect(cal.calls, 'no second calendar lookup').toBe(1);
  const r = await lastRecord(page);
  expect(r.title, 'never the date-time title').toBe('Grade 10 planning');
  expect(r.participants).toEqual([
    { name: 'Jane Doe', email: 'jane.doe@ais.ae' },
    { name: 'Bob Smith', email: 'bob.smith@ais.ae' },
  ]);
  await expect(page.getByLabel('Meeting name')).toHaveValue('Grade 10 planning');
  await expect(page.getByTestId('happening-now-card'), 'hidden while recording').toHaveCount(0);
  // The floating pill is hidden on /meetings by design (RecordingPill.tsx); the
  // page's own recording banner shows instead. Leaving the page shows the pill.
  await expect(page.getByRole('button', { name: 'Stop' }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${tag()}-3-after-card-record.png` });
  await page.waitForTimeout(1500);
  expect(rig.startCalls).toBe(1);
});

test('New Meeting: one tap starts with the date-time title, then the calendar fills in', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  // Delay so the card has not appeared yet; the start's own lookup fills in.
  await stubCalendar(context, { events: [EVENT], delayMs: 1500 });
  await openMeetings(page);
  await click(page, page.getByRole('button', { name: /New Meeting/ }));
  await expect(page.getByText('Recording...').first()).toBeVisible({ timeout: 15_000 });
  expect(rig.startCalls).toBe(1);
  expect((await lastRecord(page)).title).toMatch(DATE_TITLE_RE);
  await expect(page.getByRole('button', { name: 'Start Recording' })).toHaveCount(0);
  await expect.poll(async () => (await lastRecord(page))?.title, { timeout: 6000 }).toBe('Grade 10 planning');
  expect((await lastRecord(page)).participants).toHaveLength(2);
  expect(rig.startCalls).toBe(1);
});

test('reload of /meetings?new=true does not start a recording', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await openMeetings(page, '/meetings?new=true');
  await page.reload();
  await expect(page.getByRole('button', { name: /New Meeting/ })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2000);
  expect(rig.startCalls).toBe(0);
  expect(page.url()).not.toContain('new=true');
  await expect(page.getByTestId('meeting-details-card')).toHaveAttribute('data-state', 'closed');
  await expect(page.getByTestId('recording-pill')).toHaveCount(0);
});

test('double tap on New Meeting = one recording', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [] });
  await openMeetings(page);
  const btn = page.getByRole('button', { name: /New Meeting/ });
  const box = (await btn.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isDesktop()) {
    await page.mouse.click(x, y);
    await page.mouse.click(x, y);
  } else {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  }
  await expect(page.getByText('Recording...').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  expect(rig.startCalls).toBe(1);
  expect(Object.keys(await readRecords(page)).length).toBe(1);
});

test('double tap on the card Record = one recording', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [EVENT] });
  await openMeetings(page);
  const btn = page.getByTestId('happening-now-record');
  await expect(btn).toBeVisible({ timeout: 5000 });
  const box = (await btn.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isDesktop()) {
    await page.mouse.click(x, y);
    await page.mouse.click(x, y);
  } else {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  }
  await expect(page.getByText('Recording...').first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  expect(rig.startCalls).toBe(1);
});

test('mic refused: same message as today, no session left behind', async ({ page, context }) => {
  test.setTimeout(60_000);
  const rig = await bootRig(page, context);
  await stubCalendar(context, { events: [EVENT] });
  await denyMicrophone(page);
  await openMeetings(page);
  await click(page, page.getByRole('button', { name: /New Meeting/ }));
  await expect(page.getByText('Microphone access denied. Check browser permissions.')).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(1500);
  expect(rig.startCalls).toBe(0);
  expect(Object.keys(await readRecords(page)).length).toBe(0);
  await expect(page.getByTestId('recording-pill')).toHaveCount(0);
  await expect(page.getByTestId('happening-now-card')).toBeVisible();
});
