/**
 * Meeting notes while recording (Focus OS task 8e67e8e5, 2026-12-12).
 *  A: the recording pill's pencil opens a Name + Notes sheet over the current page;
 *     notes ride the recorder session (localStorage) and land on the meeting row.
 *  B: tasks added through + Add Task while recording join the meeting.
 *
 * HERMETIC: fake microphone, seeded session, edge functions stubbed
 * (meetingRecorderEnv), focusos_meetings / focusos_tasks faked (meetingNotesEnv).
 * Runs in BOTH projects with /Users/igor/wt/overnight-cfg/pw-notes.config.ts
 * (390x844 touch, 1335x792 mouse). Under the repo config it runs in mobile-touch only.
 *
 * Cannot prove: a real microphone, iOS Safari, the iPhone native recorder, the live
 * notes column (migration not applied), or the real Gemini summary.
 */
import { test, expect, type Page, type Locator } from '@playwright/test';
import { FAKE_MIC_ARGS, MEETING_ID, SESSION_ID, bootRig, parseTimer, readRecords, spaGo } from './helpers/meetingRecorderEnv';
import { mouseClick, touchTap } from './helpers/pillScenario';
import { stubCalendar } from './helpers/quickRecordEnv';
import { installNotesRig, SHOTS } from './helpers/meetingNotesEnv';

test.use({
  timezoneId: 'Asia/Dubai',
  permissions: ['microphone'],
  launchOptions: { args: FAKE_MIC_ARGS },
});

const isDesktop = () => test.info().project.name.includes('desktop');
const tag = () => (isDesktop() ? 'desktop' : 'phone');
const click = (page: Page, target: Locator) => (isDesktop() ? mouseClick(page, target) : touchTap(page, target));

const NOTES = 'Attendance Quest: launch week 3\nCarol wants a marking guide draft by Thursday\nAsk Hayden about Copilot seats';

async function boot(page: Page, context: any) {
  const rec = await bootRig(page, context, { tuning: { flushMs: 1500, backoffMs: 200 } });
  await stubCalendar(context, { events: [] });
  const notes = await installNotesRig(context);
  return { rec, notes };
}

/** One tap on Home's Record Meeting; the pill (with its pencil) shows. */
async function startOnHome(page: Page) {
  await page.goto('/home');
  const btn = page.getByTestId('home-record-meeting');
  await expect(btn).toBeVisible({ timeout: 30_000 });
  await click(page, btn);
  const pill = page.getByTestId('recording-pill');
  await expect(pill).toHaveAttribute('data-phase', 'recording', { timeout: 15_000 });
  // Marker only this build has.
  await expect(page.getByTestId('recording-pill-notes')).toBeVisible();
  // "Recording started" toast clears before taps near the bottom.
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
}

const sheet = (page: Page) => page.getByTestId('meeting-notes-sheet');

async function openSheet(page: Page) {
  await click(page, page.getByTestId('recording-pill-notes'));
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(450); // in keyframe
}

async function closeWithDone(page: Page) {
  await click(page, page.getByTestId('meeting-notes-done'));
  await expect(sheet(page)).toHaveCount(0);
}

const liveRecord = async (page: Page) => (await readRecords(page))[SESSION_ID];

