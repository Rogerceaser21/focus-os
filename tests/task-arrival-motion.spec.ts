// Task list: a task that ARRIVES in a list that is already on screen eases in (Stage 5.1, Task
// Experience, 2026-12-06). Before, the list jumped by a whole row in one frame.
//
// Visual only: nothing here changes what is saved. The motion lives in src/lib/taskArrival.ts and is
// started by DraggableTaskList's layout effect.
//
// Two viewports: desktop-mouse at 1335x792 and mobile-touch at 390x844 (this one file runs under both
// projects, see playwright.config.ts). LIVE against the real backend as the demo account: rows are
// zz-prefixed in their own project, cleanup deletes exactly that project's rows and the run ends on the
// demo baseline (3 projects, 7 tasks).
//
// How a frame is judged: a lean per-frame sampler (rAF, every element looked up once) records the new
// card's height and opacity and the top of the row below it. A MutationObserver installed before the
// page loads counts every write of an inline height / opacity on any [data-task-card]: the "animates
// nothing" cases assert that count stays 0.
//
// Run: PW_PORT=8095 npx playwright test tests/task-arrival-motion.spec.ts
import { test, expect, type Page } from '@playwright/test';
import {
  signIn, restSignIn, restInsert, restCount, onebarPick, restHeaders,
  BASELINE_PROJECTS, BASELINE_TASKS, SUPABASE_URL, type Session,
} from './helpers/readViewEnv';

test.use({ actionTimeout: 15000 });
test.describe.configure({ mode: 'serial' });
test.setTimeout(90_000);

const STAMP = Date.now().toString(36);
const NAME = `zz S51 ${STAMP}`;
let s: Session;
let projectId = '';
let seq = 0;

const T = (n: string) => `${NAME} ${n}`;

/** One arriving task, inserted straight into the database: it reaches the page through realtime. */
/** Every arriving row sorts ABOVE every row this run made before (it lands first in its group). */
let topSeq = 0;
const top = () => -(1000 + ++topSeq * 100);
const insertViaRest = async (request: Parameters<typeof restInsert>[0], title: string, sortOrder = top()) =>
  restInsert(request, s, 'focusos_tasks', {
    user_id: s.userId, project_id: projectId, title, description: 'Arrival body text', status: 'todo', priority: 'medium', sort_order: sortOrder,
  });

test.beforeAll(async ({ request }) => {
  s = await restSignIn(request);
  expect(await restCount(request, s, 'focusos_projects'), 'demo starts on its baseline').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, s, 'focusos_tasks')).toBe(BASELINE_TASKS);
  projectId = await restInsert(request, s, 'focusos_projects', { name: NAME, color: '#14b8a6', user_id: s.userId });
  for (let i = 1; i <= 3; i++) {
    await restInsert(request, s, 'focusos_tasks', {
      user_id: s.userId, project_id: projectId, title: T(`seed ${i}`), description: `Seed body ${i}`, status: 'todo', priority: 'medium', sort_order: i * 10,
    });
  }
});

