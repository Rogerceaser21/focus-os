/**
 * Desktop half of "Phone: tap a cut-off message pill to read the whole
 * message" (Focus OS task f5e82aab). desktop-mouse at Igor's size 1335x792.
 *
 * (g) a real mouse click on a desktop toast (long, with a description) opens
 *     nothing, and the toast's position and lifetime match base 1fe974c
 *     (numbers from tests/toast-slim.spec.ts: x 947, y 706.5, w 356, h 53.5,
 *     lifetime about 4 s).
 *
 * HERMETIC (helpers/toastReaderEnv.ts). Screenshots go to $PILL_SHOTS when set.
 */
import { expect, test } from '@playwright/test';
import {
  LONG_DESC, LONG_TITLE, boot, dismissAll, expectReaderStaysClosed, fire, lifetime, live, reader, toastBox, waitShown,
} from './helpers/toastReaderEnv';

const SHOTS = process.env.PILL_SHOTS || '';

test.use({ timezoneId: 'UTC', viewport: { width: 1335, height: 792 } });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop-mouse', 'desktop only'));

test('(g) desktop: clicking a toast opens nothing; position and lifetime match base', async ({ page, context }) => {
  await boot(page, context);
  await expect(reader(page)).toHaveAttribute('data-state', 'closed');

  // a long toast with a description, clicked with the real mouse on its text
  await fire(page, 'success', LONG_TITLE, { description: LONG_DESC, duration: 8000 });
  await waitShown(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-1335-toast-long.png` });
  const title = live(page).first().locator('[data-title]');
  const tb = (await title.boundingBox())!;
  const hit = await title.evaluate((el, pt) => {
    const top = document.elementFromPoint(pt.x, pt.y);
    return !!top && (el === top || el.contains(top));
  }, { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 });
  expect(hit).toBe(true);
  await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await expectReaderStaysClosed(page);
  // the desktop description is still shown inside the toast, as on base
  await expect(live(page).first().locator('[data-description]')).toBeVisible();
  await dismissAll(page);
  await expect(live(page)).toHaveCount(0, { timeout: 2000 });

  // the base geometry and lifetime (same message as toast-slim's desktop check)
  await fire(page, 'success', 'Task created');
  await waitShown(page);
  const b = await toastBox(page);
  console.log('G_DESKTOP_BOX', JSON.stringify(b));
  expect(Math.abs(b.x - 947)).toBeLessThanOrEqual(1);
  expect(Math.abs(b.y - 706.5)).toBeLessThanOrEqual(1);
  expect(Math.abs(b.w - 356)).toBeLessThanOrEqual(1);
  expect(Math.abs(b.h - 53.5)).toBeLessThanOrEqual(1);
  const ms = await lifetime(page);
  console.log('G_DESKTOP_LIFETIME_MS', Math.round(ms));
  expect(ms).toBeGreaterThan(3600);
  expect(ms).toBeLessThan(4800);

  // a short desktop toast clicked: nothing either
  await fire(page, 'success', 'Task created');
  await waitShown(page);
  const box = (await live(page).first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expectReaderStaysClosed(page, 300);
  await page.mouse.move(10, 10);
});
