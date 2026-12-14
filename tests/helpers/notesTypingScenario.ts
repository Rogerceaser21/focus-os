/**
 * Notes sheet typing scenarios (Focus OS task a51335b0), shared by
 * tests/meeting-notes-typing.spec.ts (mobile-touch, 390x844) and
 * tests/desktop-meeting-notes-typing.spec.ts (desktop-mouse, 1335x792). Not a *.spec.ts.
 *
 * The notes box types into the sheet's own state and saves to the recorder session
 * 400 ms after the last keystroke, or at once on close / Stop / page hidden / pagehide.
 * Every flush-trigger check fires the trigger and reads the stored record in the SAME
 * page.evaluate, and asserts the trigger came under 100 ms after the last input event,
 * so the 400 ms debounce can never be what saved the text.
 *
 * HERMETIC: getUserMedia stubbed (an oscillator stream, never the real microphone),
 * seeded session, edge functions stubbed (meetingRecorderEnv), focusos_meetings and
 * focusos_tasks faked (meetingNotesEnv).
 */
import {
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  type PlaywrightWorkerOptions,
  type TestType,
} from '@playwright/test';
import { MEETING_ID, RECORDS_KEY, SESSION_ID, bootRig, readRecords, type RecorderRig } from './meetingRecorderEnv';
import { stubCalendar } from './quickRecordEnv';
import { installNotesRig, type NotesRig } from './meetingNotesEnv';

export type Click = (page: Page, target: Locator) => Promise<void>;

export const RECORDER_MODULE = '/src/lib/meetingRecorder.ts';

/** Boot the rig with a stubbed microphone and an in-page input clock. */
export async function bootTyping(page: Page, context: BrowserContext): Promise<{ rec: RecorderRig; notes: NotesRig }> {
  try {
    await context.grantPermissions(['microphone']);
  } catch {
    /* engine without the permission: the stub below answers anyway */
  }
  await page.addInitScript(() => {
    (MediaDevices.prototype as any).getUserMedia = async function () {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const dest = ctx.createMediaStreamDestination();
      osc.connect(dest);
      osc.start();
      return dest.stream;
    };
    const T: any = ((window as any).__typing = { lastInput: 0, notifs: 0 });
    (window as any).__recorderModule = (mod: string) => {
      const hit = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .find((n) => new URL(n).pathname === mod);
      return import(/* @vite-ignore */ hit ?? mod);
    };
    document.addEventListener('input', () => { T.lastInput = performance.now(); }, { capture: true });
    const origFetch = window.fetch.bind(window);
    window.fetch = (input: any, init?: any) => {
      const u = typeof input === 'string' ? input : input?.url || '';
      if (u.includes('focusos-process-meeting')) T.processAt ??= performance.now();
      return origFetch(input, init);
    };
  });
  const rec = await bootRig(page, context, { tuning: { flushMs: 1500, backoffMs: 200 } });
  await stubCalendar(context, { events: [] });
  const notes = await installNotesRig(context);
  return { rec, notes };
}

/** One tap on Home's Record Meeting, then the pill's pencil opens the sheet. */
export async function startAndOpenSheet(page: Page, click: Click) {
  await page.goto('/home');
  const btn = page.getByTestId('home-record-meeting');
  await expect(btn).toBeVisible({ timeout: 30_000 });
  await click(page, btn);
  await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording', { timeout: 15_000 });
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
  await openSheet(page, click);
  // The test reaches the app's own recorder module (same URL = same instance).
  const live = await page.evaluate(async (mod) => {
    const m: any = await (window as any).__recorderModule(mod);
    const T: any = (window as any).__typing;
    if (!T.subscribed) {
      m.subscribe(() => { T.notifs++; });
      T.subscribed = true;
    }
    return { phase: m.getSnapshot().phase, sessionId: m.getSnapshot().sessionId };
  }, RECORDER_MODULE);
  expect(live).toEqual({ phase: 'recording', sessionId: SESSION_ID });
}

export async function openSheet(page: Page, click: Click) {
  await click(page, page.getByTestId('recording-pill-notes'));
  await expect(page.getByTestId('meeting-notes-sheet')).toBeVisible();
  await page.waitForTimeout(450); // in keyframe
}

