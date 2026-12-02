// A text-selection drag must never close an open task (2026-12-01).
//
// Igor's report (screen recording, 2026-12-01): "I couldn't delete this just
// now, it just closed by itself." He drag-selected text inside an open task and
// let go of the mouse outside the text; the whole task collapsed and the inline
// editor closed with it.
//
// Mechanism: a press that starts on the text and is released somewhere else
// inside the card makes the browser fire `click` on the nearest common
// ancestor, which is the card itself. The card's onClick is the expand/collapse
// toggle, so the release counted as "close this task".
//
// LIVE against the real backend as the Apple-review demo account, like
// tests/desktop-task-images-persist.spec.ts: rows are zz-prefixed and stamped,
// cleanup deletes exactly the ids this run created and proves each delete, and
// the run ends on the demo account's pristine baseline (3 projects, 7 tasks).
//
// Every gesture is a REAL mouse gesture at coordinates (page.mouse), never
// locator.click(): the bug only exists between a press and a release.
//
// Run: PW_PORT=8094 npx playwright test tests/desktop-task-drag-select.spec.ts --project=desktop-mouse
import { test, expect, type Page, type APIRequestContext, type Locator } from '@playwright/test';

const BASE = process.env.WAVE_BASE_URL ?? '';

const DEMO_EMAIL = 'apple.review@focusos.tech';
const DEMO_PASSWORD = 'FocusOS-Review-2026';
const SUPABASE_URL = 'https://mshlbsgsyzzfxyxramjj.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zaGxic2dzeXp6Znh5eHJhbWpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDMyNDQ3NDEsImV4cCI6MjA1ODgyMDc0MX0.iyucDGqQuYmJbvejLpCEoSpHP--HsHMw1ZablfMQKmY';

const BASELINE_PROJECTS = 3;
const BASELINE_TASKS = 7;

test.use({ actionTimeout: 15000 });

interface Session { token: string; userId: string; }

const restSignIn = async (request: APIRequestContext): Promise<Session> => {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    data: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  expect(res.ok(), 'REST sign-in as the demo account must succeed').toBeTruthy();
  const body = await res.json();
  return { token: body.access_token, userId: body.user.id };
};

const restHeaders = (s: Session, extra: Record<string, string> = {}) => ({
  apikey: ANON_KEY,
  Authorization: `Bearer ${s.token}`,
  'Content-Type': 'application/json',
  ...extra,
});

const restInsert = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
  row: Record<string, unknown>,
): Promise<string> => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/${table}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
    data: row,
  });
  expect(res.ok(), `insert into ${table} must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  expect(rows.length, `insert into ${table} must return the new row`).toBe(1);
  return rows[0].id as string;
};

const restDelete = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
  id: string,
): Promise<string | null> => {
  const res = await request.delete(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
  });
  if (!res.ok()) return `${table} ${id}: HTTP ${res.status()}`;
  const rows = await res.json();
  return rows.length === 1 ? null : `${table} ${id}: delete removed ${rows.length} rows`;
};

const restCount = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
    headers: restHeaders(s, { Prefer: 'count=exact' }),
  });
  expect(res.ok(), `counting ${table} must succeed (${res.status()})`).toBeTruthy();
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

const readDescription = async (request: APIRequestContext, s: Session, taskId: string): Promise<string> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=description&id=eq.${taskId}`, {
    headers: restHeaders(s),
  });
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  return (rows[0]?.description as string | null) ?? '';
};

const signIn = async (page: Page) => {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
};

const LONG = Array.from({ length: 14 }, (_, i) => `${i + 1}. Drag select line ${i + 1} with enough words to be a sentence`).join('\n');

const card = (page: Page, title: string): Locator =>
  page.locator('[data-task-card]').filter({ hasText: title }).first();
// The meta row (priority, status, date, timer) renders only while the task is open.
// Its date chip reads "no date" on these seeded tasks; the desktop layout carries
// no data attribute for the row, so the chip text is the marker.
const metaRow = (page: Page, title: string): Locator => card(page, title).locator(':text-is("no date"):visible');
const readText = (page: Page, title: string): Locator => card(page, title).locator('p.whitespace-pre-wrap:visible').first();
const editor = (page: Page, title: string): Locator => card(page, title).locator('textarea:visible');

/** Stage 3 (2026-12-02): a task now opens and closes with a ~0.3 s fold. Geometry read mid-fold is
 * the clipped, still-growing card, so every case measures only after the fold has settled. */
const foldSettled = async (page: Page) => {
  await expect.poll(
    () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-task-card]')].some((e) => e.style.height !== '')),
    { timeout: 5000, message: 'the open/close fold settles' },
  ).toBe(false);
};

/** One real click on the description text: opens the task into its read view. */
const openTask = async (page: Page, title: string) => {
  // Proves the Compact density is live: in Full every task is always open and
  // the drag cases below could not fail.
  await expect(metaRow(page, title), 'a closed task shows no meta row (Compact density)').toHaveCount(0);
  const b = (await readText(page, title).boundingBox())!;
  await page.mouse.click(b.x + 240, b.y + 8);
  await expect(metaRow(page, title), 'one click on the text opens the task').toHaveCount(1);
  await foldSettled(page);
};

/** A second real click on the (now full) text: switches to the inline editor. */
const startEditing = async (page: Page, title: string) => {
  const b = (await readText(page, title).boundingBox())!;
  await page.mouse.click(b.x + 240, b.y + 8);
  await expect(editor(page, title), 'a second click on the text starts editing').toHaveCount(1);
};

/** Press at `from`, drag, release at `to`: a real selection gesture. */
const dragSelect = async (page: Page, from: { x: number; y: number }, to: { x: number; y: number }) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(350);
};

