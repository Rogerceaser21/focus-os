/**
 * Combined check after merging the Today day stepper (ccc01b50) and the tap-to-read
 * message pill (f5e82aab): on the phone, Undo inside the "Moved N tasks to today" pill
 * still undoes, and neither Undo nor a tap on that short pill opens the reader.
 * Hermetic rig from tests/helpers/todayStepperEnv.ts (fixed clock, mocked backend).
 */
import { test, expect } from '@playwright/test';
import { bootStepperRig, openTodayList, step, stepper, dayText, BRING_IDS, isPhone } from './helpers/todayStepperEnv';

test.use({ viewport: { width: 390, height: 844 } });

test('phone: Undo in the Bring pill undoes and opens no reader', async ({ page, context }) => {
  test.skip(!isPhone(), 'phone only (the reader exists below 768 px)');
  test.setTimeout(90_000);
  const server = await bootStepperRig(page, context);
  await openTodayList(page);
  await step(page, 'prev');
  await expect(dayText(page)).toHaveText('Sun 13 Dec');
  await stepper(page).getByTestId('today-bring').tap();
  await expect.poll(() => server.patches.length).toBe(BRING_IDS.length);

  const pill = page.locator('[data-sonner-toast]', { hasText: /Moved \d+ tasks? to today/ }).first();
  await expect(pill).toBeVisible();
  const reader = page.getByTestId('toast-reader');

  // A tap on the short pill's text opens nothing.
  await pill.locator('[data-title]').tap();
  await page.waitForTimeout(400);
  await expect(reader).toHaveAttribute('data-state', 'closed');

  // Undo is still a working action button and opens no reader.
  const before = server.patches.length;
  await pill.locator('[data-button]', { hasText: 'Undo' }).tap();
  await expect.poll(() => server.patches.length).toBe(before + BRING_IDS.length);
  await page.waitForTimeout(400);
  await expect(reader).toHaveAttribute('data-state', 'closed');
  await expect(stepper(page).getByTestId('today-bring')).toHaveText('Bring 3 open tasks to today');
});