export async function focusNotes(page: Page, click: Click) {
  await click(page, page.getByTestId('meeting-notes-text'));
  await expect(page.getByTestId('meeting-notes-text')).toBeFocused();
}

/** Fire `trigger` in the page and read the stored session record in the same task. */
async function triggerAndRead(page: Page, trigger: 'done' | 'escape' | 'stop' | 'hidden' | 'pagehide') {
  return page.evaluate(
    async ({ trigger, key, sid, mod }) => {
      const m: any = await (window as any).__recorderModule(mod);
      const T: any = (window as any).__typing;
      const t = performance.now();
      const gap = t - T.lastInput;
      if (trigger === 'done') {
        (document.querySelector('[data-testid="meeting-notes-done"]') as HTMLElement).click();
      } else if (trigger === 'escape') {
        const target = document.activeElement ?? document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      } else if (trigger === 'stop') {
        m.stop(); // what the pill's and the banner's Stop call
      } else if (trigger === 'hidden') {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        delete (document as any).visibilityState;
      } else {
        window.dispatchEvent(new Event('pagehide'));
      }
      const rec = JSON.parse(localStorage.getItem(key) || '{}')[sid] ?? null;
      const details = m.getSessionDetails(sid);
      return { gap, storedNotes: rec?.notes ?? null, liveNotes: details?.notes ?? null, title: rec?.title ?? null };
    },
    { trigger, key: RECORDS_KEY, sid: SESSION_ID, mod: RECORDER_MODULE },
  );
}

/** Type `text` fast, fire the trigger within 100 ms, prove it reached the session at once. */
export async function typeThenTrigger(
  page: Page,
  text: string,
  trigger: 'done' | 'escape' | 'stop' | 'hidden' | 'pagehide',
  expectedAll: string,
) {
  await page.keyboard.type(text);
  const r = await triggerAndRead(page, trigger);
  expect(r.gap, `the ${trigger} trigger must come under 100 ms after the last keystroke`).toBeLessThan(100);
  expect(r.storedNotes, `${trigger}: stored session record (localStorage)`).toBe(expectedAll);
  expect(r.liveNotes, `${trigger}: live session details`).toBe(expectedAll);
  return r;
}

/** Stop from the pill (the sheet must be closed) and wait for the saved meeting. */
export async function stopFromPillAndExpectNotes(page: Page, click: Click, rec: RecorderRig, notes: NotesRig, expected: string) {
  await click(page, page.getByTestId('recording-pill-stop'));
  await expectFinalNotes(rec, notes, expected);
}

export async function expectFinalNotes(rec: RecorderRig, notes: NotesRig, expected: string) {
  await expect.poll(() => rec.processBodies.length, { timeout: 25_000 }).toBe(1);
  expect(rec.processBodies[0].notes, 'process-meeting body notes').toBe(expected);
  await expect.poll(() => notes.meetingPatches.length, { timeout: 10_000 }).toBe(1);
  expect(notes.meetingPatches[0]).toEqual({ id: MEETING_ID, body: { notes: expected }, status: 204 });
}

export const storedNotes = async (page: Page) => (await readRecords(page))[SESSION_ID]?.notes ?? null;

export const notifs = (page: Page) => page.evaluate(() => (window as any).__typing.notifs as number);

/* ── the suite, registered by both spec files ─────────────────────────────── */


type T = TestType<PlaywrightTestArgs & PlaywrightTestOptions, PlaywrightWorkerArgs & PlaywrightWorkerOptions>;

const A = 'Attendance Quest launches week 3';
const B = '\nCarol: marking guide by Thursday';
const C = '\nAsk Hayden about seats';

