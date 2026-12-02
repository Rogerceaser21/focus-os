// Desktop task list: a task opens and closes with a calm fold, and the clicked row keeps its place
// (Stage 3, Task Experience, 2026-12-02).
//
// Igor's report (screen recording, 2026-12-01): "the big one closes with speed, I can't see where my
// cursor is". A tall open task closed in one frame and the row he had clicked below it jumped 387 to
// 624 px away from the mouse. He approved the mock-up's fix: motion Calm, place-keeping Glide.
//
// Every gesture is a REAL mouse click at coordinates (page.mouse.click); every position is sampled
// on every animation frame by a rAF recorder inside the page.
//
// Plain headless Chromium (this project) draws the panel's backdrop blur in software and shows few
// frames, so the frame-count and per-frame step checks run in WebKit and GPU Chromium through the
// probe hub handoff/evidence/task-experience-2026-12-01/stage3/fold_probe.mjs. This spec asserts
// what does not depend on frame rate: the hold, the glide's end place, no blank gap, reduced motion,
// and that no interruption leaves a stuck inline style or a wrong open task.
//
// LIVE against the real backend as the demo account: rows are zz-prefixed, cleanup deletes exactly
// the ids this run created and the run ends on the demo baseline (3 projects, 7 tasks).
//
// Run: PW_PORT=8095 npx playwright test tests/desktop-task-open-close.spec.ts --project=desktop-mouse
import { test, expect, type Page, type APIRequestContext, type Locator } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const BASE = process.env.WAVE_BASE_URL ?? '';
// credentials and keys are read from the one spec that owns them, never retyped
const OWNER = fs.readFileSync(path.join(HERE, 'project-rollups.spec.ts'), 'utf8');
const grab = (n: string) => OWNER.match(new RegExp(`const ${n} = '([^']+)'`))![1];
const DEMO_EMAIL = grab('DEMO_EMAIL');
const DEMO_PASSWORD = grab('DEMO_PASSWORD');
const SUPABASE_URL = grab('SUPABASE_URL');
const ANON_KEY = grab('ANON_KEY');
const BASELINE_PROJECTS = 3;
const BASELINE_TASKS = 7;

test.use({ actionTimeout: 15000 });
test.describe.configure({ mode: 'serial' });

