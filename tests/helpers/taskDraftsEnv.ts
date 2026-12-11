/**
 * Hermetic rig + shared cases for "server drafts for unsaved new tasks" (task A2, 2026-12-10).
 * Used by tests/desktop-task-drafts.spec.ts (desktop-mouse, 1335x792) and
 * tests/task-drafts.spec.ts (mobile-touch, 390x844). Not a *.spec.ts.
 *
 * Backend: the Add Task rig of A1 (seeded session, read intercepts, a fake focusos_tasks INSERT
 * store, see addTaskNeverLostEnv.ts), plus:
 *  - a fake `focusos_task_drafts` table: GET (newest first, `limit`), POST upsert (merge by id,
 *    updated_at = now), DELETE `id=eq.<id>`. Modes: ok | hold (POST waits for `release()`, then
 *    applies) | missing404 (PGRST205, the table is not there) | missing42P01.
 *  - the stale-draft check `focusos_tasks?select=id&id=in.(...)`, answered from the task store.
 * Every draft request is recorded twice: in the route handler (`reqs`) and from the context's
 * `request` event (`seen`), because a keepalive request sent while the page unloads does not always
 * reach a route handler (A3's finding). No live account is ever touched.
 *
 * Test hook read by the app: window.__fosDraftTiming = { debounceMs, freshMs, timeoutMs, delaysMs }.
 */
import { test, expect, type BrowserContext, type Page, type Route, type Locator } from '@playwright/test';
import { bootAddTaskRig, openAddTask, typeTask, createButton, question, panelOpen, type TaskServer } from './addTaskNeverLostEnv';
import { BASE_PROJECT_ID, USER_ID, seedSession } from './braindumpEnv';
import { THEMES, applyTheme } from './shareLookEnv';

export type DraftMode = 'ok' | 'hold' | 'missing404' | 'missing42P01';
export interface DraftReq { method: string; id: string; body: Record<string, unknown> | null; at: number; url: string }
export interface DraftTiming { debounceMs?: number; freshMs?: number; timeoutMs?: number; delaysMs?: number[] }

export interface DraftServer {
  tasks: TaskServer;
  drafts: Map<string, Record<string, unknown>>;
  reqs: DraftReq[];
  seen: DraftReq[];
  mode: DraftMode;
  held: (() => void)[];
  release: () => void;
}

export const MEETING_ID = '55555555-0000-4000-8000-000000000001';

const idEq = (url: string) => decodeURIComponent((url.match(/[?&]id=eq\.([^&]+)/) || [])[1] ?? '');

export function draftRow(id: string, fields: Partial<Record<string, unknown>> & { title?: string; description?: string }, ageMs = 10 * 60_000) {
  const at = new Date(Date.now() - ageMs).toISOString();
  return {
    id, user_id: USER_ID, project_id: null, meeting_id: null, title: '', description: '', priority: 'medium',
    due_date: null, start_date: null, end_date: null, created_at: at, updated_at: at, ...fields,
  } as Record<string, unknown>;
}

export async function bootDraftsRig(
  page: Page,
  context: BrowserContext,
  opts: { mode?: DraftMode; timing?: DraftTiming; seed?: Record<string, unknown>[]; addTaskTiming?: { timeoutMs?: number; delaysMs?: number[] } } = {},
): Promise<DraftServer> {
  const tasks = await bootAddTaskRig(page, context, opts.addTaskTiming);
  const server: DraftServer = {
    tasks, drafts: new Map(), reqs: [], seen: [], mode: opts.mode ?? 'ok', held: [],
    release: () => { const r = server.held.shift(); if (r) r(); },
  };
  for (const r of opts.seed ?? []) server.drafts.set(String(r.id), { ...r });
  await page.addInitScript((t) => { (window as any).__fosDraftTiming = t; }, opts.timing ?? {});

  context.on('request', (req) => {
    if (!req.url().includes('/rest/v1/focusos_task_drafts')) return;
    let body: Record<string, unknown> | null = null;
    try { const b = req.postDataJSON(); body = Array.isArray(b) ? b[0] : b; } catch { body = null; }
    server.seen.push({ method: req.method(), id: idEq(req.url()) || String(body?.id ?? ''), body, at: Date.now(), url: req.url() });
  });

  // The stale-draft check (registered after the A1 rig, so it runs first for focusos_tasks).
  await context.route('**/rest/v1/focusos_tasks*', async (route: Route) => {
    const req = route.request();
    const m = req.url().match(/[?&]id=in\.\(([^)]*)\)/);
    if (req.method() !== 'GET' || !m) return route.fallback();
    const ids = decodeURIComponent(m[1]).split(',').map((s) => s.replace(/"/g, ''));
    const hit = ids.filter((id) => tasks.rows.has(id)).map((id) => ({ id }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hit) });
  });

  await context.route('**/rest/v1/focusos_task_drafts*', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    let body: Record<string, unknown> | null = null;
    try { const b = req.postDataJSON(); body = Array.isArray(b) ? b[0] : b; } catch { body = null; }
    const id = idEq(url) || String(body?.id ?? '');
    server.reqs.push({ method, id, body, at: Date.now(), url });
    try {
      if (server.mode === 'missing404' || server.mode === 'missing42P01') {
        const err = server.mode === 'missing404'
          ? { code: 'PGRST205', details: null, hint: null, message: "Could not find the table 'public.focusos_task_drafts' in the schema cache" }
          : { code: '42P01', details: null, hint: null, message: 'relation "public.focusos_task_drafts" does not exist' };
        return await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(err) });
      }
      if (method === 'GET' || method === 'HEAD') {
        const limit = Number((url.match(/[?&]limit=(\d+)/) || [])[1] ?? '1000');
        const list = [...server.drafts.values()]
          .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
          .slice(0, limit);
        return await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list) });
      }
      if (method === 'POST') {
        if (server.mode === 'hold') await new Promise<void>((resolve) => server.held.push(resolve));
        const prev = server.drafts.get(id) ?? {};
        const now = new Date().toISOString();
        server.drafts.set(id, { created_at: now, ...prev, ...body, id, updated_at: now });
        return await route.fulfill({ status: 201, body: '' });
      }
      if (method === 'DELETE') {
        server.drafts.delete(id);
        return await route.fulfill({ status: 204, body: '' });
      }
      return await route.fulfill({ status: 405, body: '' });
    } catch {
      // The page gave up on the request or closed.
    }
  });
  return server;
}

