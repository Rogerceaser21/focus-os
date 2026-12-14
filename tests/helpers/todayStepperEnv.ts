/**
 * Hermetic rig + shared cases for the Today list day stepper and "Bring N open tasks to
 * today" (task ccc01b50, 14 Dec 2026). Used by tests/desktop-today-day-stepper.spec.ts
 * (desktop-mouse, 1335x792) and tests/today-day-stepper.spec.ts (mobile-touch, 390 touch).
 * Not a *.spec.ts.
 *
 * Clock: fixed at 2026-12-14 10:00 in Asia/Dubai (UTC+4, no daylight saving), set by
 * page.clock.setFixedTime, so timers still run (toasts, debounces). Local midnight of
 * 14 Dec = 2026-12-13T20:00:00.000Z. Every expected value below is a literal string.
 *
 * Backend: a seeded session (braindumpEnv.seedSession) and ONE route for /rest/v1 that
 * answers from an in-memory row store with a tiny PostgREST filter reader (eq, neq, in,
 * is). Every PATCH to focusos_tasks is logged with its id and body.
 */
import { test, expect, type BrowserContext, type Page, type Route, type Locator } from '@playwright/test';
import { seedSession, prefRow, USER_ID, USER_EMAIL } from './braindumpEnv';
import { fulfillApprovedAccount } from './approvedAccount';

export const NOW = new Date('2026-12-14T10:00:00+04:00');
export const TODAY_MIDNIGHT_ISO = '2026-12-13T20:00:00.000Z';

export const OTHER_USER = '66666666-6666-4666-8666-666666666666';
export const P_OWN = 'a0000000-0000-4000-8000-000000000001';
export const P_MY_SHARED = 'a0000000-0000-4000-8000-000000000002';
export const P_FOREIGN_SHARED = 'a0000000-0000-4000-8000-000000000003';
/** Someone else's project I am an accepted member of, still flagged is_shared=false (the invite
 * function inserts the member row before it sets the flag, with no error check). */
export const P_FOREIGN_UNFLAGGED = 'a0000000-0000-4000-8000-000000000004';

const tid = (n: number) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Each seeded task: id, title, stored due_date (written in forms toISOString() never makes). */
export const T = {
  yOwnA: { id: tid(1), title: 'Yesterday own A', due: '2026-12-12T20:00:00+00:00' },
  yOwnB: { id: tid(2), title: 'Yesterday own B', due: '2026-12-13T05:30:00+00:00' }, // 09:30 Dubai, 13 Dec
  yMyShared: { id: tid(3), title: 'Yesterday in my shared project', due: '2026-12-12T20:00:00+00:00' },
  yForeign: { id: tid(4), title: 'Yesterday foreign shared', due: '2026-12-12T20:00:00+00:00' },
  yClone: { id: tid(5), title: 'Yesterday shared with me', due: '2026-12-12T20:00:00+00:00' },
  yDone: { id: tid(6), title: 'Yesterday done', due: '2026-12-12T20:00:00+00:00' },
  today: { id: tid(7), title: 'Today task', due: '2026-12-13T20:00:00+00:00' },
  tomorrow: { id: tid(8), title: 'Tomorrow task', due: '2026-12-14T20:00:00+00:00' },
  twoAgo: { id: tid(9), title: 'Two days ago task', due: '2026-12-11T20:00:00+00:00' },
  yChange: { id: tid(10), title: 'Yesterday change requested', due: '2026-12-12T20:00:00+00:00' },
  yForeignUnflagged: { id: tid(11), title: 'Yesterday foreign unflagged', due: '2026-12-12T20:00:00+00:00' },
} as const;

/** The three rows Bring on yesterday must move (own, open). */
export const BRING_IDS = [T.yOwnA.id, T.yOwnB.id, T.yMyShared.id];

type Row = Record<string, unknown>;

const taskRow = (t: { id: string; title: string; due: string }, extra: Row = {}): Row => ({
  id: t.id,
  title: t.title,
  description: null,
  priority: 'medium',
  status: 'todo',
  start_date: null,
  end_date: null,
  due_date: t.due,
  timer_total_seconds: 0,
  timer_is_running: false,
  timer_start_time: null,
  project_id: P_OWN,
  sort_order: 0,
  completed_by_email: null,
  assigned_to_email: null,
  change_request_message: null,
  google_calendar_event_id: null,
  created_at: '2026-12-01T08:00:00.000Z',
  images: [],
  user_id: USER_ID,
  ...extra,
});

const projectRow = (id: string, name: string, extra: Row = {}): Row => ({
  id, name, color: '#3b82f6', is_shared: false, user_id: USER_ID, created_at: '2026-11-01T08:00:00.000Z',
  archived_at: null, parent_project_id: null, sort_order: null, pinned_at: null, ...extra,
});