interface Session { token: string; userId: string }
const hdr = (s: Session, extra: Record<string, string> = {}) => ({ apikey: ANON_KEY, Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', ...extra });
const restSignIn = async (request: APIRequestContext): Promise<Session> => {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, { headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' }, data: { email: DEMO_EMAIL, password: DEMO_PASSWORD } });
  expect(res.ok()).toBeTruthy();
  const b = await res.json();
  return { token: b.access_token, userId: b.user.id };
};
const restInsert = async (request: APIRequestContext, s: Session, table: string, row: Record<string, unknown>) => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/${table}`, { headers: hdr(s, { Prefer: 'return=representation' }), data: row });
  expect(res.ok(), `insert into ${table} (${res.status()})`).toBeTruthy();
  return (await res.json())[0].id as string;
};
const restCount = async (request: APIRequestContext, s: Session, table: string) => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, { headers: hdr(s, { Prefer: 'count=exact' }) });
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

const lines = (head: string, n: number) => [head, ...Array.from({ length: n }, (_, i) => `${i + 1}. Step ${i + 1} of the plan, written out as a full sentence for the test.`)].join('\n');
const STAMP = Date.now().toString(36);
const P = `zz S3 ${STAMP} `;
const TASKS = [
  { key: 'tall', title: 'Plan the Year 8 science fair', description: lines('Science fair for Year 8, Thursday 11 December.', 29) },
  { key: 'short1', title: 'Reply to the parent email', description: 'Parent asked if the trip payment can be split.\nCheck with the finance office first.' },
  { key: 'short2', title: 'Book the minibus', description: 'Two minibuses for 30 pupils on 18 December.\nNeed two drivers.' },
  { key: 'mid', title: 'Rates of reaction practical', description: lines('Prepare the Year 9 practical.', 11) },
  { key: 'tall2', title: 'Write the Term 2 report comments', description: lines('Term 2 report comments.', 29) },
  { key: 'short3', title: 'Mark the 8B quizzes', description: 'Quizzes are in the blue tray.\nEnter the scores in the tracker.' },
  { key: 'short4', title: 'Update the lab safety poster', description: 'New goggles rule.\nPrint on A3 and laminate.' },
  { key: 'short5', title: 'Order new pH paper', description: 'We are down to two packs.\nUse the usual supplier form.' },
] as const;
type Key = typeof TASKS[number]['key'];

let session: Session;
let projectId = '';
const ids = {} as Record<Key, string>;
const created: { table: string; id: string }[] = [];
const results: Record<string, unknown> = {};

const SC = `(() => { const c = [...document.querySelectorAll('[data-task-card]')].find((e) => e.getClientRects().length); let s = c.parentElement; while (s && !/(auto|scroll)/.test(getComputedStyle(s).overflowY)) s = s.parentElement; return s; })()`;
const card = (page: Page, k: Key): Locator => page.locator(`[data-task-card][data-task-id="${ids[k]}"]`).locator('visible=true').first();
const text = (page: Page, k: Key) => card(page, k).locator('p.whitespace-pre-wrap:visible').first();
const meta = (page: Page, k: Key) => card(page, k).locator(':text-is("no date"):visible');
const setScroll = (page: Page, v: number) => page.evaluate(`(() => { const s = ${SC}; s.scrollTop = ${v}; return { st: s.scrollTop, max: s.scrollHeight - s.clientHeight }; })()`) as Promise<{ st: number; max: number }>;
const clickText = async (page: Page, k: Key) => { const b = (await text(page, k).boundingBox())!; await page.mouse.click(b.x + 40, b.y + 8); };
const clickHeader = async (page: Page, k: Key) => { const b = (await card(page, k).boundingBox())!; await page.mouse.click(b.x + 5, b.y + 12); };
const closeAll = async (page: Page) => { await page.mouse.click(1490, 970); await page.waitForTimeout(900); };
const stuck = (page: Page) => page.evaluate(() => ({
  cards: [...document.querySelectorAll<HTMLElement>('[data-task-card]')].filter((e) => e.style.height || e.style.overflow || e.style.opacity).length,
  scrollers: [...document.querySelectorAll<HTMLElement>('.lg-content')].filter((e) => e.style.overflowAnchor).length,
}));
const openKeys = async (page: Page) => {
  const out: Key[] = [];
  for (const t of TASKS) if (await meta(page, t.key).count()) out.push(t.key);
  return out;
};

interface Frame { t: number; st: number; firstOff: number; top: number | null; [k: string]: number | null }
const record = (page: Page, anchor: Key, ms: number) => page.evaluate(([sc, id, ms]) => {
  const s = eval(sc as string) as HTMLElement;
  const q = () => [...document.querySelectorAll<HTMLElement>(`[data-task-card][data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
  const first = s.firstElementChild as HTMLElement;
  const frames: unknown[] = []; const t0 = performance.now();
  (window as unknown as { __rec: Promise<unknown[]> }).__rec = new Promise((res) => {
    const tick = () => {
      const a = q();
      frames.push({ t: performance.now() - t0, st: s.scrollTop, firstOff: first.getBoundingClientRect().top - s.getBoundingClientRect().top, top: a ? a.getBoundingClientRect().top : null });
      if (performance.now() - t0 < (ms as number)) requestAnimationFrame(tick); else res(frames);
    };
    requestAnimationFrame(tick);
  });
}, [SC, ids[anchor], ms] as const);
const collect = (page: Page) => page.evaluate(() => (window as unknown as { __rec: Promise<Frame[]> }).__rec);

test.beforeAll(async ({ request }) => {
  session = await restSignIn(request);
  expect(await restCount(request, session, 'focusos_projects'), 'demo account starts on its baseline').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, session, 'focusos_tasks')).toBe(BASELINE_TASKS);
  projectId = await restInsert(request, session, 'focusos_projects', { name: P + 'Fold', color: '#0ea5e9', user_id: session.userId });
  created.push({ table: 'focusos_projects', id: projectId });
  for (const t of [...TASKS].reverse()) {
    ids[t.key] = await restInsert(request, session, 'focusos_tasks', { user_id: session.userId, project_id: projectId, title: P + t.title, description: t.description, status: 'todo', priority: 'urgent' });
    created.unshift({ table: 'focusos_tasks', id: ids[t.key] });
    await new Promise((r) => setTimeout(r, 25));
  }
});