/** Same rig on the meeting page: a meeting row for MeetingDetail. */
export async function routeMeeting(context: BrowserContext) {
  await context.route('**/rest/v1/focusos_meetings*', async (route: Route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.fallback();
    const row = {
      id: MEETING_ID, user_id: USER_ID, title: 'Draft rig meeting', created_at: new Date().toISOString(),
      action_items: [], participants: [], processing_status: 'done', transcript: null, transcript_gcs_path: null,
      summary: null, project_id: null, duration_seconds: 60,
    };
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wantsObject ? row : [row]) });
  });
}

export const isPhone = () => test.info().project.name === 'mobile-touch';
export const draftButton = (page: Page): Locator => page.getByRole('button', { name: /^Unsaved draft \(\d+\)$/ }).locator('visible=true');
export const draftList = (page: Page): Locator => page.getByTestId('draft-list');
export const draftRowEl = (page: Page, text: string): Locator => draftList(page).getByTestId('draft-row').filter({ hasText: text });
export const writes = (s: DraftServer) => s.reqs.filter((r) => r.method === 'POST' || r.method === 'DELETE');
export const upserts = (s: DraftServer, id?: string) => s.reqs.filter((r) => r.method === 'POST' && (!id || r.id === id));
export const panelTaskId = async (s: DraftServer) => upserts(s)[0]?.id;

export async function gotoApp(page: Page) {
  await page.goto('/app?view=today');
  await expect(page.getByRole('button', { name: 'Add task' }).locator('visible=true').first()).toBeVisible({ timeout: 25_000 });
}

/** Opens the drafts list from the "Unsaved draft (n)" button. */
export async function openDraftList(page: Page, n: number) {
  await expect(draftButton(page)).toHaveText(`Unsaved draft (${n})`, { timeout: 10_000 });
  await draftButton(page).click();
  await expect(draftList(page)).toBeVisible({ timeout: 5_000 });
}

const quietMs = async (page: Page, ms: number) => page.waitForTimeout(ms);