export interface PatchLog { id: string; body: Row; at: number }

export interface StepperServer {
  tasks: Row[];
  projects: Row[];
  members: Row[];
  patches: PatchLog[];
  inserts: Row[];
  /** ids whose PATCH answers 200 with no row (as an RLS refusal does). */
  refuse: Set<string>;
}

export function seedRows(): Pick<StepperServer, 'tasks' | 'projects' | 'members'> {
  return {
    projects: [
      projectRow(P_OWN, 'Own project'),
      projectRow(P_MY_SHARED, 'My shared project', { is_shared: true }),
      projectRow(P_FOREIGN_SHARED, 'Their shared project', { is_shared: true, user_id: OTHER_USER }),
      projectRow(P_FOREIGN_UNFLAGGED, 'Their unflagged project', { is_shared: false, user_id: OTHER_USER }),
    ],
    members: [
      { id: 'c0000000-0000-4000-8000-000000000001', project_id: P_FOREIGN_SHARED, user_id: USER_ID, status: 'accepted', role: 'member', invited_by: OTHER_USER, invited_email: USER_EMAIL },
      { id: 'c0000000-0000-4000-8000-000000000002', project_id: P_FOREIGN_UNFLAGGED, user_id: USER_ID, status: 'accepted', role: 'member', invited_by: OTHER_USER, invited_email: USER_EMAIL },
    ],
    tasks: [
      taskRow(T.yOwnA),
      taskRow(T.yOwnB, { project_id: null }),
      taskRow(T.yMyShared, { project_id: P_MY_SHARED }),
      taskRow(T.yForeign, { project_id: P_FOREIGN_SHARED, user_id: OTHER_USER }),
      taskRow(T.yForeignUnflagged, { project_id: P_FOREIGN_UNFLAGGED, user_id: OTHER_USER }),
      taskRow(T.yClone, { assigned_to_email: 'sender@example.test', project_id: null }),
      taskRow(T.yDone, { status: 'completed' }),
      taskRow(T.today),
      taskRow(T.tomorrow),
      taskRow(T.twoAgo),
      taskRow(T.yChange, { change_request_message: 'Please change the wording' }),
    ],
  };
}

/** One PostgREST filter value against one row value. */
function matchFilter(value: unknown, expr: string): boolean {
  const neg = expr.startsWith('not.');
  const e = neg ? expr.slice(4) : expr;
  const dot = e.indexOf('.');
  const op = e.slice(0, dot);
  const arg = decodeURIComponent(e.slice(dot + 1));
  let ok: boolean;
  const str = value === null || value === undefined ? null : (typeof value === 'object' ? JSON.stringify(value) : String(value));
  if (op === 'eq') ok = str === arg;
  else if (op === 'neq') ok = str !== arg;
  else if (op === 'is') ok = arg === 'null' ? str === null : str === arg;
  else if (op === 'in') {
    const list = arg.replace(/^\(/, '').replace(/\)$/, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
    ok = str !== null && list.includes(str);
  } else ok = true; // unknown operator: do not filter
  return neg ? !ok : ok;
}

const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns']);

function filterRows(rows: Row[], url: URL): Row[] {
  let out = rows;
  url.searchParams.forEach((expr, col) => {
    if (RESERVED.has(col) || col === 'or' || col === 'and') return;
    out = out.filter((r) => matchFilter(r[col], expr));
  });
  return out;
}

function project(rows: Row[], url: URL): Row[] {
  const sel = url.searchParams.get('select');
  if (!sel || sel === '*') return rows;
  const cols = sel.split(',').map((c) => c.trim()).filter((c) => /^[a-z_]+$/.test(c));
  if (!cols.length) return rows;
  return rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
}

export async function bootStepperRig(page: Page, context: BrowserContext): Promise<StepperServer> {
  const seeded = seedRows();
  const server: StepperServer = { ...seeded, patches: [], inserts: [], refuse: new Set() };
  await page.clock.setFixedTime(NOW);
  await seedSession(page);

  await context.route('**/auth/v1/**', (route) => {
    const user = {
      id: USER_ID, aud: 'authenticated', role: 'authenticated', email: USER_EMAIL,
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: {}, created_at: new Date(0).toISOString(),
    };
    if (route.request().url().includes('/auth/v1/user')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(user) });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ access_token: 'probe-refreshed', refresh_token: 'probe-refresh-token', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user }),
    });
  });
  await context.route('**/functions/v1/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));

  await context.route('**/rest/v1/**', async (route: Route) => {
    if (fulfillApprovedAccount(route)) return;
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const table = url.pathname.split('/rest/v1/')[1]?.split('?')[0] ?? '';
    const wantsObject = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    const reply = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const answer = (rows: Row[]) => reply(wantsObject ? (rows[0] ?? null) : rows);

    const store: Row[] | null = table === 'focusos_tasks' ? server.tasks
      : table === 'focusos_projects' ? server.projects
        : table === 'focusos_project_members' ? server.members
          : null;

    if (table === 'focusos_user_preferences') return answer([prefRow()]);

    if (method === 'GET' || method === 'HEAD') {
      if (!store) return answer([]);
      // The deferred photo read selects id,images with images=neq.[]: none here.
      if (url.searchParams.get('select')?.replace(/\s/g, '') === 'id,images') return answer([]);
      return answer(project(filterRows(store, url), url));
    }

    if (method === 'PATCH' && table === 'focusos_tasks') {
      const body = req.postDataJSON() as Row;
      const hits = filterRows(server.tasks, url);
      const out: Row[] = [];
      for (const row of hits) {
        server.patches.push({ id: String(row.id), body, at: Date.now() });
        if (server.refuse.has(String(row.id))) continue;
        Object.assign(row, body);
        out.push(row);
      }
      const wantsRows = (req.headers()['prefer'] || '').includes('return=representation');
      if (!wantsRows) return route.fulfill({ status: 204, body: '' });
      return answer(project(out, url));
    }

    if (method === 'POST' && table === 'focusos_tasks') {
      const body = req.postDataJSON();
      const sent = (Array.isArray(body) ? body : [body]) as Row[];
      const rows = sent.map((p, i) => ({ ...taskRow({ id: String(p.id ?? `d0000000-0000-4000-8000-${String(server.inserts.length + i).padStart(12, '0')}`), title: String(p.title ?? ''), due: String(p.due_date ?? '') }), ...p }));
      server.inserts.push(...rows);
      server.tasks.push(...rows);
      return reply(wantsObject ? rows[0] : rows, 201);
    }

    if (store && method === 'PATCH') {
      const body = req.postDataJSON() as Row;
      const hits = filterRows(store, url);
      for (const row of hits) Object.assign(row, body);
      return answer(hits);
    }
    return answer([]);
  });
  return server;
}

