/**
 * Hermetic rig + shared cases for "Add Task never loses typed text" (task A1, 2026-12-09).
 * Used by tests/desktop-add-task-never-lost.spec.ts (desktop-mouse, 1335x792) and
 * tests/add-task-never-lost.spec.ts (mobile-touch, 390 touch). Not a *.spec.ts.
 *
 * Backend: the seeded session + read intercepts of braindumpEnv, plus a fake focusos_tasks
 * INSERT endpoint with its own row store keyed by id, so "saved exactly once" is the store
 * size. A repeat insert of an id already stored answers like PostgREST does on the primary
 * key: HTTP 409 {code:'23505'}. An insert that carries no id (today's code) gets a fresh one.
 *
 * Insert modes:
 *   ok            store the row and answer it (201, object for .single())
 *   hang          never answer (the request is left hanging until the page gives up)
 *   writeThenDrop store the row, then drop the connection (the reply is lost)
 *   abort         drop the connection without storing (no network)
 * `script` holds modes used once each, in order, before `mode` applies.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { baseTaskRow, createCounts, installIntercepts, seedSession } from './braindumpEnv';

export type InsertMode = 'ok' | 'hang' | 'writeThenDrop' | 'abort';

export interface TaskServer {
  rows: Map<string, Record<string, unknown>>;
  posts: { id: string; mode: InsertMode; reply: string; at: number }[];
  mode: InsertMode;
  script: InsertMode[];
}

export interface Timing { timeoutMs?: number; delaysMs?: number[] }

export async function bootAddTaskRig(page: Page, context: BrowserContext, timing?: Timing): Promise<TaskServer> {
  const server: TaskServer = { rows: new Map(), posts: [], mode: 'ok', script: [] };
  await seedSession(page);
  if (timing) {
    await page.addInitScript((t) => { (window as any).__focusosAddTaskTiming = t; }, timing);
  }
  // Counts every 'online' event the page receives (case c checks the browser sent one).
  await page.addInitScript(() => {
    (window as any).__onlineEvents = 0;
    window.addEventListener('online', () => { (window as any).__onlineEvents += 1; });
  });
  await installIntercepts(context, createCounts());

  let fresh = 0;
  // Registered AFTER installIntercepts, so it wins for focusos_tasks writes.
  await context.route('**/rest/v1/focusos_tasks*', async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    const body = req.postDataJSON();
    const sent = (Array.isArray(body) ? body[0] : body) as Record<string, unknown>;
    const id = typeof sent.id === 'string' ? sent.id : `server-made-${++fresh}`;
    const mode = server.script.length ? server.script.shift()! : server.mode;
    const at = Date.now();
    const log = (reply: string) => server.posts.push({ id, mode, reply, at });
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    try {
      if (mode === 'abort') { log('aborted'); return await route.abort('internetdisconnected'); }
      if (mode === 'hang') {
        log('hung');
        await new Promise((r) => setTimeout(r, 90_000));
        return await route.abort('timedout');
      }
      if (server.rows.has(id)) {
        log('409 duplicate');
        return await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ code: '23505', details: `Key (id)=(${id}) already exists.`, hint: null, message: 'duplicate key value violates unique constraint "focusos_tasks_pkey"' }),
        });
      }
      const row = { ...baseTaskRow(id, String(sent.title ?? ''), 0), ...sent, id };
      server.rows.set(id, row);
      if (mode === 'writeThenDrop') { log('stored, reply dropped'); return await route.abort('connectionreset'); }
      log('201 stored');
      return await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(wantsObject ? row : [row]) });
    } catch {
      // The page gave up on the request (abort) or closed: nothing to answer.
    }
  });
  return server;
}

const isPhone = () => test.info().project.name === 'mobile-touch';

export async function openAddTask(page: Page) {
  await page.goto('/app?view=today');
  const add = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
  await expect(add).toBeVisible({ timeout: 25_000 });
  await add.click();
  await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
  // The panel focuses the Title field 100 ms after it opens; typing before that can land
  // the description's text in the title.
  await expect(page.locator('#title')).toBeFocused({ timeout: 5_000 });
}