test.describe('desktop: a text-selection drag never closes an open task', () => {
  let s: Session;
  let projectId = '';
  const taskIds: string[] = [];
  const stamp = Date.now().toString().slice(-6);
  const T_EDIT = `zz Drag edit ${stamp}`;
  const T_READ = `zz Drag read ${stamp}`;
  const T_CLICK = `zz Drag click ${stamp}`;
  let editId = '';

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz Drag ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    const mk = async (title: string) => {
      const id = await restInsert(request, s, 'focusos_tasks', {
        user_id: s.userId, project_id: projectId, title, description: LONG, status: 'todo', priority: 'urgent',
      });
      taskIds.push(id);
      return id;
    };
    editId = await mk(T_EDIT);
    await mk(T_READ);
    await mk(T_CLICK);
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    for (const id of taskIds) { const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    expect(leaks, 'every row this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.goto(`${BASE}/app?view=${projectId}`);
    await expect(card(page, T_EDIT)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(1200);
    // The cases assume the Compact density (a closed task shows no meta row).
    const compact = page.getByRole('button', { name: 'Compact', exact: true }).first();
    if (await compact.isVisible()) await compact.click();
  });

  test('(a) editing: drag-select released on the card edge keeps the task open and the editor alive', async ({ page }) => {
    await openTask(page, T_EDIT);
    await startEditing(page, T_EDIT);
    const tb = (await editor(page, T_EDIT).boundingBox())!;
    const cb = (await card(page, T_EDIT).boundingBox())!;
    // Start inside the text, release in the card's own padding, left of the text.
    await dragSelect(page, { x: tb.x + 200, y: tb.y + tb.height - 10 }, { x: cb.x + 3, y: tb.y + tb.height - 80 });
    await expect(metaRow(page, T_EDIT), 'the task must still be open after the drag').toHaveCount(1);
    await expect(editor(page, T_EDIT), 'the inline editor must still be open after the drag').toHaveCount(1);
    await expect(editor(page, T_EDIT)).toBeFocused();
  });

  test('(b) editing: drag-select released outside the card keeps the task open, and typed text is saved', async ({ page, request }) => {
    await openTask(page, T_EDIT);
    await startEditing(page, T_EDIT);
    const marker = `ZZMARK${stamp}`;
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.type(`\n${marker}`);
    const tb = (await editor(page, T_EDIT).boundingBox())!;
    const cb = (await card(page, T_EDIT).boundingBox())!;
    // Release in the list gutter, just left of the card.
    await dragSelect(page, { x: tb.x + 200, y: tb.y + tb.height - 10 }, { x: cb.x - 8, y: tb.y + tb.height - 80 });
    await expect(metaRow(page, T_EDIT), 'the task must still be open after the drag').toHaveCount(1);
    await expect(editor(page, T_EDIT), 'the inline editor must still be open after the drag').toHaveCount(1);
    // Leave the editor the normal way (a real click on empty page) and prove the text was saved.
    await page.mouse.click(cb.x + cb.width / 2, 8);
    await expect.poll(() => readDescription(request, s, editId), { timeout: 10000 }).toContain(marker);
  });

  test('(c) reading: drag-select released on the card edge keeps the task open', async ({ page }) => {
    await openTask(page, T_READ);
    const pb = (await readText(page, T_READ).boundingBox())!;
    const cb = (await card(page, T_READ).boundingBox())!;
    await dragSelect(page, { x: pb.x + 240, y: pb.y + pb.height - 30 }, { x: cb.x + 3, y: pb.y + 40 });
    await expect(metaRow(page, T_READ), 'the task must still be open after the drag').toHaveCount(1);
    const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    expect(selected.length, 'the dragged text stays selected so it can be copied').toBeGreaterThan(20);
  });

  test('(e) editing: a press in the editor released under 6 px away on the card edge keeps the task open, text saved', async ({ page, request }) => {
    await openTask(page, T_EDIT);
    await startEditing(page, T_EDIT);
    const marker = `ZZNEAR${stamp}`;
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.type(`\n${marker}`);
    const tb = (await editor(page, T_EDIT).boundingBox())!;
    const cb = (await card(page, T_EDIT).boundingBox())!;
    // Press 1 px inside the editor's left edge, release 4 px to the left of it:
    // 5 px of travel, ending in the card's own padding.
    const y = tb.y + tb.height / 2;
    expect(tb.x - 4, 'the release point must be inside the card').toBeGreaterThan(cb.x);
    await page.mouse.move(tb.x + 1, y);
    await page.mouse.down();
    await page.mouse.move(tb.x - 4, y, { steps: 3 });
    await page.mouse.up();
    await page.waitForTimeout(350);
    await expect(metaRow(page, T_EDIT), 'the task must still be open').toHaveCount(1);
    await expect(editor(page, T_EDIT), 'the inline editor must still be open').toHaveCount(1);
    await page.mouse.click(cb.x + cb.width / 2, 8);
    await expect.poll(() => readDescription(request, s, editId), { timeout: 10000 }).toContain(marker);
  });

  test('(d) a plain click on the task still opens it, and a second plain click still closes it', async ({ page }) => {
    const cb = (await card(page, T_CLICK).boundingBox())!;
    // Empty strip at the card's bottom edge: no title, no text, no button under it.
    const spot = { x: cb.x + cb.width * 0.5, y: cb.y + cb.height - 3 };
    await page.mouse.click(spot.x, spot.y);
    await expect(metaRow(page, T_CLICK), 'a plain click opens the task').toHaveCount(1);
    await foldSettled(page);
    const open = (await card(page, T_CLICK).boundingBox())!;
    await page.mouse.click(open.x + open.width * 0.5, open.y + open.height - 3);
    await expect(metaRow(page, T_CLICK), 'a second plain click closes the task').toHaveCount(0);
  });
});