test.afterAll(async ({ request }) => {
  const sess = await restSignIn(request);
  const del = await request.delete(`${SUPABASE_URL}/rest/v1/focusos_tasks?project_id=eq.${projectId}`, { headers: restHeaders(sess, { Prefer: 'return=representation' }) });
  expect(del.ok(), 'this run\'s task rows are deleted').toBeTruthy();
  const delP = await request.delete(`${SUPABASE_URL}/rest/v1/focusos_projects?id=eq.${projectId}`, { headers: restHeaders(sess, { Prefer: 'return=representation' }) });
  expect(delP.ok(), 'this run\'s project is deleted').toBeTruthy();
  expect(await restCount(request, sess, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, sess, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
});

// ---- in-page helpers ---------------------------------------------------------------------------

const WATCH = `(() => {
  const w = { writes: 0, ids: [] };
  window.__arrivalW = w;
  const mo = new MutationObserver((recs) => {
    for (const r of recs) {
      const t = r.target;
      if (t.nodeType === 1 && t.hasAttribute && t.hasAttribute('data-task-card')) {
        const cur = t.getAttribute('style') || ''; const old = r.oldValue || '';
        if (/opacity|height/.test(cur + ' ' + old)) { w.writes++; w.ids.push(t.getAttribute('data-task-id')); }
      }
    }
  });
  mo.observe(document, { subtree: true, attributes: true, attributeFilter: ['style'], attributeOldValue: true });
})();`;

const isDesktop = () => test.info().project.name === 'desktop-mouse';

const watchWrites = (page: Page) => page.evaluate(() => (window as unknown as { __arrivalW: { writes: number; ids: string[] } }).__arrivalW);
const resetWrites = (page: Page) => page.evaluate(() => { const w = (window as unknown as { __arrivalW: { writes: number; ids: string[] } }).__arrivalW; w.writes = 0; w.ids = []; });

const stuck = (page: Page) => page.evaluate(() => ({
  cards: [...document.querySelectorAll<HTMLElement>('[data-task-card], [data-prio-head]')].filter((e) => e.style.height || e.style.overflow || e.style.opacity || e.style.top || e.style.position || e.style.paddingTop || e.style.paddingBottom || e.style.borderTopWidth || e.style.borderBottomWidth).length,
}));


interface Fr { t: number; h: number | null; op: number | null; below: number | null; top?: number | null }
/** Start a lean sampler on the cards with these titles; the card element is looked up ONCE per title. */
const startSampler = (page: Page, titles: string[]) => page.evaluate((titles) => {
  const out: Record<string, Fr[]> = {}; titles.forEach((t) => { out[t] = []; });
  const el: Record<string, HTMLElement | null> = {}; const below: Record<string, HTMLElement | null> = {};
  const t0 = performance.now();
  const w = window as unknown as { __samp: { stop: boolean; out: Record<string, Fr[]> } };
  w.__samp = { stop: false, out };
  const find = (title: string) => {
    for (const c of document.querySelectorAll<HTMLElement>('[data-task-card]')) {
      if (c.getClientRects().length && c.textContent && c.textContent.includes(title)) return c;
    }
    return null;
  };
  const tick = () => {
    for (const title of titles) {
      if (!el[title]) {
        el[title] = find(title);
        if (el[title]) {
          const wrap = el[title]!.parentElement?.parentElement; // card > flex-1 div > row wrapper
          const next = wrap?.nextElementSibling as HTMLElement | null;
          below[title] = next ? next.querySelector<HTMLElement>('[data-task-card]') : null;
        }
      }
      const e = el[title];
      const t = performance.now() - t0;
      if (!e || !e.isConnected) { out[title].push({ t, h: null, op: null, below: null, top: null }); continue; }
      const b = below[title];
      out[title].push({ t, h: e.getBoundingClientRect().height, top: e.getBoundingClientRect().top, op: parseFloat(getComputedStyle(e).opacity), below: b ? b.getBoundingClientRect().top : null });
    }
    if (!w.__samp.stop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, titles);
const stopSampler = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __samp: { stop: boolean; out: Record<string, Fr[]> } };
  w.__samp.stop = true; return w.__samp.out;
});

/** Numbers for one card's frames. Frames before the card exists carry h = null. */
const analyse = (frames: Fr[]) => {
  const seen = frames.filter((f) => f.h !== null);
  if (!seen.length) return null;
  const finalH = seen[seen.length - 1].h!;
  const first = seen[0];
  const full = seen.find((f) => f.h! >= finalH - 0.6 && f.op! >= 0.99);
  const inH = new Set(seen.filter((f) => f.h! > 1 && f.h! < finalH - 1).map((f) => Math.round(f.h!)));
  const inO = new Set(seen.filter((f) => f.op! > 0.02 && f.op! < 0.98).map((f) => Math.round(f.op! * 50)));
  let maxBelowStep = 0;
  for (let i = 1; i < seen.length; i++) {
    const a = seen[i - 1].below, b = seen[i].below;
    if (a !== null && b !== null) maxBelowStep = Math.max(maxBelowStep, Math.abs(b - a));
  }
  let maxTopStep = 0;
  for (let i = 1; i < seen.length; i++) {
    const a = seen[i - 1].top, b = seen[i].top;
    if (a != null && b != null) maxTopStep = Math.max(maxTopStep, Math.abs(b - a));
  }
  let nonMono = 0;
  for (let i = 1; i < seen.length; i++) if (seen[i].h! < seen[i - 1].h! - 0.6) nonMono++;
  return {
    firstT: first.t, firstH: first.h!, firstOp: first.op!, finalH,
    durationMs: full ? full.t - first.t : Infinity,
    inBetweenHeights: inH.size, inBetweenOpacities: inO.size, maxBelowStep, maxTopStep, nonMono, frames: seen.length,
  };
};

const goToList = async (page: Page, opts: { density?: 'full' | 'compact' | 'minimal'; url?: string; realtime?: boolean } = {}) => {
  if (isDesktop()) await page.setViewportSize({ width: 1335, height: 792 });
  await page.addInitScript(WATCH);
  await signIn(page);
  // an insert made before the page's realtime channel is subscribed never reaches it: wait for the subscription
  const rtUp = opts.realtime === false ? null : page.waitForEvent('console', { predicate: (m) => /Realtime connected/.test(m.text()), timeout: 15000 }).catch(() => null);
  await page.goto(opts.url ?? `/app?view=${projectId}`);
  await setList(page, opts.density ?? 'compact');
  await expect(cardByTitle(page, T('seed 1'))).toBeVisible({ timeout: 30000 });
  if (rtUp) await rtUp;
  await page.waitForTimeout(700);
};
const setList = async (page: Page, density: 'full' | 'compact' | 'minimal') => {
  if (isDesktop()) {
    await expect(page.locator('.lg-seg button', { hasText: 'List' }).first()).toBeVisible({ timeout: 30000 });
    await page.locator('.lg-seg button', { hasText: 'List' }).first().click();
    await page.locator('.lg-density button', { hasText: new RegExp(`^${density}$`, 'i') }).first().click();
  } else {
    await expect(page.locator('[data-testid="onebar-title"]')).toBeVisible({ timeout: 30000 });
    await onebarPick(page, 'onebar-view-list');
    await onebarPick(page, `onebar-density-${density}`);
  }
  await page.waitForTimeout(400);
};
const cardByTitle = (page: Page, title: string) => page.locator('[data-task-card]', { hasText: title }).locator('visible=true').first();

/** Run an arrival: sampler on, trigger, wait, sampler off. */
const arrive = async (page: Page, titles: string[], trigger: () => Promise<void>, settleMs = 1600) => {
  await startSampler(page, titles);
  await page.waitForTimeout(250);
  await trigger();
  await page.waitForTimeout(settleMs);
  return stopSampler(page);
};

// ---- the cases ---------------------------------------------------------------------------------

test.beforeEach(async ({ page }) => {
  await page.addInitScript(WATCH);
});

test('(1) a task added while the list shows eases in: 0.2 to 0.6 s, 3+ in-between heights and opacities, ends full; the row below never jumps 40 px', async ({ page, request }) => {
  await goToList(page);
  const title = T(`rt ${++seq}`);
  const out = await arrive(page, [title], async () => { await insertViaRest(request, title); });
  const a = analyse(out[title])!;
  console.log('[case 1]', test.info().project.name, JSON.stringify(a));
  expect(a, 'the new row appeared').not.toBeNull();
  expect(a.firstH, 'the first frame the row exists is not full size').toBeLessThan(a.finalH * 0.5);
  expect(a.durationMs, 'motion lasts 0.2 to 0.6 s').toBeGreaterThanOrEqual(200);
  expect(a.durationMs).toBeLessThanOrEqual(600);
  expect(a.inBetweenHeights, 'at least 3 distinct in-between heights').toBeGreaterThanOrEqual(3);
  expect(a.inBetweenOpacities, 'at least 3 distinct in-between opacities').toBeGreaterThanOrEqual(3);
  expect(a.maxBelowStep, 'the row below never moves more than 40 px in one frame').toBeLessThanOrEqual(40);
  expect(a.nonMono, 'the row only ever grows').toBe(0);
  const last = out[title].filter((f) => f.h !== null).pop()!;
  expect(last.op).toBe(1);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(2) reduced motion: the new row is full size and opacity 1 in its first frame, nothing is written', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await goToList(page);
  await resetWrites(page);
  const title = T(`rm ${++seq}`);
  const out = await arrive(page, [title], async () => { await insertViaRest(request, title); });
  const a = analyse(out[title])!;
  console.log('[case 2]', test.info().project.name, JSON.stringify(a));
  expect(a.firstH).toBeGreaterThanOrEqual(a.finalH - 0.6);
  expect(a.firstOp).toBe(1);
  expect(a.inBetweenHeights).toBe(0);
  expect((await watchWrites(page)).writes, 'no inline height/opacity written on any card').toBe(0);
});

test('(3a) page load and reload animate nothing', async ({ page }) => {
  await goToList(page);
  expect((await watchWrites(page)).writes, 'initial load').toBe(0);
  await resetWrites(page);
  await page.reload();
  await expect(page.locator('[data-task-card]').first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(1200);
  expect((await watchWrites(page)).writes, 'reload').toBe(0);
});

test('(3b) density switch and tab switches (Done and back) animate nothing', async ({ page }) => {
  await goToList(page);
  await resetWrites(page);
  await setList(page, 'full'); await setList(page, 'minimal'); await setList(page, 'compact');
  if (isDesktop()) {
    const done = page.locator('.lg-tabs button, .lg-tabs [role="tab"]', { hasText: /^Done/ }).first();
    await done.click(); await page.waitForTimeout(500);
    await page.locator('.lg-tabs button, .lg-tabs [role="tab"]', { hasText: /^All/ }).first().click(); await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  expect((await watchWrites(page)).writes).toBe(0);
});

test('(3c) a search (a different list) animates nothing, and clearing it neither', async ({ page }) => {
  test.skip(!isDesktop(), 'the search box is the desktop bar; the phone has the one-bar sheet');
  await goToList(page);
  await resetWrites(page);
  const box = page.locator('.lg-search input').first();
  await box.fill('seed 2'); await page.waitForTimeout(900);
  await box.fill(''); await page.waitForTimeout(900);
  expect((await watchWrites(page)).writes).toBe(0);
});

test('(3d) a window-focus refetch that brings in a new row animates nothing', async ({ page, request }) => {
  await page.routeWebSocket(/realtime/, (ws) => { ws.close(); }); // realtime off: only a refetch can deliver the row
  await goToList(page, { realtime: false });
  await resetWrites(page);
  const title = T(`fx ${++seq}`);
  await insertViaRest(request, title);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('[data-task-card]', { hasText: title }).locator('visible=true').first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(900);
  expect((await watchWrites(page)).writes, 'the row came in through a refetch').toBe(0);
});

test('(3h) a sub-project that appears through a projects refetch (its tasks join the roll-up) animates nothing', async ({ page, request }) => {
  await page.routeWebSocket(/realtime/, (ws) => { ws.close(); });
  // the projects reply lands AFTER the tasks reply: the worst order for the roll-up
  await page.route(/\/rest\/v1\/focusos_projects/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await new Promise((r) => setTimeout(r, 1500));
    return route.continue();
  });
  await goToList(page, { realtime: false });
  await resetWrites(page);
  const subName = `${NAME} sub ${++seq}`;
  const sub = await restInsert(request, s, 'focusos_projects', { name: subName, color: '#8b5cf6', user_id: s.userId, parent_project_id: projectId });
  try {
    for (let i = 1; i <= 2; i++) {
      await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: sub, title: `${subName} t${i}`, description: 'sub body', status: 'todo', priority: 'medium', sort_order: top() });
    }
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(4000);
    expect((await watchWrites(page)).writes, 'sub-project rows came in through a refetch').toBe(0);
  } finally {
    await request.delete(`${SUPABASE_URL}/rest/v1/focusos_tasks?project_id=eq.${sub}`, { headers: restHeaders(s) });
    await request.delete(`${SUPABASE_URL}/rest/v1/focusos_projects?id=eq.${sub}`, { headers: restHeaders(s) });
  }
});

test('(3e) a 200-row list loading animates nothing', async ({ page }) => {
  await page.route(/\/rest\/v1\/focusos_tasks\?/, async (route) => {
    const req = route.request();
    if (req.method() !== 'GET') return route.continue();
    const res = await route.fetch();
    let body: unknown; try { body = await res.json(); } catch { return route.fulfill({ response: res }); }
    if (Array.isArray(body) && body.length && typeof body[0] === 'object' && body[0] && 'title' in body[0] && 'status' in body[0] && (body[0] as { status: string }).status !== 'completed') {
      const extra = Array.from({ length: 200 }, (_, i) => ({ ...(body as Record<string, unknown>[])[i % (body as unknown[]).length], id: crypto.randomUUID(), title: `zz clone ${i}`, project_id: projectId }));
      return route.fulfill({ response: res, json: [...(body as unknown[]), ...extra] });
    }
    return route.fulfill({ response: res });
  });
  await goToList(page);
  await page.waitForTimeout(1000);
  const n = await page.locator('[data-task-card]').count();
  expect(n, '200+ rows were rendered').toBeGreaterThan(100);
  expect((await watchWrites(page)).writes).toBe(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('(4) a 4-task batch eases in together', async ({ page, request }) => {
  await goToList(page);
  const titles = [1, 2, 3, 4].map((n) => T(`b${++seq}-${n}`));
  const out = await arrive(page, titles, async () => {
    const res = await request.post(`${SUPABASE_URL}/rest/v1/focusos_tasks`, {
      headers: restHeaders(s, { Prefer: 'return=minimal' }),
      data: titles.map((t, i) => ({ user_id: s.userId, project_id: projectId, title: t, description: 'Batch body', status: 'todo', priority: 'medium', sort_order: top() - i })),
    });
    expect(res.ok()).toBeTruthy();
  }, 2000);
  const an = titles.map((t) => analyse(out[t])!);
  console.log('[case 4]', test.info().project.name, JSON.stringify(an.map((a) => ({ t: Math.round(a.firstT), d: Math.round(a.durationMs), h: a.inBetweenHeights, o: a.inBetweenOpacities, below: Math.round(a.maxBelowStep) }))));
  for (const a of an) {
    expect(a).not.toBeNull();
    expect(a.inBetweenHeights).toBeGreaterThanOrEqual(2);
    expect(a.maxBelowStep).toBeLessThanOrEqual(40);
  }
  const starts = an.map((a) => a.firstT);
  expect(Math.max(...starts) - Math.min(...starts), 'all four start inside one motion window (together, not one after another)').toBeLessThan(380);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(4c) six rows at once in Full density: the rows below never step more than 40 px in a frame, motion within 0.6 s', async ({ page, request }) => {
  test.skip(!isDesktop(), 'Full density batch is measured on the desktop window');
  await goToList(page, { density: 'full' });
  const titles = [1, 2, 3, 4, 5, 6].map((n) => T(`f6-${++seq}-${n}`));
  const seed = T('seed 1');
  const out = await arrive(page, [...titles, seed], async () => {
    const res = await request.post(`${SUPABASE_URL}/rest/v1/focusos_tasks`, {
      headers: restHeaders(s, { Prefer: 'return=minimal' }),
      data: titles.map((t, i) => ({ user_id: s.userId, project_id: projectId, title: t, description: 'Batch body', status: 'todo', priority: 'medium', sort_order: top() - i })),
    });
    expect(res.ok()).toBeTruthy();
  }, 2000);
  const an = titles.map((t) => analyse(out[t])!);
  const sa = analyse(out[seed])!;
  console.log('[case 4c]', test.info().project.name, JSON.stringify({ seedTopStep: sa.maxTopStep, durs: an.map((a) => Math.round(a.durationMs)), starts: an.map((a) => Math.round(a.firstT)) }));
  expect(sa.maxTopStep, 'the row below the batch never steps more than 40 px in one frame').toBeLessThanOrEqual(40);
  for (const a of an) { expect(a).not.toBeNull(); expect(a.durationMs, 'motion lasts at most 0.6 s').toBeLessThanOrEqual(600); expect(a.inBetweenHeights).toBeGreaterThanOrEqual(3); }
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(4d) the first task of a new priority group: its header eases in with the row, nothing pops in', async ({ page, request }) => {
  test.skip(!isDesktop(), 'measured on the desktop window');
  await goToList(page);
  const title = T(`urg ${++seq}`);
  const seed = T('seed 1');
  await page.evaluate(() => {
    const w = window as unknown as { __hd: number[] };
    w.__hd = [];
    const tick = () => { const h = document.querySelector<HTMLElement>('[data-prio-head="urgent"]'); w.__hd.push(h ? h.getBoundingClientRect().height : -1); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const out = await arrive(page, [title, seed], async () => {
    await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title, description: 'Urgent arrival', status: 'todo', priority: 'urgent', sort_order: top() });
  }, 1600);
  const hd = (await page.evaluate(() => (window as unknown as { __hd: number[] }).__hd)).filter((h) => h >= 0);
  const full = Math.max(...hd);
  const inBetween = new Set(hd.filter((h) => h > 1 && h < full - 1).map((h) => Math.round(h)));
  const sa = analyse(out[seed])!;
  console.log('[case 4d]', test.info().project.name, JSON.stringify({ full, headerInBetween: inBetween.size, seedTopStep: sa.maxTopStep }));
  expect(full, 'the header reached a real height').toBeGreaterThan(20);
  expect(inBetween.size, 'the header has in-between heights (it eases)').toBeGreaterThanOrEqual(3);
  expect(sa.maxTopStep, 'the rows below never step more than 40 px in one frame').toBeLessThanOrEqual(40);
  expect(await stuck(page)).toEqual({ cards: 0 });
  // the urgent row would sit above every later case's rows: remove exactly the row this case made
  const del = await request.delete(`${SUPABASE_URL}/rest/v1/focusos_tasks?project_id=eq.${projectId}&title=eq.${encodeURIComponent(title)}`, { headers: restHeaders(s, { Prefer: 'return=minimal' }) });
  expect(del.ok()).toBeTruthy();
});

test('(4b) a big batch (10 rows) through realtime never has more than 6 rows moving at once, and settles clean', async ({ page, request }) => {
  await goToList(page);
  await page.evaluate(() => {
    const w = window as unknown as { __maxMoving: number };
    w.__maxMoving = 0;
    const tick = () => {
      const n = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].filter((e) => e.style.height !== '').length;
      if (n > w.__maxMoving) w.__maxMoving = n;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const titles = Array.from({ length: 10 }, (_, n) => T(`big${++seq}-${n}`));
  const res = await request.post(`${SUPABASE_URL}/rest/v1/focusos_tasks`, {
    headers: restHeaders(s, { Prefer: 'return=minimal' }),
    data: titles.map((t, i) => ({ user_id: s.userId, project_id: projectId, title: t, description: 'Big batch body', status: 'todo', priority: 'medium', sort_order: top() - i })),
  });
  expect(res.ok()).toBeTruthy();
  await expect.poll(() => page.locator('[data-task-card]', { hasText: /big\d+-\d/ }).count(), { timeout: 15000, message: 'all 10 rows reached the list' }).toBe(10);
  await page.waitForTimeout(1500);
  const max = await page.evaluate(() => (window as unknown as { __maxMoving: number }).__maxMoving);
  console.log('[case 4b]', test.info().project.name, 'most rows moving at once:', max);
  expect(max, 'at most 6 rows move at once').toBeLessThanOrEqual(6);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(5) a task added with the Add Task dialog (optimistic row, then realtime) eases in once', async ({ page }) => {
  await goToList(page);
  const title = T(`ui ${++seq}`);
  const out = await arrive(page, [title], async () => {
    await page.getByRole('button', { name: 'Add task' }).first().click();
    await page.locator('#title').fill(title);
    await page.getByRole('button', { name: 'Create Task' }).click();
  }, 2200);
  const a = analyse(out[title])!;
  console.log('[case 5]', test.info().project.name, JSON.stringify(a));
  expect(a).not.toBeNull();
  expect(a.inBetweenHeights).toBeGreaterThanOrEqual(3);
  expect(a.nonMono, 'one motion: the row never shrinks back and restarts when the realtime copy arrives').toBe(0);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

/** Hold the realtime INSERT messages of these titles until `release(title)` is called, so a test decides
 * the exact moment each row reaches the page. */
const holdRealtime = async (page: Page, titles: string[]) => {
  // every realtime frame that carries the row is held (the page listens on more than one channel, so one
  // insert reaches it as several frames; keeping only the last one made the release race)
  const held = new Map<string, Array<() => void>>();
  await page.routeWebSocket(/realtime/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      const txt = typeof m === 'string' ? m : '';
      const hit = titles.find((t) => txt.includes(t));
      if (hit && txt.includes('"INSERT"')) held.set(hit, [...(held.get(hit) ?? []), () => ws.send(m)]); else ws.send(m);
    });
  });
  const ready = async (title: string) => {
    for (let i = 0; i < 100 && !held.has(title); i++) await new Promise((r) => setTimeout(r, 100));
    expect(held.has(title), `realtime message for ${title} was held`).toBeTruthy();
    await new Promise((r) => setTimeout(r, 40)); // the sibling frames of the same insert land within a few ms
  };
  return {
    ready,
    async release(title: string) {
      await ready(title);
      for (const send of held.get(title)!) send();
    },
  };
};

test('(6) clicking the arriving row mid-motion opens it at once; nothing is left behind', async ({ page, request }) => {
  const title = T(`ck ${++seq}`);
  const rt = await holdRealtime(page, [title]);
  await goToList(page);
  await insertViaRest(request, title);
  // the new row sorts above every row of this run: it will sit exactly where the top row is now
  const seed = (await page.locator('[data-task-card]').locator('visible=true').first().boundingBox())!;
  // record, at the real press (pointerdown, before the list sees it), whether the row was still in its arrival motion
  await page.evaluate((title) => {
    document.addEventListener('pointerdown', () => {
      const c = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].find((e) => e.textContent?.includes(title));
      (window as unknown as { __down: unknown }).__down = c ? { moving: c.style.height !== '', h: c.getBoundingClientRect().height } : null;
    }, true);
    document.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      (window as unknown as { __clk: unknown }).__clk = { tag: t.tagName, cls: String(t.className).slice(0, 60), txt: (t.textContent || '').slice(0, 40), detail: e.detail };
    }, true);
  }, title);
  await rt.release(title);
  // wait (frame by frame, inside the page) until the row is a third to two thirds grown, then click at once
  try {
    await page.waitForFunction((title) => {
      const c = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].find((e) => e.textContent?.includes(title));
      if (!c) return false;
      const h = c.getBoundingClientRect().height;
      return h >= 24 && h <= 60;
    }, title, { polling: 'raf', timeout: 10000 });
  } catch (err) {
    const info = await page.evaluate((title) => { const c = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].find((e) => e.textContent?.includes(title)); return c ? { h: c.getBoundingClientRect().height, style: c.getAttribute('style') } : 'no card'; }, title);
    throw new Error('row never passed through 24 to 60 px: ' + JSON.stringify(info));
  }
  await page.mouse.click(seed.x + 60, seed.y + 8);
  const down = await page.evaluate(() => (window as unknown as { __down: { moving: boolean; h: number } | null }).__down);
  console.log('[case 6]', test.info().project.name, JSON.stringify(down), JSON.stringify(await page.evaluate(() => (window as unknown as { __clk: unknown }).__clk)));
  expect(down, 'the row existed at the click').not.toBeNull();
  expect(down!.moving, 'the row was still in its arrival motion when the click went in').toBeTruthy();
  expect(down!.h, 'and not yet full size').toBeLessThan(78);
  const c = cardByTitle(page, title);
  if (isDesktop()) {
    await expect(c.locator(':text-is("no date"):visible'), 'the task opened (its date line shows)').toHaveCount(1, { timeout: 3000 });
  } else {
    await expect(page.locator('[data-task-read-sheet]'), 'the read view opened').toContainText(title, { timeout: 3000 });
  }
  // phone: the tap goes to the read sheet, not to the card click; the row must still be at full size at once
  await page.waitForTimeout(isDesktop() ? 1200 : 150);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(7) a second arrival mid-motion re-plans without a snap', async ({ page, request }) => {
  const a1 = T(`s1 ${++seq}`), a2 = T(`s2 ${++seq}`);
  const rt = await holdRealtime(page, [a1, a2]);
  await goToList(page);
  await insertViaRest(request, a1);
  await insertViaRest(request, a2);
  await rt.ready(a1); await rt.ready(a2); // both frames are in hand: the release timing below is then exact
  const out = await arrive(page, [a1, a2], async () => {
    await rt.release(a1);
    await page.waitForTimeout(140);
    await rt.release(a2);
  }, 1800);
  const an1 = analyse(out[a1])!, an2 = analyse(out[a2])!;
  console.log('[case 7]', test.info().project.name, JSON.stringify([an1, an2]));
  const gap = an2.firstT - an1.firstT;
  expect(gap, `the second row arrives while the first is still moving (gap ${Math.round(gap)} ms)`).toBeGreaterThan(60);
  expect(gap).toBeLessThan(300);
  for (const a of [an1, an2]) { expect(a.nonMono).toBe(0); expect(a.maxBelowStep).toBeLessThanOrEqual(40); expect(a.inBetweenHeights).toBeGreaterThanOrEqual(2); expect(a.durationMs, 'no stretched motion (case 1 holds the strict 0.2 to 0.6 s mark; this case only guards against a restart)').toBeLessThanOrEqual(900); }
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(7b) dragging the arriving row by its grip mid-motion works', async ({ page, request }) => {
  test.skip(!isDesktop(), 'the grip drag is the desktop mouse path; the phone drag is covered by movetasks.spec.ts');
  const a1 = T(`dr ${++seq}`);
  const rt = await holdRealtime(page, [a1]);
  await goToList(page);
  await page.getByRole('button', { name: /Move Tasks/ }).click();
  await insertViaRest(request, a1);
  const c = page.locator('[data-task-card]', { hasText: a1 }).locator('visible=true').first();
  await rt.release(a1);
  await c.waitFor({ timeout: 10000 });
  const grip = page.locator('.lg-grip').first(); // the new row is first in its group
  const gb = (await grip.boundingBox())!;
  const moving = await c.evaluate((e) => (e as HTMLElement).style.height !== '');
  await page.mouse.move(gb.x + gb.width / 2, gb.y + 6);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width / 2, gb.y + 40, { steps: 6 });
  await page.mouse.move(gb.x + gb.width / 2, gb.y + 90, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(1200);
  expect(moving, 'the drag started while the arrival was still moving').toBeTruthy();
  expect(await stuck(page)).toEqual({ cards: 0 });
  expect(await page.locator('[data-task-card]', { hasText: a1 }).locator('visible=true').count(), 'the row is still in the list once').toBe(1);
});

test('(8) Full and Minimal density ease in too', async ({ page, request }) => {
  await goToList(page, { density: 'full' });
  const t1 = T(`fu ${++seq}`);
  const o1 = await arrive(page, [t1], async () => { await insertViaRest(request, t1); });
  expect(analyse(o1[t1])!.inBetweenHeights, 'Full').toBeGreaterThanOrEqual(3);
  await setList(page, 'minimal');
  const t2 = T(`mi ${++seq}`);
  const o2 = await arrive(page, [t2], async () => { await insertViaRest(request, t2); });
  expect(analyse(o2[t2])!.inBetweenHeights, 'Minimal').toBeGreaterThanOrEqual(3);
  expect(await stuck(page)).toEqual({ cards: 0 });
});

test('(3f) a project switch animates nothing, and switching back neither', async ({ page, request }) => {
  test.skip(!isDesktop(), 'the project list is a drawer on the phone; its open path is not stable enough to assert on here');
  const nameB = `${NAME} B`;
  const pb = await restInsert(request, s, 'focusos_projects', { name: nameB, color: '#f97316', user_id: s.userId });
  try {
    for (let i = 1; i <= 2; i++) {
      await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: pb, title: `${nameB} t${i}`, description: 'B body', status: 'todo', priority: 'medium', sort_order: i });
    }
    await goToList(page);
    await resetWrites(page);
    const pick = async (name: string) => {
      const item = page.getByText(name, { exact: true }).first();
      if (!(await item.isVisible().catch(() => false))) {
        await page.locator('[data-tour="projects"]').first().click().catch(() => {});
        await page.waitForTimeout(500);
      }
      await page.getByText(name, { exact: true }).first().click();
      await page.waitForTimeout(900);
    };
    await pick(nameB);
    await expect(page.locator('[data-task-card]', { hasText: `${nameB} t1` }).locator('visible=true').first()).toBeVisible({ timeout: 10000 });
    await pick(NAME);
    await expect(cardByTitle(page, T('seed 1'))).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(600);
    expect((await watchWrites(page)).writes).toBe(0);
  } finally {
    await request.delete(`${SUPABASE_URL}/rest/v1/focusos_tasks?project_id=eq.${pb}`, { headers: restHeaders(s) });
    await request.delete(`${SUPABASE_URL}/rest/v1/focusos_projects?id=eq.${pb}`, { headers: restHeaders(s) });
  }
});