test('pencil opens Name + Notes over the page; recording keeps running; text survives close, reopen and a reload', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { rec } = await boot(page, context);
  await startOnHome(page);
  await page.screenshot({ path: `${SHOTS}/${tag()}-1-pill-with-pencil.png` });

  // 44 px tap target on the pencil (visual 32 px + the ::before ring).
  const hit = await page.getByTestId('recording-pill-notes').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const b = getComputedStyle(el, '::before');
    return { w: r.width + 2 * Math.abs(parseFloat(b.left)), h: r.height + 2 * Math.abs(parseFloat(b.top)) };
  });
  expect(hit.w).toBeGreaterThanOrEqual(44);
  expect(hit.h).toBeGreaterThanOrEqual(44);

  // Pill inside the viewport with the pencil added.
  const box = await page.getByTestId('recording-pill').boundingBox();
  const vw = page.viewportSize()!.width;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vw);

  const url = page.url();
  await openSheet(page);
  expect(page.url(), 'no navigation').toBe(url);
  await expect(page.getByTestId('meeting-notes-status')).toHaveText('Recording');
  const t1 = parseTimer(await page.getByTestId('meeting-notes-time').innerText());

  const name = page.getByTestId('meeting-notes-name');
  await name.fill('Grade 10 planning with Carol');
  await page.getByTestId('meeting-notes-text').fill(NOTES);
  await expect(page.getByTestId('meeting-notes-saved')).toHaveText('Saved', { timeout: 3000 });
  await page.waitForTimeout(1600);
  const t2 = parseTimer(await page.getByTestId('meeting-notes-time').innerText());
  expect(t2, 'timer advances while the sheet is open').toBeGreaterThan(t1);
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');
  await page.screenshot({ path: `${SHOTS}/${tag()}-2-sheet-open-with-text.png` });

  // Stored in the session mirror at once.
  const r1 = await liveRecord(page);
  expect(r1.title).toBe('Grade 10 planning with Carol');
  expect(r1.notes).toBe(NOTES);

  await closeWithDone(page);
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');
  expect(rec.processBodies.length, 'closing the sheet saves nothing early').toBe(0);

  // Escape / dim close too, and the text is still there on reopen.
  await openSheet(page);
  await expect(page.getByTestId('meeting-notes-name')).toHaveValue('Grade 10 planning with Carol');
  await expect(page.getByTestId('meeting-notes-text')).toHaveValue(NOTES);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');

  // A reload (or crash) keeps name + notes in the session record.
  await page.reload();
  await expect(page.getByTestId('home-record-meeting')).toBeVisible({ timeout: 30_000 });
  const r2 = await liveRecord(page);
  expect(r2.title).toBe('Grade 10 planning with Carol');
  expect(r2.notes).toBe(NOTES);
});

test('phone: drag the handle down closes the sheet, recording keeps going', async ({ page, context }) => {
  test.skip(isDesktop(), 'the drag handle is the phone bottom sheet only');
  test.setTimeout(90_000);
  await boot(page, context);
  await startOnHome(page);
  await openSheet(page);
  const handle = page.locator('[data-notes-handle]');
  const b = (await handle.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  // Pointer drag (the handle listens to pointer events, touch-action none).
  await handle.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true, button: 0 });
  for (let i = 1; i <= 8; i++) {
    await handle.dispatchEvent('pointermove', { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y + i * 25, isPrimary: true });
  }
  await handle.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y + 200, isPrimary: true });
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');
  // Paused pill with the pencil still fits.
  await touchTap(page, page.getByTestId('recording-pill-pause'));
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'paused');
  await expect(page.getByTestId('recording-pill-notes')).toBeVisible();
  const box = (await page.getByTestId('recording-pill').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: `${SHOTS}/phone-5-pill-paused.png` });
});

test('Stop saves title + notes to the meeting row', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { rec, notes } = await boot(page, context);
  await startOnHome(page);
  await openSheet(page);
  await page.getByTestId('meeting-notes-name').fill('Budget review');
  await page.getByTestId('meeting-notes-text').fill(NOTES);
  await closeWithDone(page);
  await page.waitForTimeout(2000);
  await click(page, page.getByTestId('recording-pill-stop'));
  await expect.poll(() => rec.processBodies.length, { timeout: 20_000 }).toBe(1);
  expect(rec.processBodies[0].title).toBe('Budget review');
  expect(rec.processBodies[0].notes).toBe(NOTES);
  await expect.poll(() => notes.meetingPatches.length, { timeout: 10_000 }).toBe(1);
  expect(notes.meetingPatches[0]).toEqual({ id: MEETING_ID, body: { notes: NOTES }, status: 204 });
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
});

