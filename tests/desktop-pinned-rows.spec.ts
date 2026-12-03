// The Pinned group must read as ONE flat list (2026-12-01).
//
// Igor's report (screenshot, 2026-12-01): "when I pin something... it pins it
// like a sub project or something". His "Pinned (4)" showed one row with its
// folder icon further LEFT than the other three, so the three read as children
// of the first.
//
// Mechanism: a pinned TOP-LEVEL project renders through renderProjectBlock,
// whose row carries the tree gutter (a 22px chevron or spacer plus a 4px gap)
// whenever any parent in the tree has sub-projects. A pinned SUB-project whose
// parent is not pinned rendered as a bare shortcut Button with no gutter, so
// its folder icon sat 26px left of every other pinned row (measured 39 vs 65).
//
// LIVE against the real backend as the Apple-review demo account, like
// tests/desktop-task-drag-select.spec.ts: rows are "zz Pin"-prefixed and
// stamped, cleanup deletes exactly the ids this run created and proves each
// delete, and the run ends on the demo account's pristine baseline (3 projects,
// 7 tasks, every baseline pinned_at null).
//
// Run: PW_PORT=8095 npx playwright test tests/desktop-pinned-rows.spec.ts --project=desktop-mouse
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

const restInsertProject = async (request: APIRequestContext, s: Session, row: Record<string, unknown>): Promise<string> => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/focusos_projects`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
    data: row,
  });
  expect(res.ok(), `insert project must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  expect(rows.length, 'insert must return the new row').toBe(1);
  return rows[0].id as string;
};