export function registerDraftCases() {
  test.use({ actionTimeout: 15_000 });

  test('(a) typing upserts a draft about 1 s after typing stops, with the newest text', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context);
    await openAddTask(page);
    await page.locator('#title').fill('CAT4 + PAT');
    const t0 = Date.now();
    await quietMs(page, 600);
    expect(upserts(s).length, 'nothing written before the pause ends').toBe(0);
    await page.locator('#description').fill('Filter by department\nLOA filter');
    const t1 = Date.now();
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const first = upserts(s)[0];
    expect(first.at - t1, `written ${first.at - t1} ms after the last keystroke`).toBeGreaterThanOrEqual(700);
    expect(first.at - t0).toBeGreaterThanOrEqual(1_200);
    expect(first.body).toMatchObject({ title: 'CAT4 + PAT', description: 'Filter by department\nLOA filter', priority: 'medium' });
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.url, 'plain upsert on id').toContain('on_conflict=id');
    expect(s.drafts.get(first.id)?.title).toBe('CAT4 + PAT');
    // More typing: the same draft row moves to the newest text.
    await page.locator('#title').fill('CAT4 + PAT dashboard');
    await expect.poll(() => s.drafts.get(first.id)?.title, { timeout: 5_000 }).toBe('CAT4 + PAT dashboard');
    expect(new Set(upserts(s).map((u) => u.id)).size, 'one draft id per Add Task opening').toBe(1);
    // Nothing visible changed: the panel's own draft is never counted.
    expect(await draftButton(page).count()).toBe(0);
  });

  test('(b) Create Task inserts the task exactly once and deletes the draft (same id)', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Create removes draft', 'body');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const id = upserts(s)[0].id;
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    await quietMs(page, 2_000);
    expect(s.tasks.rows.size, 'task inserted once').toBe(1);
    expect([...s.tasks.rows.keys()][0], 'the task carries the draft id').toBe(id);
    const del = s.reqs.filter((r) => r.method === 'DELETE');
    expect(del.length).toBeGreaterThanOrEqual(1);
    expect(del[0].url, 'plain delete by id').toMatch(new RegExp(`[?&]id=eq\\.${id}(&|$)`));
    expect(del.every((d) => !/[?&](or|and)=/.test(d.url)), 'no or=/and= on a write').toBe(true);
    expect(s.drafts.size).toBe(0);
  });

  test('(c) a new Add Task opens blank while a draft exists', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { seed: [draftRow('d0000000-0000-4000-8000-000000000001', { title: 'Old unsaved idea', description: 'never fill me in' })] });
    await gotoApp(page);
    await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 10_000 });
    await openAddTask(page);
    await expect(page.locator('#title')).toHaveValue('');
    await expect(page.locator('#description')).toHaveValue('');
    await quietMs(page, 1_500);
    expect(writes(s).length, 'opening a blank panel writes nothing').toBe(0);
  });

  test('(d) Restore fills title, description, project and priority; Create deletes that same draft', async ({ page, context }) => {
    test.setTimeout(60_000);
    const id = 'd0000000-0000-4000-8000-000000000002';
    const s = await bootDraftsRig(page, context, {
      seed: [
        draftRow(id, { title: 'Restore me', description: 'line one\nline two', project_id: BASE_PROJECT_ID, priority: 'high' }),
        draftRow('d0000000-0000-4000-8000-000000000003', { title: 'Other draft' }, 20 * 60_000),
      ],
    });
    await gotoApp(page);
    await openDraftList(page, 2);
    await expect(draftList(page).getByTestId('draft-row')).toHaveCount(2);
    await expect(draftList(page).getByTestId('draft-row').first(), 'newest first').toContainText('Restore me');
    await expect(draftRowEl(page, 'Restore me')).toContainText('Baseline project');
    await draftRowEl(page, 'Restore me').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('Restore me', { timeout: 5_000 });
    await expect(page.locator('#description')).toHaveValue('line one\nline two');
    await expect(page.locator('#project')).toContainText('Baseline project');
    await expect(page.locator('#priority')).toContainText('High');
    if (!isPhone()) {
      // The draft open in the panel is not counted.
      await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 5_000 });
    }
    await quietMs(page, 1_500);
    expect(upserts(s).length, 'restoring writes nothing').toBe(0);
    await page.locator('#title').fill('Restore me, edited');
    await expect.poll(() => s.drafts.get(id)?.title, { timeout: 5_000 }).toBe('Restore me, edited');
    expect(new Set(upserts(s).map((u) => u.id))).toEqual(new Set([id]));
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    await quietMs(page, 1_500);
    expect(s.tasks.rows.size).toBe(1);
    const row = s.tasks.rows.get(id)!;
    expect(row, 'the task has the draft id').toBeTruthy();
    expect(row).toMatchObject({ title: 'Restore me, edited', description: 'line one\nline two', project_id: BASE_PROJECT_ID, priority: 'high' });
    expect(s.drafts.has('d0000000-0000-4000-8000-000000000003'), 'the other draft stays').toBe(true);
  });

  test('(e) Discard in the list deletes the draft and the count drops', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, {
      seed: [
        draftRow('d0000000-0000-4000-8000-000000000004', { title: 'Keep this one' }, 5 * 60_000),
        draftRow('d0000000-0000-4000-8000-000000000005', { title: '', description: 'Only a description here, quite long words' }, 9 * 60_000),
      ],
    });
    await gotoApp(page);
    await openDraftList(page, 2);
    await expect(draftRowEl(page, 'Only a description here')).toBeVisible();
    await draftRowEl(page, 'Only a description here').getByRole('button', { name: 'Discard' }).click();
    await expect.poll(() => s.drafts.has('d0000000-0000-4000-8000-000000000005'), { timeout: 5_000 }).toBe(false);
    await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 5_000 });
    expect(s.drafts.has('d0000000-0000-4000-8000-000000000004')).toBe(true);
    // Discard the last one: the button goes away.
    if (!(await draftList(page).isVisible())) await draftButton(page).click();
    await draftRowEl(page, 'Keep this one').getByRole('button', { name: 'Discard' }).click();
    await expect(draftButton(page)).toHaveCount(0, { timeout: 5_000 });
    expect(s.drafts.size).toBe(0);
  });

  test('(f) reload mid-typing: the unload-time request lands the newest text in the draft', async ({ page, context }) => {
    test.setTimeout(60_000);
    // A 60 s pause: only the leave path can explain a write before the reload finishes.
    const s = await bootDraftsRig(page, context, { timing: { debounceMs: 60_000, freshMs: 1_500 } });
    page.on('dialog', (d) => { void d.accept(); });
    await openAddTask(page);
    await typeTask(page, 'Lid closed note', 'typed just before the lid closed');
    const t0 = Date.now();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Add task' }).locator('visible=true').first()).toBeVisible({ timeout: 25_000 });
    expect(await panelOpen(page), 'the page really reloaded').toBe(false);
    await expect.poll(() => s.seen.filter((r) => r.method === 'POST' && r.at >= t0 && r.body?.title === 'Lid closed note' && r.body?.description === 'typed just before the lid closed').length,
      { timeout: 5_000, message: `seen: ${JSON.stringify(s.seen)}` }).toBeGreaterThanOrEqual(1);
    // A keepalive request sent while the page unloads does not always reach Playwright's route
    // handler in Chromium (A3's finding); the browser did send it (the request event saw it), and a
    // real server would have stored it. Store it here when the route missed it.
    const sent = s.seen.filter((r) => r.method === 'POST' && r.at >= t0 && r.body?.title === 'Lid closed note');
    const routed = s.reqs.some((r) => r.method === 'POST' && r.at >= t0 && r.body?.title === 'Lid closed note');
    if (!routed && sent.length) {
      const b = sent[sent.length - 1].body!;
      s.drafts.set(String(b.id), { ...b, updated_at: new Date().toISOString(), created_at: new Date().toISOString() });
    }
    // The page reads the list again on focus (as when Igor comes back to the tab).
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    console.log(`[A2 f] ${test.info().project.name}: routedByHandler=${routed} routed=${JSON.stringify(s.reqs.filter((r) => r.at >= t0).map((r) => [r.method, r.body?.title ?? r.url]))} seen=${JSON.stringify(s.seen.filter((r) => r.at >= t0).map((r) => [r.method, r.body?.title ?? r.url]))}`);
    // After the fresh window the draft is offered.
    await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 10_000 });
  });

  test('(f2) pagehide mid-typing sends the newest text at once (keepalive)', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { timing: { debounceMs: 60_000 } });
    await openAddTask(page);
    await typeTask(page, 'Tab closing', 'newest words');
    await quietMs(page, 500);
    expect(upserts(s).length).toBe(0);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    await expect.poll(() => s.seen.filter((r) => r.method === 'POST' && r.body?.description === 'newest words').length, { timeout: 5_000 }).toBe(1);
    await expect.poll(() => [...s.drafts.values()].map((d) => d.title), { timeout: 5_000 }).toEqual(['Tab closing']);
  });

  test('(g) table missing (404 PGRST205): no button, no draft writes, no toast, Add Task works as before', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { mode: 'missing404' });
    await missingTableFlow(page, s);
  });

  test('(g2) table missing (42P01): same', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { mode: 'missing42P01' });
    await missingTableFlow(page, s);
  });

  test('(h) explicit discard of an unsaved panel deletes the draft', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Throw me away', 'gone');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const id = upserts(s)[0].id;
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(question(page)).toBeVisible({ timeout: 5_000 });
    await page.getByTestId('add-task-discard').click();
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    await quietMs(page, 1_500);
    expect(s.drafts.size).toBe(0);
    expect(s.tasks.rows.size).toBe(0);
    // The next opening gets a new id.
    await openAddTask(page);
    await typeTask(page, 'Second opening', '');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(2);
    expect(upserts(s)[1].id).not.toBe(id);
  });

  test('(n) text typed, saved as a draft, then emptied: the draft row is deleted (it never comes back)', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Typed then emptied', 'words');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const id = upserts(s)[0].id;
    await page.locator('#title').fill('');
    await page.locator('#description').fill('');
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    expect(s.reqs.filter((r) => r.method === 'DELETE' && r.id === id).length).toBe(1);
    // New text on the same opening writes the same id again.
    await page.locator('#title').fill('Typed again');
    await expect.poll(() => s.drafts.get(id)?.title, { timeout: 5_000 }).toBe('Typed again');
  });

  test('(o) after a restored panel is emptied and closed the next Add Task opens with the defaults; a priority set with no text is kept as before', async ({ page, context }) => {
    test.setTimeout(90_000);
    const id = 'd0000000-0000-4000-8000-0000000000c1';
    const s = await bootDraftsRig(page, context, {
      seed: [draftRow(id, {
        title: 'Leak me', description: 'leak body', priority: 'urgent',
        due_date: '2027-01-15T00:00:00.000Z', start_date: '2027-01-10T00:00:00.000Z', end_date: '2027-01-20T00:00:00.000Z',
      })],
    });
    const dateButton = (label: string) => page.locator('label', { hasText: new RegExp(`^${label}$`) }).locator('xpath=following-sibling::button[1]');
    const today = new Date().toLocaleString('en-US', { month: 'short', day: 'numeric' });
    const expectDefaults = async (tag: string) => {
      await expect(page.locator('#title'), tag).toHaveValue('');
      await expect(page.locator('#description'), tag).toHaveValue('');
      await expect(page.locator('#priority'), tag).toContainText('Medium');
      await expect(dateButton('Start Date'), tag).toHaveText('Pick');
      await expect(dateButton('End Date'), tag).toHaveText('Pick');
      // /app?view=today: the automatic Today due date, never a draft's date.
      await expect(dateButton('Due Date'), tag).toHaveText(today);
    };
    // Opens Add Task on the SAME page (openAddTask reloads, which would hide the fault).
    const openInPlace = async () => {
      await page.getByRole('button', { name: 'Add task' }).locator('visible=true').first().click();
      await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
    };
    const closeEmpty = async () => {
      await page.getByRole('button', { name: 'Cancel' }).click();
      await expect(question(page), 'an empty panel closes without asking').toHaveCount(0);
      await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
    };
    await gotoApp(page);
    await openDraftList(page, 1);
    await draftRowEl(page, 'Leak me').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('Leak me', { timeout: 5_000 });
    await expect(page.locator('#priority')).toContainText('Urgent');
    await expect(dateButton('Due Date')).toHaveText('Jan 15');
    await page.locator('#title').fill('');
    await page.locator('#description').fill('');
    await quietMs(page, 1_800);
    await closeEmpty();
    await openInPlace();
    await expectDefaults('after a restored panel was emptied and closed');
    // A priority set by hand with no text (no Restore in that opening): kept on the next opening,
    // exactly as before A2 (6063ab9 does the same; ruling 10 Dec: only a restored opening resets).
    await page.locator('#priority').click();
    await page.getByRole('option', { name: 'High' }).click();
    await expect(page.locator('#priority')).toContainText('High');
    await closeEmpty();
    await openInPlace();
    await expect(page.locator('#title')).toHaveValue('');
    await expect(page.locator('#priority'), 'a priority set with no text is kept, as before').toContainText('High');
    await quietMs(page, 1_500);
    expect(s.tasks.rows.size, 'no task was created').toBe(0);
  });

  test('(i) the pause is still running at Create: no draft row is left', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { timing: { debounceMs: 1_500 } });
    await openAddTask(page);
    await typeTask(page, 'Quick create', 'first');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    await page.locator('#description').fill('first, then more');
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await quietMs(page, 3_000);
    expect(s.drafts.size, `reqs: ${JSON.stringify(s.reqs.map((r) => [r.method, r.body?.description]))}`).toBe(0);
    const delAt = s.reqs.find((r) => r.method === 'DELETE')?.at ?? 0;
    expect(s.reqs.filter((r) => r.method === 'POST' && r.at > delAt).length, 'no write after the delete').toBe(0);
    expect(s.tasks.rows.size).toBe(1);
  });

  test('(j) an upsert in flight at Create: the delete is sent again after it settles; the row ends absent', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { mode: 'hold' });
    await openAddTask(page);
    await typeTask(page, 'In flight at Create', 'held');
    await expect.poll(() => s.held.length, { timeout: 5_000 }).toBe(1);
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await quietMs(page, 800);
    s.mode = 'ok';
    s.release(); // the held upsert lands AFTER the first delete
    await expect.poll(() => s.drafts.size, { timeout: 5_000 }).toBe(0);
    await quietMs(page, 1_500);
    expect(s.drafts.size).toBe(0);
    expect(s.tasks.rows.size).toBe(1);
  });

  test('(j2) an upsert in flight at Discard: the row ends absent', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { mode: 'hold' });
    await openAddTask(page);
    await typeTask(page, 'In flight at Discard', 'held');
    await expect.poll(() => s.held.length, { timeout: 5_000 }).toBe(1);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByTestId('add-task-discard').click();
    await quietMs(page, 800);
    s.mode = 'ok';
    s.release();
    await expect.poll(() => s.drafts.size, { timeout: 5_000 }).toBe(0);
    await quietMs(page, 1_500);
    expect(s.drafts.size).toBe(0);
  });

  // (j3)/(j4): the server applies the held upsert AFTER every delete the old page sent, and the old
  // page is gone by then, so "delete again once it settles" cannot run there. The next page must
  // still delete the row and never offer it (skeptic probe B1, 2026-12-10).
  const discardThenLeave = async (page: Page, s: DraftServer, title: string) => {
    page.on('dialog', (d) => { void d.accept(); });
    await openAddTask(page);
    await typeTask(page, title, 'held words');
    await expect.poll(() => s.held.length, { timeout: 5_000 }).toBe(1);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByTestId('add-task-discard').click();
    await quietMs(page, 300);
  };
  const afterHeldUpsertLands = async (page: Page, s: DraftServer) => {
    s.mode = 'ok';
    s.release();
    const seenButton: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      await quietMs(page, 500);
      seenButton.push(await draftButton(page).count());
      if (i === 4) await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    }
    await expect.poll(() => s.drafts.size, { timeout: 8_000 }).toBe(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await quietMs(page, 1_000);
    expect(s.drafts.size, 'the discarded draft must not survive').toBe(0);
    expect(seenButton.every((n) => n === 0), `the discarded draft was offered: ${seenButton.join(',')}`).toBe(true);
    expect(await draftButton(page).count()).toBe(0);
  };

  test('(j3) an upsert in flight at Discard, then a reload before it answers: the row ends absent, never offered', async ({ page, context }) => {
    test.setTimeout(90_000);
    const s = await bootDraftsRig(page, context, { mode: 'hold', timing: { freshMs: 1_500 } });
    await discardThenLeave(page, s, 'Discard me then reload');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Add task' }).locator('visible=true').first()).toBeVisible({ timeout: 25_000 });
    await afterHeldUpsertLands(page, s);
  });

  test('(j4) an upsert in flight at Discard, then the tab closes and a new tab opens: the row ends absent, never offered', async ({ page, context }) => {
    test.setTimeout(90_000);
    const s = await bootDraftsRig(page, context, { mode: 'hold', timing: { freshMs: 1_500 } });
    await discardThenLeave(page, s, 'Discard me then new tab');
    await page.close();
    const page2 = await context.newPage();
    await seedSession(page2);
    await page2.addInitScript((t) => { (window as any).__fosDraftTiming = t; }, { freshMs: 1_500 });
    await gotoApp(page2);
    await afterHeldUpsertLands(page2, s);
  });

  test('(k) pagehide right after Create: no keepalive for the closed draft; the row ends absent', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { timing: { debounceMs: 60_000 } });
    await openAddTask(page);
    await typeTask(page, 'Created then left', 'pending text');
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    await quietMs(page, 2_000);
    expect(s.seen.filter((r) => r.method === 'POST').length, 'no keepalive for a closed draft').toBe(0);
    expect(s.drafts.size).toBe(0);
    expect(s.tasks.rows.size).toBe(1);
  });

  test('(k2) a draft already saved, Create, then pagehide at once: the row ends absent and nothing re-writes it', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context);
    await openAddTask(page);
    await typeTask(page, 'Saved draft then created', 'words');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const id = upserts(s)[0].id;
    expect(s.drafts.has(id)).toBe(true);
    await page.locator('#description').fill('words and more'); // a pause running at Create
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })));
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    await quietMs(page, 2_000);
    expect(s.drafts.size).toBe(0);
    const delAt = s.seen.find((r) => r.method === 'DELETE')?.at ?? 0;
    expect(s.seen.filter((r) => r.method === 'POST' && r.at > delAt).length, 'no upsert after the delete').toBe(0);
    expect(s.tasks.rows.size).toBe(1);
  });

  test('(w) desktop: with "Unsaved draft (1)" in it the search row never overflows and the search keeps room (sweep 1024 to 1512, panel closed and open)', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop row only');
    test.setTimeout(150_000);
    await bootDraftsRig(page, context, { seed: [draftRow('d0000000-0000-4000-8000-000000000009', { title: 'Row fit draft' })] });
    const fit = () => page.evaluate(() => {
      const row = document.querySelector('.lg-row1') as HTMLElement;
      const search = row.querySelector('.lg-search') as HTMLElement;
      const pill = row.querySelector('.lg-drafts-btn') as HTMLElement | null;
      return {
        over: row.scrollWidth - row.clientWidth,
        search: search.getBoundingClientRect().width,
        pill: !!pill && pill.offsetParent !== null && getComputedStyle(pill).display !== 'none',
      };
    });
    const widths: number[] = [];
    for (let w = 1024; w <= 1512; w += 16) widths.push(w);
    widths.push(1120, 1280, 1335);
    const sweep = async (tag: string) => {
      const out = new Map<string, { over: number; search: number; pill: boolean }>();
      for (const state of ['closed', 'open'] as const) {
        if (state === 'open') {
          await page.getByRole('button', { name: 'Add task' }).locator('visible=true').first().click();
          await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
          await quietMs(page, 600);
        }
        for (const w of widths) {
          await page.setViewportSize({ width: w, height: 800 });
          await quietMs(page, 100);
          out.set(`${state} ${w}`, await fit());
        }
        if (state === 'open') {
          await page.setViewportSize({ width: 1335, height: 792 });
          await page.getByRole('button', { name: 'Cancel' }).click();
          await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
        }
      }
      console.log(`[A2 w ${tag}] ${JSON.stringify([...out].map(([k, v]) => `${k}: search ${Math.round(v.search)} over ${v.over}${v.pill ? ' pill' : ''}`))}`);
      return out;
    };
    await page.setViewportSize({ width: 1335, height: 792 });
    await gotoApp(page);
    await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 10_000 });
    const withPill = await sweep('1 draft');
    await page.setViewportSize({ width: 1335, height: 792 });
    await openDraftList(page, 1);
    await draftRowEl(page, 'Row fit draft').getByRole('button', { name: 'Discard' }).click();
    await expect(draftButton(page)).toHaveCount(0, { timeout: 5_000 });
    const base = await sweep('0 drafts');
    const bad: string[] = [];
    for (const [k, v] of withPill) {
      const b = base.get(k)!;
      if (v.over > 0) bad.push(`${k}: row overflows by ${v.over}px`);
      if (v.search < Math.min(b.search, 100) - 0.5) bad.push(`${k}: search ${Math.round(v.search)}px with the pill, ${Math.round(b.search)}px without`);
      if (b.over > 0) bad.push(`${k}: row overflows by ${b.over}px with no draft`);
    }
    expect(bad, bad.join('; ')).toEqual([]);
    // The pill is in the row with the panel closed at every desktop width, and at Igor's recording size with it open.
    expect([...withPill].filter(([k, v]) => k.startsWith('closed') && !v.pill).map(([k]) => k)).toEqual([]);
    expect(withPill.get('open 1335')!.pill).toBe(true);
  });

  test('(s) a draft whose id is already a task is never offered, and is deleted', async ({ page, context }) => {
    test.setTimeout(60_000);
    const id = 'd0000000-0000-4000-8000-000000000006';
    const s = await bootDraftsRig(page, context, { seed: [draftRow(id, { title: 'Saved already' })] });
    s.tasks.rows.set(id, { id, title: 'Saved already' });
    await gotoApp(page);
    await expect.poll(() => s.drafts.has(id), { timeout: 10_000 }).toBe(false);
    await quietMs(page, 1_000);
    expect(await draftButton(page).count()).toBe(0);
  });

  test('(t) a draft written in the last 60 s is held back, then offered', async ({ page, context }) => {
    test.setTimeout(60_000);
    const s = await bootDraftsRig(page, context, { timing: { freshMs: 4_000 }, seed: [draftRow('d0000000-0000-4000-8000-000000000007', { title: 'Typed on the phone just now' }, 0)] });
    await gotoApp(page);
    await quietMs(page, 1_500);
    expect(await draftButton(page).count(), 'fresh draft held back').toBe(0);
    await expect(draftButton(page)).toHaveText('Unsaved draft (1)', { timeout: 8_000 });
    expect(s.drafts.size).toBe(1);
  });

  test('(v) the drafts list is solid in every theme: its fill is opaque (alpha >= 0.99), so task text behind never shows through', async ({ page, context }) => {
    test.setTimeout(60_000);
    // Measured on the computed fill, not on pixels: Playwright WebKit draws no backdrop blur, Safari
    // does, so a pixel or blur check would mean different things per engine. 0.92 (the shared
    // [role='dialog'] sheet fill) and 0.97 (Plain's .bg-popover) let the rows behind show through.
    await bootDraftsRig(page, context, {
      seed: [draftRow('d0000000-0000-4000-8000-00000000000a', { title: 'Solid list check', project_id: BASE_PROJECT_ID }, 10 * 60_000)],
    });
    await gotoApp(page);
    await openDraftList(page, 1);
    const fillOf = () => draftList(page).evaluate((el) => {
      const cs = getComputedStyle(el);
      const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
      const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean) : [];
      const alpha = parts.length >= 4 ? parseFloat(parts[3]) : (parts.length === 3 ? 1 : 0);
      return { bg: cs.backgroundColor, image: cs.backgroundImage, alpha };
    });
    const bad: string[] = [];
    // 'root' (no .liquid-glass class) is skipped: main.tsx forces the liquid-glass theme, so the app never runs without it.
    for (const t of THEMES.filter((x) => x.glass !== false)) {
      await applyTheme(page, t);
      await quietMs(page, 300); // .glass-card eases background-color for 140 ms: read the settled fill
      await expect(draftList(page), `list still open in ${t.id}`).toBeVisible();
      const f = await fillOf();
      if (!(f.alpha >= 0.99) || f.image !== 'none') bad.push(`${t.id}: ${f.bg} ${f.image}`);
    }
    expect(bad, `see-through list fill: ${bad.join('; ')}`).toEqual([]);
  });

  test('(r) desktop: Restore while the panel holds text asks "Replace the text in the panel?"; the replaced text stays a draft', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop only: on the phone the panel is a modal over the button');
    test.setTimeout(60_000);
    const id = 'd0000000-0000-4000-8000-000000000008';
    const s = await bootDraftsRig(page, context, { seed: [draftRow(id, { title: 'From the list', description: 'restored words' })] });
    await openAddTask(page);
    await typeTask(page, 'Typed in the panel', 'my words');
    await openDraftList(page, 1);
    await draftRowEl(page, 'From the list').getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('Replace the text in the panel?')).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: 'Keep my text' }).click();
    await expect(page.locator('#title')).toHaveValue('Typed in the panel');
    await openDraftList(page, 1);
    await draftRowEl(page, 'From the list').getByRole('button', { name: 'Restore' }).click();
    await page.getByRole('button', { name: 'Replace' }).click();
    await expect(page.locator('#title')).toHaveValue('From the list', { timeout: 5_000 });
    await expect(page.locator('#description')).toHaveValue('restored words');
    // The text that was replaced is a draft of its own (saved, not lost).
    await expect.poll(() => [...s.drafts.values()].some((d) => d.title === 'Typed in the panel' && d.description === 'my words'), { timeout: 5_000 }).toBe(true);
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
    expect(s.tasks.rows.has(id)).toBe(true);
  });

  test('(m) meeting page: Add Task writes meeting_id into the draft; Restore from /app then Create sends it', async ({ page, context }) => {
    test.setTimeout(90_000);
    const s = await bootDraftsRig(page, context, { timing: { freshMs: 1_000 } });
    await routeMeeting(context);
    page.on('dialog', (d) => { void d.accept(); });
    await page.goto(`/meetings/${MEETING_ID}`);
    const add = page.getByRole('button', { name: 'Add Task' }).locator('visible=true').first();
    await expect(add).toBeVisible({ timeout: 25_000 });
    await add.click();
    await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
    await typeTask(page, 'Meeting action item', 'from the meeting');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBe(1);
    const id = upserts(s)[0].id;
    expect(s.drafts.get(id)?.meeting_id).toBe(MEETING_ID);
    await gotoApp(page);
    await openDraftList(page, 1);
    await draftRowEl(page, 'Meeting action item').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('Meeting action item', { timeout: 5_000 });
    await createButton(page).click();
    await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => s.tasks.rows.get(id)?.meeting_id, { timeout: 5_000 }).toBe(MEETING_ID);
    await expect.poll(() => s.drafts.has(id), { timeout: 5_000 }).toBe(false);
  });
  // Skeptic round 3 (10 Dec): a size change across 768 px remounts the Add Task panel (desktop side
  // panel <-> phone sheet). A restored draft must keep its id and its NEWEST text, in the panel and on
  // the server; the Restore snapshot must never be replayed over it.
  test('(x) Restore, type more (saved), then a size change across 768 px: panel and server keep the newest text, same id', async ({ page, context }) => {
    test.setTimeout(60_000);
    const X = 'd0000000-0000-4000-8000-0000000000e1';
    const s = await bootDraftsRig(page, context, { seed: [draftRow(X, { title: 'Orig title', description: 'orig desc' })], timing: { debounceMs: 300, freshMs: 500 } });
    await gotoApp(page);
    await openDraftList(page, 1);
    await draftRowEl(page, 'Orig title').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('Orig title', { timeout: 5_000 });
    await page.locator('#title').fill('Orig title NEWER');
    await expect.poll(() => String(s.drafts.get(X)?.title), { timeout: 5_000 }).toBe('Orig title NEWER');
    const before = upserts(s, X).length;
    // Desktop: 1335 -> 600 (side panel -> sheet). Phone: an everyday landscape turn 390x844 -> 844x390.
    await page.setViewportSize(isPhone() ? { width: 844, height: 390 } : { width: 600, height: 844 });
    await quietMs(page, 2_000);
    await expect(page.locator('#title').locator('visible=true')).toHaveValue('Orig title NEWER', { timeout: 5_000 });
    await expect(page.locator('#description').locator('visible=true')).toHaveValue('orig desc');
    expect(String(s.drafts.get(X)?.title), 'server row keeps the newest text').toBe('Orig title NEWER');
    const late = upserts(s, X).slice(before).map((u) => u.body?.title);
    expect(late.filter((t) => t === 'Orig title'), `no upsert carries the old title: ${JSON.stringify(late)}`).toEqual([]);
    // Typing on goes to the same draft id.
    await page.locator('#title').locator('visible=true').fill('Orig title NEWEST');
    await expect.poll(() => String(s.drafts.get(X)?.title), { timeout: 5_000 }).toBe('Orig title NEWEST');
    expect(s.drafts.size, 'still one draft (same id)').toBe(1);
    // And back again: still the newest text, and the open draft is never offered as "Unsaved draft".
    await page.setViewportSize(isPhone() ? { width: 390, height: 844 } : { width: 1335, height: 792 });
    await quietMs(page, 2_000);
    await expect(page.locator('#title').locator('visible=true')).toHaveValue('Orig title NEWEST', { timeout: 5_000 });
    expect(String(s.drafts.get(X)?.title)).toBe('Orig title NEWEST');
    expect(await draftButton(page).count(), 'the open draft is not offered').toBe(0);
    expect(s.tasks.rows.size).toBe(0);
  });

  test('(x3) desktop: Restore X, type more, Restore Y declined ("Keep my text"), then a size change: the panel keeps X\'s newest text, no question', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop only: on the phone the panel is a modal over the button');
    test.setTimeout(60_000);
    const X = 'd0000000-0000-4000-8000-0000000000e3';
    const Y = 'd0000000-0000-4000-8000-0000000000e4';
    const s = await bootDraftsRig(page, context, {
      seed: [draftRow(X, { title: 'X title', description: 'x body' }, 20 * 60_000), draftRow(Y, { title: 'Y title', description: 'y body' })],
      timing: { debounceMs: 300 },
    });
    await gotoApp(page);
    await openDraftList(page, 2);
    await draftRowEl(page, 'X title').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('X title', { timeout: 5_000 });
    await page.locator('#title').fill('X title NEWER');
    await expect.poll(() => String(s.drafts.get(X)?.title), { timeout: 5_000 }).toBe('X title NEWER');
    await openDraftList(page, 1);
    await draftRowEl(page, 'Y title').getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('Replace the text in the panel?')).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: 'Keep my text' }).click();
    await expect(page.locator('#title')).toHaveValue('X title NEWER');
    await page.setViewportSize({ width: 600, height: 844 });
    await quietMs(page, 2_000);
    await expect(page.getByText('Replace the text in the panel?'), 'no question after the hand-back').toHaveCount(0);
    await expect(page.locator('#title').locator('visible=true')).toHaveValue('X title NEWER', { timeout: 5_000 });
    await expect(page.locator('#description').locator('visible=true')).toHaveValue('x body');
    expect(String(s.drafts.get(X)?.title), 'X keeps its newest text').toBe('X title NEWER');
    expect(String(s.drafts.get(Y)?.title), 'Y untouched').toBe('Y title');
    expect(upserts(s, Y).length, 'nothing written to Y').toBe(0);
    // Back to desktop: still X, still no question.
    await page.setViewportSize({ width: 1335, height: 792 });
    await quietMs(page, 1_500);
    await expect(page.getByText('Replace the text in the panel?')).toHaveCount(0);
    await expect(page.locator('#title').locator('visible=true')).toHaveValue('X title NEWER');
  });

  test('(x2) desktop: Restore declined with "Keep my text", then a size change: the panel keeps its own text', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop only: on the phone the panel is a modal over the button');
    test.setTimeout(60_000);
    const Y = 'd0000000-0000-4000-8000-0000000000e2';
    const s = await bootDraftsRig(page, context, { seed: [draftRow(Y, { title: 'From the list', description: 'restored words' })], timing: { debounceMs: 300 } });
    await gotoApp(page);
    await page.getByRole('button', { name: 'Add task' }).locator('visible=true').first().click();
    await expect(page.locator('#title')).toBeFocused({ timeout: 10_000 });
    await page.locator('#title').fill('Typed in the panel');
    await expect.poll(() => upserts(s).length, { timeout: 5_000 }).toBeGreaterThan(0);
    await openDraftList(page, 1);
    await draftRowEl(page, 'From the list').getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('Replace the text in the panel?')).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: 'Keep my text' }).click();
    await expect(page.locator('#title')).toHaveValue('Typed in the panel');
    await page.setViewportSize({ width: 600, height: 844 });
    await quietMs(page, 2_000);
    const titles = await page.locator('#title').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    expect(titles.includes('From the list'), `the declined draft never fills the panel: ${JSON.stringify(titles)}`).toBe(false);
    // Both texts are still on the server, untouched.
    expect(String(s.drafts.get(Y)?.title)).toBe('From the list');
    expect([...s.drafts.values()].some((d) => d.title === 'Typed in the panel'), 'the panel text is kept as a draft').toBe(true);
  });

  // Skeptic round 4 (11 Dec, probe-remount): Restore X, Create with the reply lost (A1 retries), a size
  // change across 768 px while it retries (the other panel opens blank), the retry confirms (409 =
  // saved) and the draft row goes, then the size changes back. The panel that ran the Create had
  // left the screen, so the parent's Restore request was never cleared and the remounted panel filled
  // X again: an edit + Create then got "Task created successfully" while the server answered 409 and
  // kept the old title. Once a draft is closed no panel may ever fill it again.
  test('(y) Restore X, Create retried across a size change, confirmed, size back: the panel never fills X again', async ({ page, context }) => {
    test.setTimeout(90_000);
    const X = 'd0000000-0000-4000-8000-0000000000f9';
    const s = await bootDraftsRig(page, context, {
      timing: { freshMs: 1500 },
      seed: [draftRow(X, { title: 'Saved already X', description: 'x body' })],
      addTaskTiming: { timeoutMs: 1500, delaysMs: [2500, 2500, 2500] },
    });
    const home = isPhone() ? { width: 390, height: 844 } : { width: 1335, height: 792 };
    const other = isPhone() ? { width: 844, height: 390 } : { width: 600, height: 844 };
    await gotoApp(page);
    await openDraftList(page, 1);
    await draftRowEl(page, 'Saved already X').getByRole('button', { name: 'Restore' }).click();
    await expect(page.locator('#title')).toHaveValue('Saved already X', { timeout: 5_000 });
    s.tasks.script = ['writeThenDrop', 'abort'];
    await createButton(page).click();
    await quietMs(page, 700);
    await page.setViewportSize(other);
    await quietMs(page, 1_500);
    // The retry confirms (the third attempt answers 409 = saved) and the draft row is deleted.
    await expect.poll(() => s.tasks.posts.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
    await expect.poll(() => s.drafts.has(X), { timeout: 15_000 }).toBe(false);
    await quietMs(page, 1_000);
    const titleNow = async () => ((await panelOpen(page)) ? page.locator('#title:visible').inputValue() : '(closed)');
    const onOther = await titleNow();
    expect(onOther === '' || onOther === '(closed)', `after the confirm the panel shows ${JSON.stringify(onOther)}`).toBe(true);
    await page.setViewportSize(home);
    await quietMs(page, 1_500);
    const back = await titleNow();
    expect(back === '' || back === '(closed)', `back at the first size the panel shows ${JSON.stringify(back)}`).toBe(true);
    // The panel (open or opened now) is a plain new Add Task: a Create makes a NEW task, X untouched.
    if (back === '(closed)') {
      await page.getByRole('button', { name: 'Add task' }).locator('visible=true').first().click();
      await expect(page.locator('#title:visible')).toHaveValue('', { timeout: 10_000 });
    }
    const xPosts = s.tasks.posts.filter((p) => p.id === X).length;
    await page.locator('#title:visible').fill('Fresh after the remount');
    await createButton(page).click();
    await expect.poll(() => s.tasks.rows.size, { timeout: 10_000 }).toBe(2);
    expect(String(s.tasks.rows.get(X)?.title), 'X keeps its saved title').toBe('Saved already X');
    const fresh = [...s.tasks.rows.values()].find((r: any) => r.id !== X) as any;
    expect(String(fresh?.title)).toBe('Fresh after the remount');
    await quietMs(page, 1_000);
    expect(s.tasks.posts.filter((p) => p.id === X).length, `no further Create for X: ${JSON.stringify(s.tasks.posts.map((p) => [p.id.slice(-4), p.reply]))}`).toBe(xPosts);
    expect(s.drafts.has(X), 'X draft stays deleted').toBe(false);
  });
}