test.afterAll(async ({ request }) => {
  const s = await restSignIn(request);
  const failures: string[] = [];
  for (const c of created) {
    const res = await request.delete(`${SUPABASE_URL}/rest/v1/${c.table}?id=eq.${c.id}`, { headers: hdr(s, { Prefer: 'return=representation' }) });
    const rows = res.ok() ? await res.json() : [];
    if (rows.length !== 1) failures.push(`${c.table} ${c.id}`);
  }
  expect(failures, 'every seeded row is deleted').toEqual([]);
  expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
});

let page: Page;
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1512, height: 982 } });
  page = await ctx.newPage();
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
  await page.goto(`${BASE}/app?view=${projectId}`);
  await card(page, 'tall').waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500); await page.keyboard.press('Escape');
  const compact = page.locator('.lg-density button', { hasText: 'Compact' }).first();
  if (await compact.count()) await compact.click();
  await page.waitForTimeout(400);
});
test.afterAll(async () => { await page?.context().close(); });

/** Tall task open at the top, list scrolled to `st`, click the row below it. */
const tallThenClick = async (st: number | 'hold') => {
  await closeAll(page); await setScroll(page, 0);
  const hClosed = (await card(page, 'tall').boundingBox())!.height;
  await clickText(page, 'tall'); await page.waitForTimeout(900);
  await expect(meta(page, 'tall')).toHaveCount(1);
  const fold = (await card(page, 'tall').boundingBox())!.height - hClosed;
  const geo = await setScroll(page, 0);
  const target = st === 'hold' ? Math.min(geo.max, Math.round(fold + 40)) : st;
  const got = await setScroll(page, target);
  await page.waitForTimeout(250);
  await record(page, 'short1', 1300);
  await clickText(page, 'short1');
  const frames = await collect(page);
  await page.waitForTimeout(300);
  const y0 = frames[0].top!;
  const tops = frames.map((f) => f.top!);
  return {
    fold, st: got.st, y0, yEnd: tops[tops.length - 1],
    maxDeviation: Math.max(...tops.map((y) => Math.abs(y - y0))),
    stEnd: frames[frames.length - 1].st, firstOffEnd: frames[frames.length - 1].firstOff,
    minFirstOff: Math.min(...frames.map((f) => f.firstOff)), frames: frames.length,
  };
};

test('hold: the list can absorb the fold, the clicked row moves 8 px or less on every frame', async () => {
  const r = await tallThenClick('hold');
  results.hold = r;
  expect(r.st, 'the list is scrolled far enough to absorb the fold').toBeGreaterThanOrEqual(r.fold);
  expect(r.maxDeviation).toBeLessThanOrEqual(8);
  expect(await openKeys(page)).toEqual(['short1']);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
});

test('glide: the list cannot absorb the fold, the row lands at its final place with no gap at the top', async () => {
  await setScroll(page, 0); await closeAll(page);
  const restOff = await page.evaluate(`(() => { const s = ${SC}; s.scrollTop = 0; return s.firstElementChild.getBoundingClientRect().top - s.getBoundingClientRect().top; })()`) as number;
  const r = await tallThenClick(160);
  results.glide160 = { ...r, restOff };
  expect(r.st).toBe(160);
  expect(r.stEnd, 'the list ends scrolled to the very top').toBe(0);
  expect(Math.abs(r.firstOffEnd - restOff), 'no blank gap is left above the first row').toBeLessThanOrEqual(1);
  expect(r.minFirstOff, 'never a gap during the glide either').toBeLessThanOrEqual(restOff + 1);
  // the row travels exactly what scroll could not absorb
  expect(Math.abs((r.y0 - r.yEnd) - (r.fold - 160))).toBeLessThanOrEqual(8);
  expect(await openKeys(page)).toEqual(['short1']);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
});