export const isPhone = () => test.info().project.name === 'mobile-touch';

/** The stepper for this screen size (desktop banner or phone row). */
export const stepper = (page: Page): Locator =>
  page.getByTestId(isPhone() ? 'today-stepper-phone' : 'today-stepper-desktop').locator('visible=true');

export const dayText = (page: Page) => stepper(page).getByTestId('today-stepper-day');

/** A task row/card by its exact title, visible on screen. */
export const taskByTitle = (page: Page, title: string): Locator =>
  page.locator('[data-task-card], .task-card, [data-task-id]', { hasText: title }).locator('visible=true');

export async function openTodayList(page: Page) {
  await page.goto('/app?view=today');
  await expect(stepper(page)).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(T.today.title).locator('visible=true').first()).toBeVisible({ timeout: 15_000 });
}

export async function tap(page: Page, target: Locator) {
  if (isPhone()) await target.tap();
  else await target.click();
}

export async function step(page: Page, dir: 'prev' | 'next') {
  await tap(page, stepper(page).getByTestId(dir === 'prev' ? 'today-stepper-prev' : 'today-stepper-next'));
}

/** Titles of every visible task in the open list (any view). */
export async function visibleTitles(page: Page): Promise<string[]> {
  const all = Object.values(T).map((t) => t.title);
  const out: string[] = [];
  for (const title of all) {
    if (await page.getByText(title, { exact: true }).locator('visible=true').count()) out.push(title);
  }
  return out.sort();
}

/** Screenshots are taken only when TODAY_STEPPER_SHOTS names a folder; otherwise a no-op. */
const shotDir = process.env.TODAY_STEPPER_SHOTS ?? '';

/** Wait out sonner's enter animation, so a screenshot shows the toast. */
async function toastSettled(t: Locator) {
  await expect.poll(() => t.evaluate((el) => getComputedStyle(el).opacity), { timeout: 5_000 }).toBe('1');
}

async function shot(page: Page, name: string) {
  if (!shotDir) return;
  const size = page.viewportSize();
  await page.screenshot({ path: `${shotDir}/${name}-${size?.width}x${size?.height}.png` });
}

const sorted = (xs: string[]) => [...xs].sort();

/** Desktop: the Today banner (label, stepper, Today chip, Bring, Move Tasks, Share) fits its
 *  width with a docked pane open: no horizontal overflow, the actions on screen and clear of
 *  the pane. */