async function missingTableFlow(page: Page, s: DraftServer) {
  await gotoApp(page);
  await openAddTask(page);
  await typeTask(page, 'No drafts table yet', 'works as before');
  await quietMs(page, 2_500);
  await createButton(page).click();
  await expect(page.getByText('Task created successfully').first()).toBeVisible({ timeout: 8_000 });
  await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
  // A second opening, typed, then discarded.
  await openAddTask(page);
  await typeTask(page, 'Discard me', 'x');
  await quietMs(page, 2_000);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByTestId('add-task-discard').click();
  await quietMs(page, 1_000);
  expect(s.tasks.rows.size, 'task saved once').toBe(1);
  // As before A2 (6063ab9): a priority set with no text is still there on the next opening.
  const addInPlace = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
  await addInPlace.click();
  await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
  await quietMs(page, 400);
  await page.locator('#priority').click();
  await page.getByRole('option', { name: 'Urgent' }).click();
  await expect(page.locator('#priority')).toContainText('Urgent');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
  await addInPlace.click();
  await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#priority'), 'priority kept as before').toContainText('Urgent');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => panelOpen(page), { timeout: 5_000 }).toBe(false);
  expect(writes(s).length, `no draft writes: ${JSON.stringify(s.reqs.map((r) => r.method))}`).toBe(0);
  // One probe per page load (gotoApp + two openAddTask loads = 3), and nothing else: no list read.
  const gets = s.reqs.filter((r) => r.method === 'GET');
  expect(gets.length, 'one probe per page load').toBeLessThanOrEqual(3);
  expect(gets.every((g) => /[?&]select=id&limit=1$/.test(g.url)), `only the probe: ${JSON.stringify(gets.map((g) => g.url))}`).toBe(true);
  expect(await draftButton(page).count(), 'no button').toBe(0);
  const toasts = await page.locator('[data-sonner-toast]').allInnerTexts();
  expect(toasts.filter((t) => !/Task created successfully/.test(t)), `toasts: ${JSON.stringify(toasts)}`).toEqual([]);
  // Feature off writes nothing to the browser either (no closed-draft ids).
  expect(await page.evaluate(() => localStorage.getItem('focusos.closedDrafts.v1')), 'no closed-draft ids stored').toBeNull();
}