/** Pin = PATCH pinned_at with the single filter id=eq.<id> (never or=/and= on a PATCH). */
const restPin = async (request: APIRequestContext, s: Session, id: string, pinnedAt: string) => {
  const res = await request.patch(`${SUPABASE_URL}/rest/v1/focusos_projects?id=eq.${id}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
    data: { pinned_at: pinnedAt },
  });
  expect(res.ok(), `pin ${id} must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  expect(rows.length, `pin ${id} must touch exactly one row`).toBe(1);
};

const restDelete = async (request: APIRequestContext, s: Session, id: string): Promise<string | null> => {
  const res = await request.delete(`${SUPABASE_URL}/rest/v1/focusos_projects?id=eq.${id}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
  });
  if (!res.ok()) return `focusos_projects ${id}: HTTP ${res.status()}`;
  const rows = await res.json();
  return rows.length === 1 ? null : `focusos_projects ${id}: delete removed ${rows.length} rows`;
};

const restCount = async (request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks'): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
    headers: restHeaders(s, { Prefer: 'count=exact' }),
  });
  expect(res.ok(), `counting ${table} must succeed (${res.status()})`).toBeTruthy();
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

const restPinnedCount = async (request: APIRequestContext, s: Session): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_projects?select=id&pinned_at=not.is.null`, {
    headers: restHeaders(s),
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).length;
};

const signIn = async (page: Page) => {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
};

const pinnedList = (page: Page): Locator => page.locator('[data-testid="pinned-projects-list"]');

const openDrawer = async (page: Page) => {
  const drawer = page.getByLabel('Projects');
  if ((await drawer.count()) === 0) return;
  if ((await drawer.getAttribute('data-state').catch(() => null)) === 'open') return;
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(drawer).toHaveAttribute('data-state', 'open', { timeout: 5000 });
};

/** Wait until the pinned list stops moving (the drawer slides in on phone). */
const settle = async (page: Page) => {
  const deadline = Date.now() + 10000;
  let last = Number.NaN;
  while (Date.now() < deadline) {
    const x = (await pinnedList(page).boundingBox())?.x ?? -1;
    if (x >= 0 && Math.abs(x - last) < 0.5) return;
    last = x;
    await page.waitForTimeout(120);
  }
  throw new Error('the pinned list never settled at a stable on-screen position');
};

/** The pinned group's row for a project: the block row for a pinned parent, the shortcut row for a pinned sub. */
const pinnedRow = (page: Page, id: string, kind: 'block' | 'sub'): Locator =>
  kind === 'block'
    ? pinnedList(page).locator(`[data-testid="project-block-${id}"] [data-testid="select-project-${id}"]`).first()
    : pinnedList(page).locator(`[data-testid="pinned-row-${id}"]`);

const iconX = async (row: Locator): Promise<number> => {
  const b = await row.locator('svg').first().boundingBox();
  if (!b) throw new Error('folder icon has no box');
  return Math.round(b.x * 10) / 10;
};

test.describe('Pinned group: every pinned row shares one left edge', () => {
  let s: Session;
  const created: string[] = [];
  const stamp = Date.now().toString().slice(-6);
  const ids = { a: '', a1: '', a2: '', b: '', c: '', c1: '', p: '', p1: '', lp: '', lp1: '' };
  const names = {
    a: `zz Pin A ${stamp}`, a1: `zz Pin A1 ${stamp}`, a2: `zz Pin A2 ${stamp}`,
    b: `zz Pin B ${stamp}`, c: `zz Pin C ${stamp}`, c1: `zz Pin C1 ${stamp}`,
    p: `zz Pin Parent ${stamp}`, p1: `zz Pin PSub ${stamp}`,
    lp: `zz Pin LongParent ${stamp} `.padEnd(60, 'P'), lp1: `zz Pin LongSub ${stamp} `.padEnd(60, 'S'),
  };

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    const mk = async (name: string, parent: string | null, color: string) => {
      const id = await restInsertProject(request, s, { name, color, user_id: s.userId, parent_project_id: parent });
      created.push(id);
      console.log(`[pinned-rows] created ${id} ${name}`);
      return id;
    };
    ids.a = await mk(names.a, null, '#3b82f6');
    ids.a1 = await mk(names.a1, ids.a, '#10b981');
    ids.a2 = await mk(names.a2, ids.a, '#f59e0b');
    ids.b = await mk(names.b, null, '#ef4444');
    ids.c = await mk(names.c, null, '#8b5cf6');
    ids.c1 = await mk(names.c1, ids.c, '#ec4899');
    const t0 = Date.UTC(2026, 11, 1, 8, 0, 0);
    await restPin(request, s, ids.a, new Date(t0).toISOString());
    await restPin(request, s, ids.c1, new Date(t0 + 1000).toISOString());
    await restPin(request, s, ids.b, new Date(t0 + 2000).toISOString());
    // Pinned sub-projects whose parents are NOT pinned: the shortcut row names its parent.
    ids.p = await mk(names.p, null, '#06b6d4');
    ids.p1 = await mk(names.p1, ids.p, '#84cc16');
    ids.lp = await mk(names.lp, null, '#f97316');
    ids.lp1 = await mk(names.lp1, ids.lp, '#a855f7');
    await restPin(request, s, ids.p1, new Date(t0 + 3000).toISOString());
    await restPin(request, s, ids.lp1, new Date(t0 + 4000).toISOString());
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    // Subs first, so no delete depends on a cascade.
    for (const id of [ids.a1, ids.a2, ids.c1, ids.p1, ids.lp1, ids.a, ids.b, ids.c, ids.p, ids.lp]) {
      if (!id) continue;
      const l = await restDelete(request, s, id);
      if (l) leaks.push(l);
    }
    for (const id of created) {
      if (![ids.a1, ids.a2, ids.c1, ids.p1, ids.lp1, ids.a, ids.b, ids.c, ids.p, ids.lp].includes(id)) {
        const l = await restDelete(request, s, id);
        if (l) leaks.push(l);
      }
    }
    expect(leaks, 'every row this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
    expect(await restPinnedCount(request, s), 'no baseline project is pinned').toBe(0);
    console.log('[pinned-rows] cleanup clean, baseline 3 projects / 7 tasks / 0 pinned');
  });

  const measure = async (page: Page) => {
    await expect(pinnedRow(page, ids.a, 'block')).toBeVisible({ timeout: 20000 });
    await expect(pinnedRow(page, ids.b, 'block')).toBeVisible();
    await expect(pinnedRow(page, ids.c1, 'sub')).toBeVisible();
    await settle(page);
    const x = {
      a: await iconX(pinnedRow(page, ids.a, 'block')),
      b: await iconX(pinnedRow(page, ids.b, 'block')),
      c1: await iconX(pinnedRow(page, ids.c1, 'sub')),
      a1: await iconX(pinnedList(page).locator(`[data-testid="select-project-${ids.a1}"]`)),
      a2: await iconX(pinnedList(page).locator(`[data-testid="select-project-${ids.a2}"]`)),
    };
    console.log(`[pinned-rows] folder icon x: A ${x.a}, B ${x.b}, C1 (pinned sub) ${x.c1}, A1 ${x.a1}, A2 ${x.a2}`);
    return x;
  };

  const expectAligned = (x: Awaited<ReturnType<typeof measure>>) => {
    const where = `A ${x.a}, B ${x.b}, C1 ${x.c1}`;
    expect(Math.abs(x.b - x.a), `pinned parents share one left edge (${where})`).toBeLessThanOrEqual(1);
    expect(Math.abs(x.c1 - x.a), `the pinned sub shortcut shares the pinned parents' left edge (${where})`).toBeLessThanOrEqual(1);
    expect(x.a1, `A's own sub A1 stays nested, further right than A (${x.a1} vs ${x.a})`).toBeGreaterThan(x.a + 8);
    expect(x.a2, `A's own sub A2 stays nested, further right than A (${x.a2} vs ${x.a})`).toBeGreaterThan(x.a + 8);
  };


  /** (d) The pinned sub shortcut names its (unpinned) parent; same 40 px row and 65 px icon; long names never overflow. */
  const checkParentCaption = async (page: Page, where: string) => {
    await expect(pinnedRow(page, ids.p1, 'sub')).toBeVisible({ timeout: 20000 });
    await expect(pinnedRow(page, ids.lp1, 'sub')).toBeVisible();
    await settle(page);
    const cap = (id: string) => pinnedList(page).locator(`[data-testid="pinned-row-parent-${id}"]`);
    await expect(cap(ids.p1)).toHaveText(`in ${names.p}`);
    await expect(cap(ids.c1)).toHaveText(`in ${names.c}`);
    // no caption on a pinned top-level project, none on a sub shown under its own pinned parent
    await expect(pinnedList(page).locator(`[data-testid="project-block-${ids.a}"] [data-testid^="pinned-row-parent-"]`)).toHaveCount(0);
    await expect(pinnedList(page).locator(`[data-testid="project-block-${ids.b}"] [data-testid^="pinned-row-parent-"]`)).toHaveCount(0);
    await expect(cap(ids.a1)).toHaveCount(0);
    const refX = await iconX(pinnedRow(page, ids.b, 'block'));
    for (const id of [ids.p1, ids.lp1]) {
      const row = pinnedRow(page, id, 'sub');
      const rb = (await row.boundingBox())!;
      const fx = await iconX(row);
      console.log(`[pinned-rows] ${where} ${id === ids.p1 ? 'short' : 'long'}: row h ${rb.height}, icon x ${fx} (B ${refX}), caption "${await cap(id).textContent()}"`);
      expect(Math.abs(rb.height - 40), `${where}: row height ${rb.height}`).toBeLessThanOrEqual(1);
      expect(Math.abs(fx - 65), `${where}: folder icon x ${fx}`).toBeLessThanOrEqual(1);
      expect(Math.abs(fx - refX), `${where}: icon x matches pinned parent rows`).toBeLessThanOrEqual(1);
      for (const child of await row.locator(':scope > *').all()) {
        const cb = (await child.boundingBox())!;
        expect(cb.x + cb.width, `${where}: child right edge ${cb.x + cb.width} inside row right edge ${rb.x + rb.width}`).toBeLessThanOrEqual(rb.x + rb.width + 0.5);
        expect(cb.height, `${where}: child stays one line`).toBeLessThanOrEqual(40);
      }
    }
    // the long caption and the long name are both cut with an ellipsis, not wrapped
    const trunc = await pinnedRow(page, ids.lp1, 'sub').locator('span.truncate').evaluateAll((els) =>
      els.map((e) => ({ cut: e.scrollWidth > e.clientWidth, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) })));
    console.log(`[pinned-rows] ${where} long spans: ${JSON.stringify(trunc)}`);
    expect(trunc.length).toBe(2);
    for (const t of trunc) { expect(t.cut, `${where}: long text is truncated`).toBe(true); expect(t.lines).toBe(1); }
  };

  test.describe('desktop 1512x982', () => {
    test.beforeEach(async ({ page }) => {
      await signIn(page);
      await page.goto(`${BASE}/app`);
      await openDrawer(page);
    });

    test('(a) pinned parents and the pinned sub shortcut put their folder icon at the same x', async ({ page }) => {
      const x = await measure(page);
      const box = await pinnedList(page).locator('..').boundingBox();
      if (box) {
        await page.screenshot({
          path: process.env.PINS_SHOT ?? 'test-results/pins-shot.png',
          clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: box.width + 16, height: box.height + 16 },
        });
      }
      expectAligned(x);
    });

    test('(d) a pinned sub with an unpinned parent names the parent on its row', async ({ page }) => {
      await checkParentCaption(page, 'desktop');
    });

    test('(b) the pinned sub shortcut is the same height as a pinned parent row and a real click selects it', async ({ page }) => {
      await measure(page);
      const hA = (await pinnedRow(page, ids.a, 'block').boundingBox())!.height;
      const hB = (await pinnedRow(page, ids.b, 'block').boundingBox())!.height;
      const sub = pinnedRow(page, ids.c1, 'sub');
      const sb = (await sub.boundingBox())!;
      console.log(`[pinned-rows] row heights: A ${hA}, B ${hB}, C1 shortcut ${sb.height}`);
      expect(Math.abs(sb.height - hA), `shortcut height ${sb.height} vs parent row ${hA}`).toBeLessThanOrEqual(1);
      // Same button box as a childless pinned parent (B): same left and right edge,
      // so the hover and selected backgrounds cover exactly the same area.
      const bb = (await pinnedRow(page, ids.b, 'block').boundingBox())!;
      console.log(`[pinned-rows] button edges: B ${bb.x}..${bb.x + bb.width}, C1 ${sb.x}..${sb.x + sb.width}`);
      expect(Math.abs(sb.x - bb.x), 'shortcut button left edge = pinned parent button left edge').toBeLessThanOrEqual(1);
      expect(Math.abs(sb.x + sb.width - (bb.x + bb.width)), 'shortcut button right edge = pinned parent button right edge').toBeLessThanOrEqual(1);
      await page.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2);
      const bar = page.locator('.lg-projbar').first();
      await expect(bar).toContainText(names.c1, { timeout: 10000 });
      await expect(page.locator('[data-testid="desktop-parent-name"]').first()).toHaveText(names.c);
    });
  });

  test.describe('phone 390x844 touch', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('(c) the Projects drawer shows the same single left edge', async ({ page }) => {
      await signIn(page);
      await page.goto(`${BASE}/app`);
      await page.waitForTimeout(1500);
      expect(page.viewportSize()?.width, 'this case runs at phone width').toBe(390);
      await openDrawer(page);
      const x = await measure(page);
      const box = await pinnedList(page).locator('..').boundingBox();
      if (box) {
        await page.screenshot({
          path: (process.env.PINS_SHOT ?? 'test-results/pins-shot.png').replace('.png', '-phone.png'),
          clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(390 - Math.max(0, box.x - 8), box.width + 16), height: box.height + 16 },
        });
      }
      expectAligned(x);
      // The icon x alone would also pass a margin-only nudge of the old bare
      // button; the row itself must match a pinned parent's row edge for edge.
      const sb = (await pinnedRow(page, ids.c1, 'sub').boundingBox())!;
      const bb = (await pinnedRow(page, ids.b, 'block').boundingBox())!;
      expect(Math.abs(sb.height - bb.height), `phone: shortcut height ${sb.height} vs parent row ${bb.height}`).toBeLessThanOrEqual(1);
      expect(Math.abs(sb.x - bb.x), 'phone: shortcut button left edge = pinned parent button left edge').toBeLessThanOrEqual(1);
      expect(Math.abs(sb.x + sb.width - (bb.x + bb.width)), 'phone: shortcut button right edge = pinned parent button right edge').toBeLessThanOrEqual(1);
    });

    test('(e) the phone drawer names the parent on a pinned sub row', async ({ page }) => {
      await signIn(page);
      await page.goto(`${BASE}/app`);
      await page.waitForTimeout(1500);
      expect(page.viewportSize()?.width, 'this case runs at phone width').toBe(390);
      await openDrawer(page);
      await checkParentCaption(page, 'phone');
    });
  });
});