async function expectBannerFits(page: Page) {
  const banner = page.locator('.lg-projbar', { has: page.getByTestId('today-stepper-desktop') }).locator('visible=true').first();
  await expect(banner).toBeVisible();
  // Polled: the pane slides in and the drawer folds away, so the column settles over ~0.5 s.
  const problems = async (): Promise<string[]> => {
    const out: string[] = [];
    const m = await banner.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, right: el.getBoundingClientRect().right }));
    if (m.sw > m.cw + 1) out.push(`banner overflow ${m.sw} > ${m.cw}`);
    const pane = await page.locator('[data-side-panel="true"]').locator('visible=true').first().boundingBox();
    const parts: Array<[string, Locator]> = [
      ['Move Tasks', banner.getByRole('button', { name: /Move Tasks|Done Moving/ })],
      ...['today-stepper-prev', 'today-stepper-next', 'today-bring', 'today-stepper-today'].map((id) => [id, banner.getByTestId(id)] as [string, Locator]),
    ];
    parts.push(['day', banner.getByTestId('today-stepper-day')], ['label', banner.getByTestId('special-banner-label')]);
    const boxes: Array<[string, { x: number; y: number; width: number; height: number }]> = [];
    for (const [name, loc] of parts) {
      if (!(await loc.count())) { if (name === 'Move Tasks') out.push('Move Tasks missing'); continue; }
      const b = await loc.boundingBox();
      if (!b) { out.push(`${name} has no box`); continue; }
      boxes.push([name, b]);
      if (b.x + b.width > m.right + 1) out.push(`${name} past the banner edge`);
      if (pane && b.x + b.width > pane.x) out.push(`${name} under the pane (${Math.round(b.x + b.width)} > ${Math.round(pane.x)})`);
    }
    // No two parts drawn over each other (1 px tolerance).
    for (let i = 0; i < boxes.length; i++) {
      for (let k = i + 1; k < boxes.length; k++) {
        const [an, a] = boxes[i]; const [bn, b] = boxes[k];
        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (ox > 1 && oy > 1) out.push(`${an} overlaps ${bn}`);
      }
    }
    return out;
  };
  await expect.poll(problems, { timeout: 5_000 }).toEqual([]);
}