export function notesTypingSuite(test: T, click: Click) {
  test('sheet closed (Done, then Escape) right after typing: every character is in the session at once and in the saved meeting', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { rec, notes } = await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await typeThenTrigger(page, A, 'done', A);
    await expect(page.getByTestId('meeting-notes-sheet')).toHaveCount(0);

    await openSheet(page, click);
    await expect(page.getByTestId('meeting-notes-text')).toHaveValue(A);
    await expect(page.getByTestId('meeting-notes-saved')).toHaveText('Saved');
    await focusNotes(page, click);
    await page.keyboard.press('End');
    await typeThenTrigger(page, B, 'escape', A + B);
    await expect(page.getByTestId('meeting-notes-sheet')).toHaveCount(0);
    await expect(page.getByTestId('recording-pill')).toHaveAttribute('data-phase', 'recording');

    await stopFromPillAndExpectNotes(page, click, rec, notes, A + B);
  });

  test('Stop right after typing (sheet still open): name and notes reach the session at once and the saved meeting', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { rec, notes } = await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    const name = page.getByTestId('meeting-notes-name');
    await click(page, name);
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Budget review');
    await focusNotes(page, click);
    const r = await typeThenTrigger(page, A + B, 'stop', A + B);
    expect(r.title, 'the name typed just before is saved with it').toBe('Budget review');
    await expectFinalNotes(rec, notes, A + B);
    expect(rec.processBodies[0].title).toBe('Budget review');
  });

  test('typing while the save uploads (sheet open after Stop) reaches the saved meeting: flushed before the final save', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { rec, notes } = await bootTyping(page, context);
    // Uploads wait behind a gate once Stop is pressed (registered last, so it wins).
    let held = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let heldUploads = 0;
    await context.route('**/functions/v1/focusos-upload-audio-chunk', async (route) => {
      if (held) {
        heldUploads++;
        await gate;
      }
      return route.fallback();
    });
    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await page.keyboard.type(A);
    held = true;
    const r = await triggerAndRead(page, 'stop');
    expect(r.storedNotes).toBe(A);
    await expect(page.getByTestId('meeting-notes-status')).toHaveText('Saving the recording');
    await expect.poll(() => heldUploads, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.keyboard.type(B);
    release();
    await expectFinalNotes(rec, notes, A + B);
    const gap = await page.evaluate(() => {
      const T: any = (window as any).__typing;
      return T.processAt - T.lastInput;
    });
    expect(gap, 'the final save came before the 400 ms pause could have saved the text').toBeLessThan(400);
  });

  test('typing after the upload, while the final save reads the session and runs process-meeting, reaches the meeting row; Saved only when stored; a late name says Not saved', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { rec, notes } = await bootTyping(page, context);
    // Registered last, so these gates win: the final save's status read, then process-meeting.
    let holdRead = false;
    let heldReads = 0;
    let releaseRead!: () => void;
    const readGate = new Promise<void>((r) => { releaseRead = r; });
    await context.route('**/rest/v1/focusos_recording_sessions*', async (route) => {
      if (holdRead && route.request().method() === 'GET') {
        heldReads++;
        await readGate;
      }
      return route.fallback();
    });
    let heldProcess = 0;
    let releaseProcess!: () => void;
    const processGate = new Promise<void>((r) => { releaseProcess = r; });
    await context.route('**/functions/v1/focusos-process-meeting', async (route) => {
      heldProcess++;
      await processGate;
      return route.fallback();
    });
    const live = () =>
      page.evaluate(async ({ mod, sid }) => {
        const m: any = await (window as any).__recorderModule(mod);
        return m.getSessionDetails(sid)?.notes ?? null;
      }, { mod: RECORDER_MODULE, sid: SESSION_ID });
    const label = page.getByTestId('meeting-notes-saved');

    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await page.keyboard.type(A);
    holdRead = true;
    await triggerAndRead(page, 'stop');
    await expect.poll(() => heldReads, { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.getByTestId('meeting-notes-status')).toHaveText('Saving the recording');

    // 1. During the status read: the pause saves it into the finishing session.
    await page.keyboard.type(B);
    await expect(label).toHaveText('Saving...');
    await expect(label).toHaveText('Saved', { timeout: 3000 });
    expect(await live(), 'status read: the session holds every character').toBe(A + B);
    expect(await storedNotes(page)).toBe(A + B);

    // 2. During process-meeting: notes still land (they go to the row after it answers).
    releaseRead();
    await expect.poll(() => heldProcess, { timeout: 15_000 }).toBe(1);
    await page.keyboard.type(C);
    await expect(label).toHaveText('Saved', { timeout: 3000 });
    expect(await live(), 'process-meeting running: the session holds every character').toBe(A + B + C);

    // 3. A name typed after process-meeting was sent cannot reach the meeting: the label says so.
    const name = page.getByTestId('meeting-notes-name');
    await click(page, name);
    await name.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
    await page.keyboard.type(' late');
    await expect(label).toHaveText('Not saved', { timeout: 3000 });

    // 3b. Notes saved after that do not flip it to Saved: the name box still differs.
    const box = page.getByTestId('meeting-notes-text');
    const toEnd = () => box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await focusNotes(page, click);
    await toEnd();
    await page.keyboard.type('x');
    await expect.poll(() => live(), { timeout: 3000 }).toBe(A + B + C + 'x');
    await page.waitForTimeout(150);
    await expect(label).toHaveText('Not saved');

    // 4. Text typed in the last moment before process-meeting answers (inside the pause).
    await toEnd();
    await page.keyboard.type('!');
    releaseProcess();
    await expect.poll(() => rec.processBodies.length, { timeout: 20_000 }).toBe(1);
    expect(rec.processBodies[0].notes, 'the request carries what was typed before it was sent').toBe(A + B);
    expect(rec.processBodies[0].title, 'the late name is not in the meeting').not.toContain(' late');
    await expect.poll(() => notes.meetingPatches.length, { timeout: 10_000 }).toBe(1);
    expect(notes.meetingPatches[0]).toEqual({ id: MEETING_ID, body: { notes: A + B + C + 'x!' }, status: 204 });
    await expect(page.getByTestId('meeting-notes-sheet')).toHaveCount(0);
    expect(await storedNotes(page), 'no record left behind after the save').toBeNull();
  });

  test('page hidden, then pagehide, right after typing: each saves at once; nothing is lost at Stop', async ({ page, context }) => {
    test.setTimeout(120_000);
    const { rec, notes } = await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await typeThenTrigger(page, A, 'hidden', A);
    await expect(page.getByTestId('meeting-notes-saved')).toHaveText('Saved');
    await typeThenTrigger(page, B, 'pagehide', A + B);
    await page.keyboard.type(C);
    await click(page, page.getByTestId('meeting-notes-done'));
    await expect(page.getByTestId('meeting-notes-sheet')).toHaveCount(0);
    await stopFromPillAndExpectNotes(page, click, rec, notes, A + B + C);
  });

  test('a reload mid-typing keeps everything typed (debounced part, then the part pagehide saves)', async ({ page, context }) => {
    test.setTimeout(120_000);
    await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await page.keyboard.type(A);
    await expect.poll(() => storedNotes(page), { timeout: 3000 }).toBe(A);
    await page.keyboard.type(B);
    await page.reload();
    await expect(page.getByTestId('home-record-meeting')).toBeVisible({ timeout: 30_000 });
    const after = await storedNotes(page);
    expect(after!.startsWith(A), 'nothing older than the last flush is lost').toBe(true);
    expect(after, 'the reload (pagehide) saved the rest').toBe(A + B);
  });

  test('typing wakes no recorder subscriber between saves; one notification per save; Saving... until saved', async ({ page, context }) => {
    test.setTimeout(120_000);
    await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    await focusNotes(page, click);
    await page.waitForTimeout(300);
    const n0 = await notifs(page);
    await page.keyboard.type('Twenty one characters', { delay: 40 });
    const n1 = await notifs(page);
    await expect(page.getByTestId('meeting-notes-saved')).toHaveText('Saving...');
    expect(n1 - n0, 'no recorder notification while typing (21 keystrokes)').toBe(0);
    expect(await storedNotes(page), 'not saved yet: the pause has not passed').toBeFalsy();
    await expect(page.getByTestId('meeting-notes-saved')).toHaveText('Saved', { timeout: 3000 });
    expect(await storedNotes(page)).toBe('Twenty one characters');
    const n2 = await notifs(page);
    expect(n2 - n1, 'one notification for the one save').toBe(1);
  });

  test('notes box line height is close to the font size (caret the size of the letters), 16 px font kept', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootTyping(page, context);
    await startAndOpenSheet(page, click);
    const m = await page.getByTestId('meeting-notes-text').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { font: parseFloat(cs.fontSize), line: parseFloat(cs.lineHeight) };
    });
    expect(m.font).toBe(16);
    expect(m.line).toBeLessThanOrEqual(m.font * 1.35);
    expect(m.line).toBeGreaterThanOrEqual(m.font * 1.2);
  });
}