test('reduced motion: the change is instant and ends in the same place as hold and glide', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    const hold = await tallThenClick('hold');
    const glide = await tallThenClick(160);
    const animated = results as { hold: { yEnd: number; stEnd: number }; glide160: { yEnd: number; stEnd: number } };
    expect(hold.maxDeviation).toBeLessThanOrEqual(1);
    expect(Math.abs(hold.yEnd - animated.hold.yEnd)).toBeLessThanOrEqual(1);
    expect(Math.abs(hold.stEnd - animated.hold.stEnd)).toBeLessThanOrEqual(1);
    expect(Math.abs(glide.yEnd - animated.glide160.yEnd)).toBeLessThanOrEqual(1);
    expect(glide.stEnd).toBe(0);
    // instant: the tall task's height takes no in-between value
    await closeAll(page); await setScroll(page, 0);
    const b = (await text(page, 'tall2').boundingBox())!;
    await page.evaluate(([id]) => {
      const out: number[] = []; const t0 = performance.now();
      const q = () => [...document.querySelectorAll<HTMLElement>(`[data-task-card][data-task-id="${id}"]`)].find((e) => e.getClientRects().length)!;
      (window as unknown as { __recH: Promise<number[]> }).__recH = new Promise((res) => { const tick = () => { out.push(Math.round(q().getBoundingClientRect().height)); if (performance.now() - t0 < 900) requestAnimationFrame(tick); else res(out); }; requestAnimationFrame(tick); });
    }, [ids.tall2]);
    await page.mouse.click(b.x + 40, b.y + 8);
    const heights = await page.evaluate(() => (window as unknown as { __recH: Promise<number[]> }).__recH);
    const from = heights[0], to = heights[heights.length - 1];
    expect(to).toBeGreaterThan(from + 100);
    expect(heights.filter((h) => h !== from && h !== to), 'no in-between height').toEqual([]);
    expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});

test('interruptions never leave a stuck style or the wrong task open', async ({ request }) => {
  // (a) a third task clicked while the first closes and the second opens
  await closeAll(page); await setScroll(page, 0);
  await clickText(page, 'tall'); await page.waitForTimeout(900);
  await setScroll(page, 160); await page.waitForTimeout(200);
  await clickText(page, 'short1');
  await page.waitForTimeout(120);
  await clickText(page, 'short2');
  await page.waitForTimeout(1200);
  expect(await openKeys(page), '(a) third task wins').toEqual(['short2']);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });

  // (b) the same task clicked again mid-open: it closes from where it is
  await closeAll(page); await setScroll(page, 0);
  await clickText(page, 'tall2');
  await page.waitForTimeout(100);
  await clickHeader(page, 'tall2');
  await page.waitForTimeout(1200);
  expect(await openKeys(page), '(b) open then close mid-fold ends closed').toEqual([]);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });

  // (c) the same task clicked again mid-close: it re-opens, for reading (not typing)
  await clickText(page, 'tall2'); await page.waitForTimeout(900);
  await clickHeader(page, 'tall2');
  await page.waitForTimeout(100);
  await clickText(page, 'tall2');
  await page.waitForTimeout(1200);
  expect(await openKeys(page), '(c) close then re-open mid-fold ends open').toEqual(['tall2']);
  await expect(card(page, 'tall2').locator('textarea:visible'), '(c) re-open is the read view, not the editor').toHaveCount(0);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });

  // (d) a list re-render mid-fold: realtime update of another row + a focus refetch
  await closeAll(page); await setScroll(page, 0);
  await clickText(page, 'tall'); await page.waitForTimeout(900);
  await setScroll(page, 160); await page.waitForTimeout(200);
  await record(page, 'short1', 1500);
  await clickText(page, 'short1');
  await page.waitForTimeout(60);
  const patch = request.patch(`${SUPABASE_URL}/rest/v1/focusos_tasks?id=eq.${ids.short4}`, { headers: hdr(session), data: { title: P + 'Update the lab safety poster (edited)' } });
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
  expect((await patch).ok()).toBeTruthy();
  const frames = await collect(page);
  await page.waitForTimeout(1500);
  expect(await openKeys(page), '(d) the clicked task is open after the re-render').toEqual(['short1']);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
  expect(frames[frames.length - 1].st, '(d) the glide still ends at the top').toBe(0);
  await closeAll(page);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
});