/** Every case for one screen size; each spec file calls this once. */
export function registerStepperCases() {
  test.use({ timezoneId: 'Asia/Dubai', actionTimeout: 15_000 });

  test('(a) stepping shows each day\'s tasks; the Today chip shows off today and goes back', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    expect(await stepper(page).getByTestId('today-stepper-today').count(), 'no Today chip on today').toBe(0);
    expect(await visibleTitles(page)).toEqual(sorted([T.today.title]));
    await shot(page, 'stepper-today');

    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await expect(stepper(page).getByTestId('today-stepper-today')).toBeVisible();
    // Own A, own B (09:30 local), my shared project, the foreign shared task and the clone are
    // all due on 13 Dec and show (Done stays in the Done tab; nothing hides that showed before).
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.yOwnA.title, T.yOwnB.title, T.yMyShared.title, T.yForeign.title, T.yForeignUnflagged.title, T.yClone.title]));

    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sat 12 Dec');
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.twoAgo.title]));

    await tap(page, stepper(page).getByTestId('today-stepper-today'));
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    expect(await stepper(page).getByTestId('today-stepper-today').count()).toBe(0);
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.today.title]));

    await step(page, 'next');
    await expect(dayText(page)).toHaveText('Tue 15 Dec');
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.tomorrow.title]));
    await expect(stepper(page).getByTestId('today-stepper-today')).toBeVisible();
    await shot(page, 'stepper-tomorrow');
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    expect(await stepper(page).getByTestId('today-stepper-today').count()).toBe(0);
  });

  test('(b+c) Bring on yesterday moves exactly the own open tasks to today; Undo writes back each exact old string', async ({ page, context }) => {
    test.setTimeout(90_000);
    const server = await bootStepperRig(page, context);
    await openTodayList(page);
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    const bring = stepper(page).getByTestId('today-bring');
    await expect(bring).toHaveText('Bring 3 open tasks to today');
    await shot(page, 'stepper-yesterday-bring');

    const shownCount = Number(((await bring.textContent()) ?? '').match(/\d+/)?.[0]);
    await tap(page, bring);
    const toastEl = page.locator('[data-sonner-toast]', { hasText: 'Moved 3 tasks to today' });
    await expect(toastEl).toBeVisible({ timeout: 8_000 });
    // (b) exactly the three own open rows, each body exactly { due_date: local midnight today }
    await expect.poll(() => server.patches.length).toBe(3);
    await page.waitForTimeout(500);
    expect(server.patches.length, 'the button count equals the rows written').toBe(shownCount);
    expect(sorted(server.patches.map((p) => p.id))).toEqual(sorted(BRING_IDS));
    for (const p of server.patches) expect(p.body).toEqual({ due_date: TODAY_MIDNIGHT_ISO });
    // The rows that are not the user's own, and the done task, were not touched.
    const byId = (id: string) => server.tasks.find((r) => r.id === id)!;
    expect(byId(T.yForeign.id).due_date).toBe(T.yForeign.due);
    expect(byId(T.yForeignUnflagged.id).due_date, 'a member project still flagged is_shared=false is not mine').toBe(T.yForeignUnflagged.due);
    expect(byId(T.yClone.id).due_date).toBe(T.yClone.due);
    expect(byId(T.yDone.id).due_date).toBe(T.yDone.due);
    expect(byId(T.yChange.id).due_date).toBe(T.yChange.due);
    // Moved rows left yesterday's list; the others stayed; Bring is gone (nothing left to bring).
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.yForeign.title, T.yForeignUnflagged.title, T.yClone.title]));
    expect(await stepper(page).getByTestId('today-bring').count()).toBe(0);
    await toastSettled(toastEl);
    await shot(page, 'stepper-after-bring');

    // (c) Undo is a real sonner action button; it writes back each row's own old string.
    const undo = toastEl.locator('[data-button]', { hasText: 'Undo' });
    await expect(undo).toBeVisible();
    const before = server.patches.length;
    await tap(page, undo);
    await expect.poll(() => server.patches.length).toBe(before + 3);
    const undone = server.patches.slice(before);
    const expectOld: Record<string, string> = { [T.yOwnA.id]: T.yOwnA.due, [T.yOwnB.id]: T.yOwnB.due, [T.yMyShared.id]: T.yMyShared.due };
    for (const p of undone) expect(p.body, `undo body for ${p.id}`).toEqual({ due_date: expectOld[p.id] });
    expect(sorted(undone.map((p) => p.id))).toEqual(sorted(BRING_IDS));
    for (const id of BRING_IDS) expect(byId(id).due_date).toBe(expectOld[id]);
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.yOwnA.title, T.yOwnB.title, T.yMyShared.title, T.yForeign.title, T.yForeignUnflagged.title, T.yClone.title]));
    await expect(stepper(page).getByTestId('today-bring')).toHaveText('Bring 3 open tasks to today');
    const backToast = page.locator('[data-sonner-toast]', { hasText: 'Moved 3 tasks back' });
    await expect(backToast).toBeVisible({ timeout: 5_000 });
    await toastSettled(backToast);
    await shot(page, 'stepper-after-undo');

    // Today now: the moved rows had shown on today while moved; after Undo they are back on 13 Dec.
    await tap(page, stepper(page).getByTestId('today-stepper-today'));
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.today.title]));
  });

  test('(b2) a row the server refuses is not claimed: honest count, stays on its day, Undo touches only saved rows', async ({ page, context }) => {
    test.setTimeout(90_000);
    const server = await bootStepperRig(page, context);
    server.refuse.add(T.yOwnB.id);
    await openTodayList(page);
    await step(page, 'prev');
    await tap(page, stepper(page).getByTestId('today-bring'));
    const toastEl = page.locator('[data-sonner-toast]', { hasText: 'Moved 2 of 3. 1 not saved.' });
    await expect(toastEl).toBeVisible({ timeout: 8_000 });
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.yOwnB.title, T.yForeign.title, T.yForeignUnflagged.title, T.yClone.title]));
    await expect(stepper(page).getByTestId('today-bring')).toHaveText('Bring 1 open task to today');
    await toastSettled(toastEl);
    await shot(page, 'stepper-partial-failure');
    const before = server.patches.length;
    await tap(page, toastEl.locator('[data-button]', { hasText: 'Undo' }));
    await expect.poll(() => server.patches.length).toBe(before + 2);
    expect(sorted(server.patches.slice(before).map((p) => p.id))).toEqual(sorted([T.yOwnA.id, T.yMyShared.id]));
  });

  test('(b3) moved rows show on today, also after a trip to Meetings and back (warm cache)', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    await step(page, 'prev');
    await tap(page, stepper(page).getByTestId('today-bring'));
    await expect(page.locator('[data-sonner-toast]', { hasText: 'Moved 3 tasks to today' })).toBeVisible({ timeout: 8_000 });
    const onToday = sorted([T.today.title, T.yOwnA.title, T.yOwnB.title, T.yMyShared.title]);
    await tap(page, stepper(page).getByTestId('today-stepper-today'));
    await expect.poll(() => visibleTitles(page)).toEqual(onToday);
    const dock = (step: string) => page.locator(`[data-home-tour-step="${step}"]`).locator('visible=true').first();
    await tap(page, dock('meetings'));
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 10_000 }).toBe('/meetings');
    await tap(page, dock('today'));
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 10_000 }).toBe('/app');
    await expect(dayText(page)).toHaveText('Mon 14 Dec', { timeout: 15_000 });
    await expect.poll(() => visibleTitles(page)).toEqual(onToday);
  });

  test('(d) Add Task opened on yesterday defaults its due date to yesterday', async ({ page, context }) => {
    test.setTimeout(90_000);
    const server = await bootStepperRig(page, context);
    await openTodayList(page);
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    const add = page.getByRole('button', { name: 'Add task' }).locator('visible=true').first();
    await tap(page, add);
    await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#title')).toBeFocused({ timeout: 5_000 });
    const panel = isPhone()
      ? page.getByRole('dialog', { name: 'Create New Task' })
      : page.locator('[data-side-panel="true"]').locator('visible=true').first();
    await expect(panel.getByText('Dec 13', { exact: true }), 'the panel shows the due date 13 Dec').toBeVisible();
    if (!isPhone()) await expectBannerFits(page);
    await shot(page, 'stepper-add-task-yesterday');
    await page.locator('#title').fill('Added on yesterday');
    await page.getByRole('button', { name: /^Create Task$/ }).click();
    await expect.poll(() => server.inserts.length, { timeout: 10_000 }).toBe(1);
    expect(server.inserts[0].due_date).toBe('2026-12-12T20:00:00.000Z');
    await expect(page.getByText('Added on yesterday', { exact: true }).locator('visible=true')).toBeVisible({ timeout: 8_000 });
  });

  test('(d2) the automatic due date follows the shown day at each opening; a picked date survives Cancel', async ({ page, context }) => {
    test.setTimeout(120_000);
    const server = await bootStepperRig(page, context);
    await openTodayList(page);
    const panel = () => isPhone()
      ? page.getByRole('dialog', { name: 'Create New Task' })
      : page.locator('[data-side-panel="true"]').locator('visible=true').first();
    const openAdd = async () => {
      await tap(page, page.getByRole('button', { name: 'Add task' }).locator('visible=true').first());
      await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
      // The panel's own focus move is done (it would close an open date picker).
      await expect(page.locator('#title')).toBeFocused({ timeout: 5_000 });
    };
    const cancelAdd = async () => {
      await tap(page, panel().getByRole('button', { name: /^Cancel$/ }).first());
      await expect(page.locator('#title')).toHaveCount(0, { timeout: 10_000 });
    };
    const due = (label: string) => panel().getByText(label, { exact: true });
    // Today, Cancel, step to tomorrow: the default moves to 15 Dec (skeptic P4).
    await openAdd();
    await expect(due('Dec 14')).toBeVisible();
    await cancelAdd();
    await step(page, 'next');
    await expect(dayText(page)).toHaveText('Tue 15 Dec');
    await openAdd();
    await expect(due('Dec 15'), 'opened on 15 Dec defaults to 15 Dec').toBeVisible();
    // ...and Create writes that day (local midnight of 15 Dec).
    await page.locator('#title').fill('Added on 15 Dec');
    await tap(page, page.getByRole('button', { name: /^Create Task$/ }));
    await expect.poll(() => server.inserts.length, { timeout: 10_000 }).toBe(1);
    expect(server.inserts[0].due_date).toBe('2026-12-14T20:00:00.000Z');
    await expect(page.locator('#title')).toHaveCount(0, { timeout: 10_000 });
    // Yesterday, Cancel, the Today chip: the default is today again (skeptic P4b).
    await step(page, 'prev');
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await openAdd();
    await expect(due('Dec 13')).toBeVisible();
    await cancelAdd();
    await tap(page, stepper(page).getByTestId('today-stepper-today'));
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    await openAdd();
    await expect(due('Dec 14'), 'back on today the default is 14 Dec').toBeVisible();
    // A date picked by hand stays after Cancel and a day step (ruling 10 Dec).
    await tap(page, due('Dec 14'));
    const cell = page.getByRole('gridcell', { name: '20', exact: true }).and(page.locator(':not(.day-outside)'));
    await tap(page, cell);
    await expect(due('Dec 20')).toBeVisible();
    await tap(page, due('Dec 20'));
    await expect(cell, 'the calendar closed').toHaveCount(0, { timeout: 5_000 });
    await expect(page.locator('#title')).toBeVisible();
    await cancelAdd();
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await openAdd();
    await expect(due('Dec 20'), 'a picked date is kept').toBeVisible();
    await cancelAdd();
    if (isPhone()) return; // the phone panel covers the stepper; the rest needs the desktop banner
    const create = async (title: string, dueIso: string) => {
      await page.locator('#title').fill(title);
      const n = server.inserts.length;
      await tap(page, page.getByRole('button', { name: /^Create Task$/ }));
      await expect.poll(() => server.inserts.length, { timeout: 10_000 }).toBe(n + 1);
      expect(server.inserts[n].due_date, `${title} due`).toBe(dueIso);
      await expect(page.locator('#title')).toHaveCount(0, { timeout: 10_000 });
    };
    // The picked 20 Dec is what Create writes (and Create clears it).
    await openAdd();
    await expect(due('Dec 20')).toBeVisible();
    await create('Picked 20 Dec', '2026-12-19T20:00:00.000Z');
    // Desktop: the stepper stays usable beside the open panel. An automatic date follows the
    // day shown while the panel is open (visible change), and Create writes the day shown.
    await openAdd();
    await expect(due('Dec 13')).toBeVisible();
    await page.locator('#title').fill('Follows the day');
    await step(page, 'next');
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    await expect(due('Dec 14'), 'the automatic date followed to 14 Dec').toBeVisible();
    await step(page, 'next');
    await expect(dayText(page)).toHaveText('Tue 15 Dec');
    await expect(due('Dec 15'), 'the automatic date followed to 15 Dec').toBeVisible();
    await create('Follows the day', '2026-12-14T20:00:00.000Z');
    // A date picked while the panel is open does not move when the day changes.
    await openAdd();
    await expect(due('Dec 15')).toBeVisible();
    await tap(page, due('Dec 15'));
    await tap(page, cell);
    await expect(due('Dec 20')).toBeVisible();
    await tap(page, due('Dec 20'));
    await expect(cell, 'the calendar closed').toHaveCount(0, { timeout: 5_000 });
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    await expect(due('Dec 20'), 'a picked date stays put when the day changes').toBeVisible();
    await create('Picked stays', '2026-12-19T20:00:00.000Z');
  });

  test('(d3) a stepped day never leaves the Today list: Add Task in a project after Cancel defaults to today', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop drawer click; the phone path opens the same AddTaskDialog');
    test.setTimeout(90_000);
    const server = await bootStepperRig(page, context);
    await openTodayList(page);
    const panel = () => page.locator('[data-side-panel="true"]').locator('visible=true').first();
    const openAdd = async () => {
      await tap(page, page.getByRole('button', { name: 'Add task' }).locator('visible=true').first());
      await expect(page.locator('#title')).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#title')).toBeFocused({ timeout: 5_000 });
    };
    const due = (label: string) => panel().getByText(label, { exact: true });
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await openAdd();
    await expect(due('Dec 13')).toBeVisible();
    await tap(page, panel().getByRole('button', { name: /^Cancel$/ }).first());
    await expect(page.locator('#title')).toHaveCount(0, { timeout: 10_000 });
    // Into a project (skeptic P13): the panel opens with today, as on 1fe974c, never 13 Dec.
    await page.getByText('Own project', { exact: true }).locator('visible=true').first().click();
    await expect(stepper(page)).toHaveCount(0, { timeout: 10_000 });
    await openAdd();
    await expect(due('Dec 14'), 'the project panel defaults to today').toBeVisible();
    await expect(due('Dec 13')).toHaveCount(0);
    await page.locator('#title').fill('Project task after stepped day');
    await tap(page, page.getByRole('button', { name: /^Create Task$/ }));
    await expect.poll(() => server.inserts.length, { timeout: 10_000 }).toBe(1);
    expect(server.inserts[0].due_date, 'written as local midnight of today').toBe('2026-12-13T20:00:00.000Z');
    await expect(page.locator('#title')).toHaveCount(0, { timeout: 10_000 });
    // Second way out: the panel left OPEN on 13 Dec while a project is picked in the drawer.
    await page.goto('/app?view=today');
    await expect(stepper(page)).toBeVisible({ timeout: 25_000 });
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await openAdd();
    await expect(due('Dec 13')).toBeVisible();
    // The drawer folds away beside the open panel: the dock's Projects button brings it back.
    await tap(page, page.locator('[data-home-tour-step="projects"]').locator('visible=true').first());
    await page.getByText('Own project', { exact: true }).locator('visible=true').first().click();
    await expect(stepper(page)).toHaveCount(0, { timeout: 10_000 });
    if (!(await page.locator('#title').count())) await openAdd(); // the click closed the panel
    await expect(due('Dec 14'), 'the open panel went back to today in the project').toBeVisible();
    await expect(due('Dec 13')).toHaveCount(0);
    await page.locator('#title').fill('Project task, panel left open');
    await tap(page, page.getByRole('button', { name: /^Create Task$/ }));
    await expect.poll(() => server.inserts.length, { timeout: 10_000 }).toBe(2);
    expect(server.inserts[1].due_date, 'written as local midnight of today').toBe('2026-12-13T20:00:00.000Z');
  });

  test('(e) a reload lands on today', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    await step(page, 'prev');
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await page.reload();
    await expect(stepper(page)).toBeVisible({ timeout: 25_000 });
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    expect(new URL(page.url()).search).not.toMatch(/day=|2026-12/);
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.today.title]));
  });

  test('(f) no stepper in Gantt and Time; Bring never on today or a future day; Grid steps too', async ({ page, context }) => {
    test.setTimeout(90_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    expect(await stepper(page).getByTestId('today-bring').count(), 'no Bring on today').toBe(0);
    await step(page, 'next');
    expect(await stepper(page).getByTestId('today-bring').count(), 'no Bring on tomorrow').toBe(0);
    await step(page, 'prev');
    await step(page, 'prev');
    await expect(stepper(page).getByTestId('today-bring')).toBeVisible();

    const pickView = async (label: 'List' | 'Grid' | 'Gantt' | 'Time') => {
      if (isPhone()) {
        await page.getByTestId('onebar-title').tap();
        const sheet = page.getByTestId('onebar-context-sheet');
        await expect(sheet).toBeVisible({ timeout: 5_000 });
        const v = { List: 'list', Grid: 'grid', Gantt: 'gantt', Time: 'time-tracking' }[label];
        await page.getByTestId(`onebar-view-${v}`).tap();
        await expect(sheet).toHaveCount(0, { timeout: 5_000 });
      } else {
        const seg = page.locator('.lg-seg button', { hasText: label }).locator('visible=true').first();
        await seg.click();
      }
    };
    // Grid: stepper still there and still on yesterday.
    await pickView('Grid');
    await expect(stepper(page)).toBeVisible();
    await expect(dayText(page)).toHaveText('Sun 13 Dec');
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.yOwnA.title, T.yOwnB.title, T.yMyShared.title, T.yForeign.title, T.yForeignUnflagged.title, T.yClone.title]));
    await step(page, 'next');
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
    await expect.poll(() => visibleTitles(page)).toEqual(sorted([T.today.title]));
    await step(page, 'prev');
    await shot(page, 'stepper-grid-yesterday');

    await pickView('Gantt');
    await expect(page.getByTestId(isPhone() ? 'today-stepper-phone' : 'today-stepper-desktop')).toHaveCount(0);
    await pickView('Time');
    await expect(page.getByTestId(isPhone() ? 'today-stepper-phone' : 'today-stepper-desktop')).toHaveCount(0);
    // Back to List: Gantt/Time dropped the picked day, so the list is on today again.
    await pickView('List');
    await expect(dayText(page)).toHaveText('Mon 14 Dec');
  });

  test('(h) desktop: with the Edit pane open on yesterday the banner still fits', async ({ page, context }) => {
    test.skip(isPhone(), 'desktop only: the phone edits in a dialog over the list');
    test.setTimeout(60_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    await step(page, 'prev');
    const row = page.locator('[data-task-card]', { hasText: T.yOwnA.title }).first();
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.hover();
    await row.getByTitle('Edit task').locator('visible=true').first().click();
    await expect(page.locator('#title')).toHaveValue(T.yOwnA.title, { timeout: 8_000 });
    await expectBannerFits(page);
    await shot(page, 'stepper-edit-pane-yesterday');
  });

  test('(g) sizes: phone arrows are at least 44x44; the onebar title still opens its sheet', async ({ page, context }) => {
    test.setTimeout(60_000);
    await bootStepperRig(page, context);
    await openTodayList(page);
    if (isPhone()) {
      for (const id of ['today-stepper-prev', 'today-stepper-next']) {
        const box = await stepper(page).getByTestId(id).boundingBox();
        expect(box, id).not.toBeNull();
        expect(box!.width, `${id} width`).toBeGreaterThanOrEqual(44);
        expect(box!.height, `${id} height`).toBeGreaterThanOrEqual(44);
      }
      // Yesterday (chip + Bring shown): no part over another, all inside the screen width.
      await step(page, 'prev');
      await expect(stepper(page).getByTestId('today-bring')).toBeVisible();
      const ids = ['today-stepper-prev', 'today-stepper-day', 'today-stepper-next', 'today-stepper-today', 'today-bring'];
      const boxes = [];
      for (const id of ids) boxes.push([id, (await stepper(page).getByTestId(id).boundingBox())!] as const);
      for (const [id, b] of boxes) expect(b.x + b.width, `${id} inside 390`).toBeLessThanOrEqual(390);
      for (let i = 0; i < boxes.length; i++) for (let k = i + 1; k < boxes.length; k++) {
        const a = boxes[i][1]; const b = boxes[k][1];
        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(ox > 1 && oy > 1, `${boxes[i][0]} overlaps ${boxes[k][0]}`).toBe(false);
      }
      await page.getByTestId('onebar-title').tap();
      await expect(page.getByTestId('onebar-context-sheet')).toBeVisible({ timeout: 5_000 });
    } else {
      const banner = page.locator('.lg-projbar', { has: page.getByTestId('today-stepper-desktop') }).locator('visible=true');
      await expect(banner).toBeVisible();
      await expect(banner.getByTestId('special-banner-label')).toHaveText('Today');
      await step(page, 'prev');
      await expect(banner.getByTestId('special-banner-label')).toHaveText('Yesterday');
    }
  });
}
