/**
 * Hermetic set-up and shared cases for the multi-recipient Share box
 * (SendMeetingSummaryDialog + RecipientPicker). Not a *.spec.ts, so Playwright never
 * collects it. B1, 2026-12-09.
 *
 * NOTHING live: fake session (braindumpEnv), every rest/auth call answered here, and both edge
 * functions the dialog touches are route-intercepted and recorded:
 *   focusos-directory-search      -> scripted staff list (or 404 "not deployed", or 500)
 *   focusos-send-meeting-email    -> recorded, answers {success:true}
 *
 * Two spec files run the same cases: tests/desktop-share-many.spec.ts (desktop-mouse project,
 * 1335x792) and tests/share-many.spec.ts (mobile-touch project, 390x844 touch).
 */
import { expect, type BrowserContext, type Page, type Test } from '@playwright/test';
import { createCounts, installIntercepts, seedSession } from './braindumpEnv';

export const SHARE_MEETING_ID = '55555555-5555-4555-8555-555555555555';

export const STAFF = [
  { name: 'David Smith', email: 'david.smith@ais.ae', photoUrl: 'https://lh3.googleusercontent.com/probe/david=s64' },
  { name: 'Davina Cole', email: 'davina.cole@ais.ae', photoUrl: null },
  { name: 'Dave Brown', email: 'dave.brown@ais.ae', photoUrl: null },
];

export interface ShareRig {
  directoryQueries: string[];
  /** 'ok' answers STAFF filtered by the query; 'missing' answers 404 (not deployed); 'error' 500. */
  directory: 'ok' | 'missing' | 'error';
  sendBodies: any[];
}

const MEETING_ROW = () => ({
  id: SHARE_MEETING_ID,
  user_id: '11111111-1111-4111-8111-111111111111',
  title: 'Share box probe meeting',
  created_at: new Date().toISOString(),
  duration_seconds: 600,
  summary: JSON.stringify({
    overview: 'We agreed the plan.',
    outline: [{ heading: 'Decisions', points: ['Ship it.'] }],
  }),
  action_items: [],
  participants: [],
  project_id: null,
  processing_status: 'done',
  transcript_gcs_path: null,
  recording_gcs_path: null,
  share_token: null,
});

export async function bootShare(page: Page, context: BrowserContext): Promise<ShareRig> {
  const rig: ShareRig = { directoryQueries: [], directory: 'ok', sendBodies: [] };
  await seedSession(page);
  await installIntercepts(context, createCounts());

  // Registered AFTER installIntercepts, so these win. Anything else falls back to it.
  await context.route('**/rest/v1/focusos_meetings**', async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(wantsObject ? MEETING_ROW() : [MEETING_ROW()]),
    });
  });
  await context.route('**/functions/v1/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fallback();
    if (url.includes('focusos-directory-search')) {
      const q = String(req.postDataJSON()?.query ?? '');
      rig.directoryQueries.push(q);
      if (rig.directory === 'missing') return json(404, { error: 'Requested function was not found' });
      if (rig.directory === 'error') return json(500, { error: 'boom' });
      const needle = q.toLowerCase();
      return json(200, STAFF.filter((p) => p.name.toLowerCase().includes(needle) || p.email.includes(needle)));
    }
    if (url.includes('focusos-send-meeting-email')) {
      rig.sendBodies.push(req.postDataJSON());
      return json(200, { success: true });
    }
    return json(200, {});
  });
  // The staff photo must never hit the network.
  await context.route('https://lh3.googleusercontent.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/gif',
      body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
    }),
  );
  return rig;
}