test('a scroll made from outside while a fold runs is kept, never written back', async () => {
  // Fix round 2026-12-02: the hold wrote its own scroll position every frame, so a scroll from
  // outside mid-fold (mouse wheel, scrollIntoView) was undone on the next frame (paste spec (k)
  // dropped onto a spot the list had just been scrolled away from).
  await closeAll(page); await setScroll(page, 0); await page.waitForTimeout(200);
  await clickText(page, 'tall2');
  const r = await page.evaluate(([sc, id]) => new Promise<{ before: number; after: number; folding: boolean }>((res) => {
    const s = eval(sc as string) as HTMLElement;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = [...document.querySelectorAll<HTMLElement>(`[data-task-card][data-task-id="${id}"]`)].find((e) => e.getClientRects().length)!;
      const before = s.scrollTop; s.scrollTop = before + 150;
      res({ before, after: s.scrollTop, folding: !!c.style.height });
    }));
  }), [SC, ids.tall2]);
  await page.waitForTimeout(900);
  const final = await page.evaluate(`(() => ${SC}.scrollTop)()`) as number;
  results.outsideScroll = { ...r, final };
  expect(r.folding, 'the outside scroll happened while the open fold was running').toBe(true);
  expect(r.after - r.before).toBeGreaterThan(100);
  expect(Math.abs(final - r.after), 'the outside scroll is kept').toBeLessThanOrEqual(2);
  expect(await openKeys(page)).toEqual(['tall2']);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
});

test('Full and Minimal densities and Grid view: no fold, no stuck style, no page error', async () => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await closeAll(page); await setScroll(page, 0);
  for (const d of ['Full', 'Minimal'] as const) {
    await page.locator('.lg-density button', { hasText: d }).first().click();
    await page.waitForTimeout(500);
    const before = (await card(page, 'tall2').boundingBox())!.height;
    const b = (await card(page, 'tall2').boundingBox())!;
    await page.mouse.click(b.x + b.width - 40, b.y + b.height - 4);
    await page.waitForTimeout(60);
    expect(await stuck(page), `${d}: no fold styles mid-click`).toEqual({ cards: 0, scrollers: 0 });
    await page.waitForTimeout(600);
    expect(Math.abs((await card(page, 'tall2').boundingBox())!.height - before), `${d}: the card keeps its shape`).toBeLessThanOrEqual(1);
    expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
  }
  await page.locator('.lg-density button', { hasText: 'Compact' }).first().click();
  await page.waitForTimeout(400);
  await page.locator('.lg-seg button:visible', { hasText: /^Grid$/ }).first().click();
  await page.waitForTimeout(800);
  expect(await page.locator('.lg-grid-card:visible').count(), 'grid view shows its cards').toBeGreaterThan(0);
  expect(await stuck(page)).toEqual({ cards: 0, scrollers: 0 });
  await page.locator('.lg-seg button:visible', { hasText: /^List$/ }).first().click();
  await page.waitForTimeout(600);
  await clickText(page, 'short1'); await page.waitForTimeout(900);
  expect(await openKeys(page), 'back in the list, Compact still opens one task').toEqual(['short1']);
  expect(errors).toEqual([]);
});

test.afterAll(() => {
  const dir = process.env.STAGE3_EVIDENCE;
  if (dir) fs.writeFileSync(path.join(dir, 'spec-open-close-results.json'), JSON.stringify(results, null, 1));
});