test('(3g) cached rows, then the network adding the rest (leave the page and come back) animate nothing', async ({ page }) => {
  await goToList(page);
  await resetWrites(page);
  // a client-side route change (no reload): the page leaves /app and comes back to a warm cache
  await page.evaluate(() => { history.pushState({}, '', '/meetings'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await page.waitForURL(/\/meetings/, { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.goBack();
  await page.waitForURL(/\/app/, { timeout: 15000 });
  await expect(page.locator('[data-task-card]').first()).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(1500);
  expect((await watchWrites(page)).writes).toBe(0);
});

// ---- (9) press and hold on a row that is a third grown (fix round 4) --------------------------------
// The press freezes the row under the finger or mouse. When the press ends without a click (or the
// 0.7 s hold lapses) the REST of the height eases in over about 0.2 s: never a snap, so the row
// below never moves more than 40 px in one frame, whatever the density and however long the hold.
for (const density of ['full', 'compact'] as const) {
  test(`(9) press and hold at a third grown (${density}) for 0.3, 0.8 and 1.5 s: no snap, rows below within 40 px, no style left`, async ({ page, request, context }) => {
    test.skip(!isDesktop() && density === 'full', 'the phone is measured in Compact (its one-bar density)');
    test.setTimeout(150_000);
    await goToList(page, { density });
    for (const holdMs of [300, 800, 1500]) {
      const title = T(`ho${density[0]} ${++seq} ${holdMs}`);
      await startSampler(page, [title]);
      await page.waitForTimeout(250);
      await insertViaRest(request, title);
      await page.waitForFunction((title) => {
        const c = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].find((e) => e.getClientRects().length && (e.textContent || '').includes(title));
        if (!c) return false;
        const h = c.getBoundingClientRect().height;
        return h >= 18 && h <= 50 && c.style.height !== '';
      }, title, { polling: 'raf', timeout: 15000 });
      const box = (await cardByTitle(page, title).boundingBox())!;
      const x = box.x + 80, y = box.y + Math.max(4, box.height / 2);
      if (isDesktop()) {
        await page.mouse.move(x, y); await page.mouse.down();
        await page.waitForTimeout(holdMs);
        await page.mouse.move(x + 300, y + 200, { steps: 4 }); await page.mouse.up(); // released elsewhere: no click
      } else {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await page.waitForTimeout(holdMs);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 60, y: y + 60 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
      await page.waitForTimeout(1100); // 1 s after the press ended
      const out = await stopSampler(page);
      const a = analyse(out[title])!;
      console.log('[case 9]', test.info().project.name, density, holdMs, JSON.stringify(a));
      expect(a.maxBelowStep, `${density} hold ${holdMs} ms: the row below never moves more than 40 px in a frame`).toBeLessThanOrEqual(40);
      // (a 4 px give-back can show when the pointer leaves the row and its hover size drops: the 40 px rule above is the claim)
      expect(a.finalH, 'ends at full size').toBeGreaterThan(60);
      expect(await stuck(page), `${density} hold ${holdMs} ms: no inline style 1 s after the press ended`).toEqual({ cards: 0 });
      if (isDesktop()) await page.keyboard.press('Escape');
      await page.mouse.click(5, 300).catch(() => {});
      await page.waitForTimeout(500);
    }
  });
}

// ---- (10) press, hold and release IN PLACE (a click or a tap) on a row that is a third grown (fix round 5) --
// The click or tap takes the row over (opens the task, or the read sheet on the phone). Where the Stage 3
// fold does not take over, the rest of the height eases in over about 0.2 s from where the row stood:
// never a one-frame snap, so the row below never moves more than 40 px in a frame, whatever the hold.
for (const density of ['full', 'compact'] as const) {
  test(`(10) press and release in place at a third grown (${density}) after 0.3, 0.8 and 1.5 s: no snap, rows below within 40 px, no style left`, async ({ page, request, context }) => {
    test.skip(!isDesktop() && density === 'full', 'the phone is measured in Compact (its one-bar density)');
    test.setTimeout(150_000);
    await goToList(page, { density });
    for (const holdMs of [300, 800, 1500]) {
      const title = T(`cl${density[0]} ${++seq} ${holdMs}`);
      await startSampler(page, [title]);
      await page.waitForTimeout(250);
      await insertViaRest(request, title);
      await page.waitForFunction((title) => {
        const c = [...document.querySelectorAll<HTMLElement>('[data-task-card]')].find((e) => e.getClientRects().length && (e.textContent || '').includes(title));
        if (!c) return false;
        const h = c.getBoundingClientRect().height;
        return h >= 18 && h <= 50 && c.style.height !== '';
      }, title, { polling: 'raf', timeout: 15000 });
      const box = (await cardByTitle(page, title).boundingBox())!;
      const x = box.x + 80, y = box.y + Math.max(4, box.height / 2);
      if (isDesktop()) {
        await page.mouse.move(x, y); await page.mouse.down();
        await page.waitForTimeout(holdMs);
        await page.mouse.up(); // same point: a click
      } else {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await page.waitForTimeout(holdMs);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); // same point: a tap
      }
      await page.waitForTimeout(1100); // 1 s after the press ended
      const out = await stopSampler(page);
      const a = analyse(out[title])!;
      console.log('[case 10]', test.info().project.name, density, holdMs, JSON.stringify(a));
      expect(a.maxBelowStep, `${density} click after ${holdMs} ms: the row below never moves more than 40 px in a frame`).toBeLessThanOrEqual(40);
      expect(a.finalH, 'ends at full size').toBeGreaterThan(60);
      expect(await stuck(page), `${density} click after ${holdMs} ms: no inline style 1 s after the press ended`).toEqual({ cards: 0 });
      if (isDesktop()) await page.keyboard.press('Escape');
      else await page.keyboard.press('Escape').catch(() => {});
      await page.mouse.click(5, 300).catch(() => {});
      await page.waitForTimeout(500);
    }
  });
}