test('notes column not live: write refused (42703), no error toast, meeting saved, notes kept locally and shown', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { rec, notes } = await boot(page, context);
  notes.missingColumn = true;
  await startOnHome(page);
  await openSheet(page);
  await page.getByTestId('meeting-notes-text').fill(NOTES);
  await closeWithDone(page);
  await page.waitForTimeout(2000);
  await click(page, page.getByTestId('recording-pill-stop'));
  await expect.poll(() => rec.processBodies.length, { timeout: 20_000 }).toBe(1);
  await expect.poll(() => notes.meetingPatches.length, { timeout: 10_000 }).toBe(1);
  expect(notes.meetingPatches[0].status).toBe(400);
  await page.waitForTimeout(800);
  await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0);
  await expect(page.getByText('Meeting saved. Transcribing now.')).toBeVisible();
  const local = await page.evaluate(() => JSON.parse(localStorage.getItem('focusos-meeting-notes-local') || '{}'));
  expect(local[MEETING_ID]?.notes).toBe(NOTES);

  // The meeting page still shows them (row has no notes key: column missing).
  await spaGo(page, `/meetings/${MEETING_ID}`);
  await expect(page.getByTestId('meeting-your-notes-text')).toHaveValue(NOTES, { timeout: 20_000 });
});

test('a task added while recording joins the meeting once its row exists', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { rec, notes } = await boot(page, context);
  await startOnHome(page);
  await spaGo(page, '/app?view=today');
  const add = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
  await expect(add).toBeVisible({ timeout: 25_000 });
  await add.click();
  await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
  await expect(page.getByTestId('add-task-meeting-link')).toHaveText('Will be linked to the meeting');
  await page.waitForTimeout(600); // panel in-animation
  await page.screenshot({ path: `${SHOTS}/${tag()}-4-add-task-caption.png` });
  await page.locator('#title').fill('Draft marking guide for Carol');
  await page.getByRole('button', { name: 'Create Task' }).click();
  await expect.poll(() => notes.tasks.size, { timeout: 15_000 }).toBe(1);
  const taskId = [...notes.tasks.keys()][0];
  await expect(page.locator('#title:visible')).toHaveCount(0, { timeout: 10_000 });
  // Remembered in the session until the row exists; nothing linked yet.
  await expect.poll(async () => (await liveRecord(page))?.taskIds, { timeout: 5000 }).toEqual([taskId]);
  expect(notes.taskLinks.length).toBe(0);
  expect(notes.tasks.get(taskId)!.meeting_id ?? null).toBeNull();

  await page.waitForTimeout(1500);
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
  await click(page, page.getByTestId('recording-pill-stop'));
  await expect.poll(() => rec.processBodies.length, { timeout: 20_000 }).toBe(1);
  await expect.poll(() => notes.taskLinks.length, { timeout: 10_000 }).toBe(1);
  expect(notes.taskLinks[0]).toMatchObject({ ids: [taskId], meetingId: MEETING_ID });
  expect(notes.taskLinks[0].url).toContain('meeting_id=is.null');
  expect(notes.tasks.get(taskId)!.meeting_id).toBe(MEETING_ID);
  // No meeting row was created early, and no notes write without notes.
  expect(rec.processBodies[0].notes).toBeUndefined();
  expect(notes.meetingPatches.length).toBe(0);
});

test('a task whose save lands just after Stop still joins the meeting', async ({ page, context }) => {
  test.setTimeout(120_000);
  const { rec, notes } = await boot(page, context);
  await startOnHome(page);
  await spaGo(page, '/app?view=today');
  const add = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
  await expect(add).toBeVisible({ timeout: 25_000 });
  await add.click();
  await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
  await page.locator('#title').fill('Email Hayden about Copilot seats');
  notes.taskInsertDelayMs = 5000;
  await page.getByRole('button', { name: 'Create Task' }).click();
  await page.waitForTimeout(300);
  // Stop while the insert is still in flight (the panel may cover the pill).
  await page.getByTestId('recording-pill-stop').dispatchEvent('click');
  await expect.poll(() => rec.processBodies.length, { timeout: 20_000 }).toBe(1);
  expect(notes.tasks.size, 'insert still in flight when the row was created').toBe(0);
  await expect.poll(() => notes.tasks.size, { timeout: 15_000 }).toBe(1);
  const taskId = [...notes.tasks.keys()][0];
  await expect.poll(() => notes.tasks.get(taskId)!.meeting_id, { timeout: 10_000 }).toBe(MEETING_ID);
});