export async function typeTask(page: Page, title: string, description: string) {
  await page.locator('#title').fill(title);
  await page.locator('#description').fill(description);
}

export const statusLabel = (page: Page) => page.getByTestId('add-task-save-status');
export const question = (page: Page) => page.getByTestId('add-task-discard-question');
// By its words, not a test id, so the same spec runs on today's code for the base proof.
export const createButton = (page: Page) => page.getByRole('button', { name: /^(Create Task|Saving\.\.\.|Retry now)$/ });
export const panelOpen = async (page: Page) => (await page.locator('#title:visible').count()) > 0;

/** Every case for one screen size; each spec file calls this once. */
export function registerNeverLostCases() {
  test.use({ actionTimeout: 15_000 });

  test('(a) the reply never comes: after 10 s it says "Not saved, retrying", keeps the text, and saves once when the network returns', async ({ page, context }) => {
    test.setTimeout(90_000);
    const server = await bootAddTaskRig(page, context); // shipped timing: 10 s limit, then 2 s
    await openAddTask(page);
    await typeTask(page, 'CAT4 + PAT never lost', 'Filter by department\nLOA filter');
    server.mode = 'hang';
    const t0 = Date.now();
    await createButton(page).click();
    await page.waitForTimeout(8_000);
    expect(await statusLabel(page).count(), 'no "Not saved" before the 10 s limit').toBe(0);
    await expect(createButton(page), 'still saving at 8 s').toHaveText('Saving...');
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 5_000 });
    // The network returns right away, so the next automatic attempt (2 s later) goes through.
    server.mode = 'ok';
    const shownAt = Date.now() - t0;
    expect(shownAt, `label shown at ${shownAt} ms`).toBeGreaterThanOrEqual(9_500);
    await expect(page.locator('#title')).toHaveValue('CAT4 + PAT never lost');
    await expect(page.locator('#description')).toHaveValue('Filter by department\nLOA filter');
    expect(server.rows.size, 'nothing stored while hanging').toBe(0);
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    await page.waitForTimeout(1_500);
    expect(server.rows.size, 'saved exactly once').toBe(1);
    expect([...server.rows.values()][0].title).toBe('CAT4 + PAT never lost');
    expect(new Set(server.posts.map((p) => p.id)).size, 'every attempt carried the same id').toBe(1);
  });

  test('(b) the server wrote the row but the reply was lost: one row after the retry', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAddTaskRig(page, context, { delaysMs: [1_500] });
    await openAddTask(page);
    await typeTask(page, 'Reply lost task', 'written once');
    server.script = ['writeThenDrop'];
    await createButton(page).click();
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 8_000 });
    await expect(page.locator('#title')).toHaveValue('Reply lost task');
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    await page.waitForTimeout(1_500);
    expect(server.rows.size, 'exactly one row').toBe(1);
    expect(server.posts.length, `attempts: ${JSON.stringify(server.posts)}`).toBeGreaterThanOrEqual(2);
    expect(server.posts[1].reply).toBe('409 duplicate');
  });

  test('(c) offline at Save, back online 20 s later: saved once with no click', async ({ page, context }) => {
    test.setTimeout(90_000);
    // Long retry delays: only the browser's 'online' event can explain a save at ~20 s.
    const server = await bootAddTaskRig(page, context, { delaysMs: [120_000] });
    await openAddTask(page);
    await typeTask(page, 'Offline at Save', 'lid closed');
    server.mode = 'abort';
    await context.setOffline(true);
    await createButton(page).click();
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 12_000 });
    await page.waitForTimeout(20_000);
    await expect(page.locator('#title')).toHaveValue('Offline at Save');
    await expect(statusLabel(page)).toHaveText('Not saved, retrying');
    expect(server.rows.size).toBe(0);
    const before = await page.evaluate(() => (window as any).__onlineEvents as number);
    server.mode = 'ok';
    await context.setOffline(false);
    await expect.poll(() => page.evaluate(() => (window as any).__onlineEvents as number), {
      timeout: 5_000, message: 'the browser fired an online event',
    }).toBeGreaterThan(before);
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    await page.waitForTimeout(1_500);
    expect(server.rows.size, 'saved exactly once').toBe(1);
  });

  test('(c2) the page becomes visible again (a Mac waking up): it tries at once, saved once with no click', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAddTaskRig(page, context, { delaysMs: [120_000] });
    await openAddTask(page);
    await typeTask(page, 'Lid closed, lid opened', 'wake');
    server.mode = 'abort';
    await createButton(page).click();
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 12_000 });
    await page.waitForTimeout(3_000);
    expect(server.rows.size).toBe(0);
    server.mode = 'ok';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    await page.waitForTimeout(1_500);
    expect(server.rows.size, 'saved exactly once').toBe(1);
  });

  test('(d) navigation and X/Escape while unsaved ask first; after a confirmed save they do not', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootAddTaskRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Ask before losing me', 'line two');

    // Escape (focus is in the description field)
    await page.locator('#description').focus();
    await page.keyboard.press('Escape');
    await expect(question(page), 'Escape asks first').toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-keep-editing').click();
    await expect(question(page)).toBeHidden();
    expect(await panelOpen(page), 'Keep editing leaves the panel open').toBe(true);
    await expect(page.locator('#title')).toHaveValue('Ask before losing me');

    // X (desktop panel) / Cancel (phone dialog; its X is the dialog close button)
    const close = isPhone()
      ? page.getByRole('dialog').getByRole('button', { name: 'Close' })
      : page.locator('[data-side-panel="true"] button').first();
    await close.click();
    await expect(question(page), 'X asks first').toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-keep-editing').click();
    await expect(page.locator('#title')).toHaveValue('Ask before losing me');

    // Cancel button
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(question(page), 'Cancel asks first').toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-keep-editing').click();

    // In-app navigation (the dock's Meetings button). On the phone the dock sits under the
    // dialog's dim, so the click is dispatched straight to the button.
    const meetings = page.locator('[data-home-tour-step="meetings"]').first();
    if (isPhone()) await meetings.dispatchEvent('click');
    else await meetings.click();
    await expect(question(page), 'navigation asks first').toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-keep-editing').click();
    expect(new URL(page.url()).pathname, 'Keep editing stays on the page').toBe('/app');
    await expect(page.locator('#title')).toHaveValue('Ask before losing me');

    // Navigation again, this time Discard: the move goes ahead.
    if (isPhone()) await meetings.dispatchEvent('click');
    else await meetings.click();
    await expect(question(page)).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-discard').click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 8_000 }).toBe('/meetings');

    // After a confirmed save nothing asks.
    await openAddTask(page);
    await typeTask(page, 'Saved then leave', '');
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    if (isPhone()) await meetings.dispatchEvent('click');
    else await meetings.click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 8_000 }).toBe('/meetings');
    expect(await question(page).count(), 'no question after a confirmed save').toBe(0);

    // An empty panel closes on Escape without asking.
    await openAddTask(page);
    await page.locator('#title').focus();
    await page.keyboard.press('Escape');
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    expect(await question(page).count(), 'empty panel: no question').toBe(0);
  });

  test('(d2) desktop: opening another task for edit (it takes the panel\'s place) asks first', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop only: on the phone Add Task is a dialog over the list');
    test.setTimeout(60_000);
    await bootAddTaskRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Do not swap me out', '');
    const row = page.locator('[data-task-card]', { hasText: 'Baseline task alpha' }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.hover();
    await row.getByTitle('Edit task').locator('visible=true').first().click();
    await expect(question(page), 'opening Edit asks first').toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-keep-editing').click();
    await expect(page.locator('#title')).toHaveValue('Do not swap me out');
    await row.hover();
    await row.getByTitle('Edit task').locator('visible=true').first().click();
    await expect(question(page)).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-discard').click();
    await expect(page.locator('#title'), 'the Edit pane opened with the other task').toHaveValue('Baseline task alpha', { timeout: 8_000 });
  });

  test('(e) a normal save closes the panel with "Task created successfully"', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAddTaskRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Normal save', 'quick');
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    expect(server.rows.size).toBe(1);
    expect(await statusLabel(page).count()).toBe(0);
  });
}
