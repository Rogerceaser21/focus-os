/**
 * "Starting…" on every Record entry point, desktop (desktop-mouse 1335x792, real mouse clicks).
 * Focus OS task b9ae34f5. Scenarios in tests/helpers/recordStartingScenario.ts; the
 * phone twin is tests/meeting-record-starting.spec.ts.
 *
 * Per entry point (Home Record Meeting, FAB meeting button, Meetings New Meeting,
 * Happening now Record): (a) Starting… on the first animation frame after the tap,
 * (f) same button box idle vs Starting…, (b) clears when live, (c) mic refused,
 * (d) double tap = one session, (e) reduced motion = no pulse.
 *
 * Cannot prove: a real mic prompt, iOS Safari, the iPhone native recorder, real
 * edge-function latency.
 */
import { test, type Page, type Locator } from '@playwright/test';
import { FAKE_MIC_ARGS } from './helpers/meetingRecorderEnv';
import { mouseClick } from './helpers/pillScenario';
import {
  ENTRIES,
  startingThenLive,
  startingThenRefused,
  startingThenServerFails,
  doubleTapOneSession,
  reducedMotion,
  fabOutsideTapKeepsStarting,
} from './helpers/recordStartingScenario';

test.use({
  timezoneId: 'Asia/Dubai',
  permissions: ['microphone'],
  launchOptions: { args: FAKE_MIC_ARGS },
  viewport: { width: 1335, height: 792 },
});

const click = (page: Page, target: Locator) => mouseClick(page, target);

for (const name of ENTRIES) {
  test.describe(`${name}`, () => {
    test('(a)(b)(f) Starting… on the first frame, same box, clears when live', async ({ page, context }) => {
      test.setTimeout(90_000);
      await startingThenLive(page, context, name, click, 'desktop');
    });
    test('(c) mic refused: label clears, one message', async ({ page, context }) => {
      test.setTimeout(90_000);
      await startingThenRefused(page, context, name, click, 'desktop');
    });
    test('(c) session request fails: label clears, one message', async ({ page, context }) => {
      test.setTimeout(90_000);
      await startingThenServerFails(page, context, name, click, 'desktop');
    });
    test('(d) double tap = one recording session', async ({ page, context }) => {
      test.setTimeout(90_000);
      await doubleTapOneSession(page, context, name, click, true, 'real');
    });
    test('(d) two clicks in one task = one recording session', async ({ page, context }) => {
      test.setTimeout(90_000);
      await doubleTapOneSession(page, context, name, click, true, 'same-task');
    });
    test('(e) reduced motion: label, no pulse', async ({ page, context }) => {
      test.setTimeout(90_000);
      await reducedMotion(page, context, name, click);
    });
  });
}

test('fab: a tap outside the open menu while starting keeps Starting… in view', async ({ page, context }) => {
  test.setTimeout(90_000);
  await fabOutsideTapKeepsStarting(page, context, click, true, 'desktop');
});