test('a task added outside a recording is not linked and shows no caption', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { notes } = await boot(page, context);
  await page.goto('/app?view=today');
  const add = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
  await expect(add).toBeVisible({ timeout: 25_000 });
  await add.click();
  await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
  await expect(page.getByTestId('add-task-meeting-link')).toHaveCount(0);
  await page.locator('#title').fill('Plain task');
  await page.getByRole('button', { name: 'Create Task' }).click();
  await expect.poll(() => notes.tasks.size, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(1000);
  expect(notes.taskLinks.length).toBe(0);
});

test('meeting page: Your notes card (edit autosaves) and the linked tasks', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { notes } = await boot(page, context);
  notes.rowNotes = NOTES;
  for (const [i, title] of ['Draft marking guide for Carol', 'Email Hayden about Copilot seats'].entries()) {
    const id = `77777777-0000-4000-8000-00000000000${i}`;
    notes.tasks.set(id, { id, title, status: 'todo', priority: 'medium', meeting_id: MEETING_ID, created_at: new Date().toISOString(), images: [] });
  }
  await page.goto(`/meetings/${MEETING_ID}`);
  const card = page.getByTestId('meeting-your-notes');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('meeting-your-notes-text')).toHaveValue(NOTES);
  await expect(page.getByText('Draft marking guide for Carol').locator('visible=true').first()).toBeVisible();
  await expect(page.getByText('Email Hayden about Copilot seats').locator('visible=true').first()).toBeVisible();
  await expect(page.getByText(/Action Items \(2\)/)).toBeVisible();
  // Notes card sits above the summary.
  const nb = (await card.boundingBox())!;
  const sb = (await page.locator('[data-meetings-tour-step="overview"]').boundingBox())!;
  expect(nb.y).toBeLessThan(sb.y);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${tag()}-3-meeting-page.png`, fullPage: false });
  await page.getByText(/Action Items \(2\)/).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${tag()}-3b-meeting-page-linked-tasks.png`, fullPage: false });
  await page.evaluate(() => window.scrollTo(0, 0));

  // Edit in place: autosave writes the row.
  const ta = page.getByTestId('meeting-your-notes-text');
  await ta.fill(NOTES + '\nFollow up Monday');
  await expect(page.getByTestId('meeting-your-notes-status')).toHaveText('Saved', { timeout: 5000 });
  expect(notes.meetingPatches.at(-1)).toEqual({ id: MEETING_ID, body: { notes: NOTES + '\nFollow up Monday' }, status: 204 });

  // Emptied while editing: the card stays while focused.
  await ta.fill('');
  await expect(card).toBeVisible();
});

test('meeting page: empty notes -> no Your notes card', async ({ page, context }) => {
  test.setTimeout(90_000);
  const { notes } = await boot(page, context);
  notes.rowNotes = null;
  await page.goto(`/meetings/${MEETING_ID}`);
  await expect(page.getByText('Grade 10 planning with Carol')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Agreed to launch Attendance Quest/)).toBeVisible();
  await expect(page.getByTestId('meeting-your-notes')).toHaveCount(0);
});

test('Meetings edit card shows the same Notes field while recording', async ({ page, context }) => {
  test.setTimeout(90_000);
  await boot(page, context);
  await startOnHome(page);
  await openSheet(page);
  await page.getByTestId('meeting-notes-text').fill(NOTES);
  await closeWithDone(page);
  await click(page, page.getByTestId('recording-pill-open'));
  await expect(page).toHaveURL(/\/meetings$/);
  const field = page.getByTestId('meeting-details-notes');
  await expect(field).toHaveValue(NOTES);
  await field.fill('Changed on the Meetings card');
  expect((await liveRecord(page)).notes).toBe('Changed on the Meetings card');
});

test('the sheet never reopens by itself after leaving through /meetings', async ({ page, context }) => {
  test.setTimeout(90_000);
  await boot(page, context);
  await startOnHome(page);
  await openSheet(page);
  await spaGo(page, '/meetings');
  await expect(sheet(page)).toHaveCount(0);
  await spaGo(page, '/home');
  await expect(page.getByTestId('recording-pill')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800);
  await expect(sheet(page)).toHaveCount(0);
});