/** Open the meeting page and the Share Summary dialog; returns the recipient field. */
export async function openShareDialog(page: Page) {
  await page.goto(`/meetings/${SHARE_MEETING_ID}`);
  await page.getByRole('button', { name: 'Share Summary via Email' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Share Meeting Summary')).toBeVisible({ timeout: 20_000 });
  return { dialog, field: dialog.getByRole('combobox') };
}

/** The same cases in both viewports. `touch` taps instead of clicking. */
export function shareManyCases(test: Test, opts: { touch: boolean }) {
  const press = async (loc: ReturnType<Page['locator']>) => (opts.touch ? loc.tap() : loc.click());

  test('typing "dav" shows suggestions with photo, name and email; keyboard pick makes a chip', async ({ page, context }) => {
    const rig = await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);

    // ARIA wiring
    await expect(field).toHaveAttribute('aria-autocomplete', 'list');
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    // autocomplete off + type text: no browser AutoFill pop-up over our own list (a4d39db5).
    await expect(field).toHaveAttribute('autocomplete', 'off');

    await field.click();
    await field.pressSequentially('dav');
    const options = dialog.getByRole('option');
    await expect(options).toHaveCount(3);
    await expect(field).toHaveAttribute('aria-expanded', 'true');
    await expect(options.first()).toContainText('David Smith');
    await expect(options.first()).toContainText('david.smith@ais.ae');
    await expect(options.first().locator('img')).toHaveCount(1); // photo
    await expect(options.nth(1).locator('img')).toHaveCount(0); // initials fallback
    expect(rig.directoryQueries.at(-1)).toBe('dav');

    // keyboard: down x3 then up -> second option, Enter picks it
    await field.press('ArrowDown');
    await field.press('ArrowDown');
    await field.press('ArrowDown');
    await field.press('ArrowUp');
    await expect(options.nth(0)).toHaveAttribute('aria-selected', 'false');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    const activeId = await options.nth(1).getAttribute('id');
    await expect(field).toHaveAttribute('aria-activedescendant', activeId!);
    await field.press('Enter');

    const chip = dialog.getByTestId('recipient-chip');
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText('davina.cole@ais.ae');
    await expect(field).toHaveValue('');
    await expect(dialog.getByRole('option')).toHaveCount(0);
    await expect(field).toBeFocused();

    // a person who is already a chip is not suggested again
    await field.pressSequentially('dav');
    await expect(dialog.getByRole('option')).toHaveCount(2);
    await expect(dialog.getByRole('option').filter({ hasText: 'davina.cole@ais.ae' })).toHaveCount(0);

    // Escape closes the list and leaves the dialog open
    await field.press('Escape');
    await expect(dialog.getByRole('option')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(field).toHaveAttribute('aria-expanded', 'false');
  });

  test('picking with the pointer, Backspace on an empty box removes the last chip, duplicates ignored', async ({ page, context }) => {
    await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    await field.pressSequentially('dav');
    await press(dialog.getByRole('option').filter({ hasText: 'David Smith' }));
    const chips = dialog.getByTestId('recipient-chip');
    await expect(chips).toHaveCount(1);

    // typed full address + Enter, then the same address again in other case
    await field.pressSequentially('x.y@ais.ae');
    await field.press('Enter');
    await field.pressSequentially('X.Y@AIS.ae');
    await field.press('Enter');
    await expect(chips).toHaveCount(2);

    // comma ends an address too
    await field.pressSequentially('p.q@ais.ae,');
    await expect(chips).toHaveCount(3);
    await expect(field).toHaveValue('');

    await field.press('Backspace');
    await expect(chips).toHaveCount(2);
    await expect(chips.last()).toContainText('x.y@ais.ae');

    // remove button
    await press(dialog.getByRole('button', { name: 'Remove david.smith@ais.ae' }));
    await expect(chips).toHaveCount(1);
  });

  test('paste of "a@ais.ae, b@ais.ae; c" makes 2 chips and keeps "c" for fixing; validation is on blur', async ({ page, context }) => {
    await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    await page.evaluate(() => {
      const el = document.activeElement as HTMLInputElement;
      const dt = new DataTransfer();
      dt.setData('text/plain', 'a@ais.ae, b@ais.ae; c');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    const chips = dialog.getByTestId('recipient-chip');
    await expect(chips).toHaveCount(2);
    await expect(field).toHaveValue('c');
    // typing did not flash an error on each keystroke; blur does
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await field.blur();
    await expect(dialog.getByRole('alert')).toContainText('"c" is not a valid email address');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(chips).toHaveCount(2);
  });

  test('paste of 3 addresses (newlines) makes 3 chips; one Send calls the email function once with all of them', async ({ page, context }) => {
    const rig = await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    await page.evaluate(() => {
      const el = document.activeElement as HTMLInputElement;
      const dt = new DataTransfer();
      dt.setData('text/plain', 'one@ais.ae\ntwo@ais.ae, three@ais.ae');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    const chips = dialog.getByTestId('recipient-chip');
    await expect(chips).toHaveCount(3);
    const send = dialog.getByRole('button', { name: /Send Email/ });
    await expect(send).toHaveText(/Send Email \(3\)/);
    await press(send);
    await expect(page.getByText('Meeting summary sent to 3 people')).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(rig.sendBodies).toHaveLength(1);
    expect(rig.sendBodies[0].meetingId).toBe(SHARE_MEETING_ID);
    expect(rig.sendBodies[0].recipientEmails).toEqual(['one@ais.ae', 'two@ais.ae', 'three@ais.ae']);
    expect(rig.sendBodies[0]).not.toHaveProperty('recipientEmail'); // old field only for a single address
  });

  test('Send with an address still typed in the box includes it; one address also sends the old recipientEmail field', async ({ page, context }) => {
    const rig = await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    await field.pressSequentially('solo@ais.ae');
    await press(dialog.getByRole('button', { name: 'Send Email' }));
    await expect(dialog).toHaveCount(0);
    expect(rig.sendBodies).toHaveLength(1);
    expect(rig.sendBodies[0].recipientEmails).toEqual(['solo@ais.ae']);
    expect(rig.sendBodies[0].recipientEmail).toBe('solo@ais.ae');
  });

  test('an invalid leftover blocks Send with a message and sends nothing', async ({ page, context }) => {
    const rig = await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    await field.pressSequentially('not-an-address');
    await press(dialog.getByRole('button', { name: 'Send Email' }));
    await expect(dialog.getByRole('alert')).toContainText('not a valid email address');
    expect(rig.sendBodies).toHaveLength(0);
    await expect(dialog).toBeVisible();
  });

  for (const mode of ['missing', 'error'] as const) {
    test(`directory function ${mode}: no suggestions, no error toast, typed addresses still work`, async ({ page, context }) => {
      const rig = await bootShare(page, context);
      rig.directory = mode;
      const { dialog, field } = await openShareDialog(page);
      await field.click();
      await field.pressSequentially('dav');
      await expect.poll(() => rig.directoryQueries.length).toBeGreaterThan(0); // it did ask
      await page.waitForTimeout(400);
      await expect(dialog.getByRole('option')).toHaveCount(0);
      await expect(field).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expect(dialog.getByRole('alert')).toHaveCount(0);

      await field.fill('');
      await field.pressSequentially('typed.one@ais.ae');
      await field.press('Enter');
      await field.pressSequentially('typed.two@example.com,');
      await expect(dialog.getByTestId('recipient-chip')).toHaveCount(2);
      await press(dialog.getByRole('button', { name: /Send Email/ }));
      await expect(dialog).toHaveCount(0);
      expect(rig.sendBodies).toHaveLength(1);
      expect(rig.sendBodies[0].recipientEmails).toEqual(['typed.one@ais.ae', 'typed.two@example.com']);
    });
  }

  test('the 26th address is refused with a message (limit 25)', async ({ page, context }) => {
    await bootShare(page, context);
    const { dialog, field } = await openShareDialog(page);
    await field.click();
    const list = Array.from({ length: 26 }, (_, i) => `u${i}@ais.ae`).join(', ');
    await page.evaluate((text) => {
      const el = document.activeElement as HTMLInputElement;
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, list);
    await expect(dialog.getByTestId('recipient-chip')).toHaveCount(25);
    await expect(dialog.getByRole('alert')).toContainText('At most 25');
  });
}
