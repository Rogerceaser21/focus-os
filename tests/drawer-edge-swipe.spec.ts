// EDGE SWIPE OPENS PROJECTS (2026-12-05). Igor: "I want to be able to swipe from the left for the
// projects ... rather than just clicking on projects on the left-hand side." On a phone (below 768 px,
// touch only) a finger drag that starts at the left edge of the screen and moves right pulls the
// Projects panel out, tracking the finger; let go past about a third, or flick, and it opens.
//
// Real demo account, real backend, real touch drags through CDP Input.dispatchTouchEvent (the browser
// then makes real pointer events, pointercancel included). Seeds one zz project with zz tasks, deletes
// exactly those after, and proves the demo baseline.
//
// Run: PW_PORT=8095 npx playwright test --project=mobile-touch tests/drawer-edge-swipe.spec.ts
import { test, expect, type Page, type Browser } from '@playwright/test';
import {
  BASELINE_PROJECTS, BASELINE_TASKS, type Session,
  restSignIn, restInsert, restDelete, restCount, signIn, onebarPick, readSheet, editSheet, scrollState,
  ANON_KEY, SUPABASE_URL,
} from './helpers/readViewEnv';

const stamp = Date.now().toString().slice(-6);
const PROJECT = `zz Swipe ${stamp}`;
const TASKS = Array.from({ length: 20 }, (_, i) => `zz Swipe task ${String(i + 1).padStart(2, '0')} ${stamp}`);
const PANEL = 'div.lg-side[data-state][role="dialog"]';
const OVERLAY = 'div.lg-side-overlay[data-state]';
const EDGE_LIMIT = 20; // the start zone: x from 0 to 20 px, full height

let s: Session;
let projectId = '';
const taskIds: string[] = [];
let authStorage: { name: string; value: string }[] = [];

test.beforeAll(async ({ browser, request }: { browser: Browser; request: import('@playwright/test').APIRequestContext }) => {
  s = await restSignIn(request);
  projectId = await restInsert(request, s, 'focusos_projects', { name: PROJECT, color: '#8b5cf6', user_id: s.userId });
  for (const title of TASKS) {
    taskIds.push(await restInsert(request, s, 'focusos_tasks', {
      user_id: s.userId, project_id: projectId, title, description: 'zz swipe body', status: 'todo', priority: 'high',
    }));
  }
  const ctx = await browser.newContext({ storageState: undefined, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await signIn(p);
  const st = await ctx.storageState();
  authStorage = st.origins.flatMap((o) => o.localStorage);
  await ctx.close();
});

// sign in once (beforeAll), then hand each test's page the same saved session
test.beforeEach(async ({ page }) => {
  await page.context().addInitScript((entries: { name: string; value: string }[]) => {
    for (const e of entries) if (localStorage.getItem(e.name) === null) localStorage.setItem(e.name, e.value);
  }, authStorage);
});

test.afterAll(async ({ request }) => {
  const leaks: string[] = [];
  for (const id of taskIds) { const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
  if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
  console.log(`[cleanup] task rows deleted: ${taskIds.length}, project: 1`);
  expect(leaks, 'every row this run created must be deleted').toEqual([]);
  expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
  expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
});

// ---------- helpers ----------
type Pt = { x: number; y: number };

/** A real touch drag: start, `steps` moves `stepMs` apart along a straight line, optional hold, end. */
const touchDrag = async (page: Page, from: Pt, to: Pt, steps = 14, stepMs = 16, opts: { holdMs?: number; end?: 'end' | 'cancel' | 'second-finger'; stampEvents?: boolean } = {}) => {
  const cdp = await page.context().newCDPSession(page);
  // stampEvents: give each event an exact timestamp stepMs apart, so the page's velocity reading is
  // the gesture's own speed and not the speed of this loaded Mac's CDP round trips.
  const t0 = Date.now() / 1000;
  const ts = (i: number) => (opts.stampEvents ? { timestamp: t0 + (i * stepMs) / 1000 } : {});
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }], ...ts(0) });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }], ...ts(i) });
      if (stepMs) await page.waitForTimeout(stepMs);
    }
    if (opts.holdMs) await page.waitForTimeout(opts.holdMs);
    if (opts.end === 'cancel') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    } else if (opts.end === 'second-finger') {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: to.x, y: to.y }, { x: 300, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x + 30, y: to.y }, { x: 310, y: 300 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], ...ts(steps) });
    }
  } finally {
    await cdp.detach();
  }
};

/** Record, on every touchmove after the swipe claimed the panel, the finger's x (field dx) and the panel's right edge. */
const startSampler = (page: Page) => page.evaluate((sel) => {
  const w = window as unknown as { __sw: { dx: number; right: number }[]; __swStart: number | null; __swMut: string[]; __swAnim: string[] };
  w.__sw = []; w.__swStart = null; w.__swMut = []; w.__swAnim = [];
  const onStart = (e: TouchEvent) => { w.__swStart = e.touches[0]?.clientX ?? null; };
  const onMove = (e: TouchEvent) => {
    const panel = document.querySelector(sel) as HTMLElement | null;
    if (!panel || !panel.hasAttribute('data-dragging') || w.__swStart === null) return;
    w.__sw.push({ dx: e.touches[0].clientX, right: panel.getBoundingClientRect().right });
  };
  window.addEventListener('touchstart', onStart, { passive: true });
  window.addEventListener('touchmove', onMove, { passive: true });
  // white-flash law check: element nodes added/removed anywhere, and animations/transitions that start,
  // while the finger is down
  let down = false;
  window.addEventListener('touchstart', () => { down = true; }, { passive: true, capture: true });
  window.addEventListener('touchend', () => { down = false; }, { passive: true, capture: true });
  window.addEventListener('touchcancel', () => { down = false; }, { passive: true, capture: true });
  const mo = new MutationObserver((recs) => {
    if (!down) return;
    for (const r of recs) {
      r.addedNodes.forEach((n) => { if (n.nodeType === 1) w.__swMut.push(`+${(n as Element).tagName}.${(n as Element).className}`); });
      r.removedNodes.forEach((n) => { if (n.nodeType === 1) w.__swMut.push(`-${(n as Element).tagName}.${(n as Element).className}`); });
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  const anim = (e: Event) => { if (down) w.__swAnim.push(`${e.type} ${(e.target as Element).tagName}.${String((e.target as Element).className).split(' ').slice(0, 3).join('.')}`); };
  document.addEventListener('transitionstart', anim, true);
  document.addEventListener('animationstart', anim, true);
}, PANEL);

const samples = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __sw: { dx: number; right: number }[]; __swMut: string[]; __swAnim: string[] };
  return { sw: w.__sw, mut: w.__swMut, anim: w.__swAnim };
});

const panelState = (page: Page) => page.locator(PANEL).first().getAttribute('data-state');

const expectClosedClean = async (page: Page, what: string) => {
  await page.waitForTimeout(500);
  const r = await page.locator(PANEL).first().evaluate((el) => ({
    state: el.getAttribute('data-state'), inline: (el as HTMLElement).style.transform, dragging: el.hasAttribute('data-dragging'),
  }));
  expect(r, `${what}: panel closed, no inline transform, no data-dragging`).toEqual({ state: 'closed', inline: '', dragging: false });
};

const expectOpen = async (page: Page, what: string) => {
  await expect(page.locator(PANEL).first(), what).toHaveAttribute('data-state', 'open', { timeout: 5000 });
  await page.waitForTimeout(450);
  const r = await page.locator(PANEL).first().evaluate((el) => ({ inline: (el as HTMLElement).style.transform, dragging: el.hasAttribute('data-dragging'), left: Math.round(el.getBoundingClientRect().left) }));
  expect(r.inline, `${what}: inline transform cleared after open`).toBe('');
  expect(r.dragging, `${what}: data-dragging cleared after open`).toBe(false);
  expect(r.left, `${what}: panel settled fully open`).toBeGreaterThanOrEqual(0);
};

const closeByOverlay = async (page: Page) => {
  await page.touchscreen.tap(360, 200);
  await expect(page.locator(PANEL).first()).toHaveAttribute('data-state', 'closed', { timeout: 5000 });
  await page.waitForTimeout(450);
};

const gotoApp = async (page: Page) => {
  await page.goto(`/app?view=${projectId}`);
  await expect(page.locator('[data-testid="onebar-title"]')).toBeVisible({ timeout: 30000 });
  await onebarPick(page, 'onebar-view-list');
  await onebarPick(page, 'onebar-density-compact');
  await expect(page.locator('[data-task-card]:visible').filter({ hasText: TASKS[0] }).first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(600);
  await expect(page.locator(PANEL)).toHaveCount(1);
};
const gotoHome = async (page: Page) => {
  await page.goto('/home');
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await page.waitForTimeout(1500);
};
const gotoMeetings = async (page: Page) => {
  await page.goto('/meetings');
  await expect(page.locator(PANEL)).toHaveCount(1, { timeout: 30000 });
  await page.waitForTimeout(1500);
};

const MID = 422;

// ---------- (1) the swipe opens the drawer ----------
test.describe('(1) edge swipe opens Projects', () => {
  for (const [name, go] of [['/app', gotoApp], ['/home', gotoHome], ['/meetings', gotoMeetings]] as const) {
    test(`${name}: drag x=4 -> 220 opens, panel right edge stays under the finger within 8 px (starts 4, 1, zone limit), no nodes added or removed`, async ({ page }) => {
      await go(page);
      await startSampler(page);
      await touchDrag(page, { x: 4, y: MID }, { x: 220, y: MID }, 18, 16);
      const r = await samples(page);
      console.log(`[${name}] tracked moves after claim: ${r.sw.length}; worst |right-fingerX| = ${r.sw.length ? Math.max(...r.sw.map((q) => Math.abs(q.right - q.dx))).toFixed(1) : 'n/a'}; nodes +/- during gesture: ${r.mut.length}; animations started during gesture: ${r.anim.length} ${r.anim.slice(0, 5).join(' | ')}`);
      expect(r.sw.length, 'the swipe claimed the panel and moved it').toBeGreaterThanOrEqual(10);
      for (const q of r.sw) expect(Math.abs(q.right - q.dx), `right edge ${q.right.toFixed(1)} vs finger x ${q.dx.toFixed(1)}`).toBeLessThanOrEqual(8);
      expect(r.mut, 'no element created or destroyed while the finger is down').toEqual([]);
      expect(r.anim.filter((a) => a.includes('lg-side')), 'no transition/animation starts on the panel while the finger is down').toEqual([]);
      await expectOpen(page, `${name} swipe`);
      await closeByOverlay(page);
      await expectClosedClean(page, `${name} after overlay close`);
      // Same check from the very edge and from the outer limit of the start zone: the edge must sit
      // under the finger (its x), never trail it by the start offset (skeptic round 1).
      for (const sx of [1, EDGE_LIMIT]) {
        await startSampler(page);
        await touchDrag(page, { x: sx, y: MID }, { x: 220, y: MID }, 18, 16);
        const q2 = await samples(page);
        console.log(`[${name}] start x=${sx}: tracked moves ${q2.sw.length}; worst |right-fingerX| = ${q2.sw.length ? Math.max(...q2.sw.map((q) => Math.abs(q.right - q.dx))).toFixed(1) : 'n/a'}`);
        expect(q2.sw.length, `start x=${sx}: the swipe claimed the panel`).toBeGreaterThanOrEqual(10);
        for (const q of q2.sw) expect(Math.abs(q.right - q.dx), `start x=${sx}: right edge ${q.right.toFixed(1)} vs finger x ${q.dx.toFixed(1)}`).toBeLessThanOrEqual(8);
        await expectOpen(page, `${name} swipe from x=${sx}`);
        await closeByOverlay(page);
        await expectClosedClean(page, `${name} after overlay close (start x=${sx})`);
      }
    });
  }

  test('/app: start x=1 opens; start at the outer limit of the zone opens; just outside it does not', async ({ page }) => {
    await gotoApp(page);
    await touchDrag(page, { x: 1, y: 300 }, { x: 220, y: 300 });
    await expectOpen(page, 'start x=1');
    await closeByOverlay(page);
    await touchDrag(page, { x: EDGE_LIMIT, y: 600 }, { x: 240, y: 600 });
    await expectOpen(page, `start x=${EDGE_LIMIT}`);
    await closeByOverlay(page);
    await touchDrag(page, { x: EDGE_LIMIT + 10, y: 600 }, { x: 250, y: 600 });
    await expectClosedClean(page, `start x=${EDGE_LIMIT + 10} (outside the zone)`);
  });

  test('/app: a flick (60 px in 80 ms) opens', async ({ page }) => {
    await gotoApp(page);
    const v = await page.evaluate(() => {
      const w = window as unknown as { __ft: number[] };
      w.__ft = [];
      document.addEventListener('touchstart', (e) => w.__ft.push(e.timeStamp), { capture: true });
      document.addEventListener('touchmove', (e) => w.__ft.push(e.timeStamp), { capture: true });
      return true;
    });
    expect(v).toBeTruthy();
    await touchDrag(page, { x: 4, y: MID }, { x: 64, y: MID }, 5, 16, { stampEvents: true });
    const ft = await page.evaluate(() => (window as unknown as { __ft: number[] }).__ft);
    console.log(`[flick] event timeStamps relative to start (ms): ${ft.map((t) => (t - ft[0]).toFixed(0)).join(', ')}`);
    await expectOpen(page, 'flick');
  });

  test('/app: a slow 40 px drag then release stays closed, nothing left behind, next tap under the path works at once', async ({ page }) => {
    await gotoApp(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 44, y: MID }, 10, 60, { holdMs: 300 });
    await expectClosedClean(page, 'slow 40 px');
    const hits = await page.evaluate(({ y }) => [4, 14, 24, 34, 44].map((x) => {
      const el = document.elementFromPoint(x, y);
      return el ? `${el.tagName}.${String(el.className).split(' ')[0]}${el.closest('.lg-side,.lg-side-overlay') ? ' DRAWER' : ''}` : 'null';
    }), { y: MID });
    console.log(`[slow] elementFromPoint along the path: ${hits.join(' | ')}`);
    for (const h of hits) expect(h, 'nothing of the drawer sits on the path').not.toContain('DRAWER');
    // the next tap on a task card under the path opens the read view at once
    // the task title the finger's path crossed (the card at y=MID)
    const tb = await page.evaluate((y) => {
      const card = document.elementFromPoint(200, y)?.closest('[data-task-card]');
      const h = card?.querySelector('h3');
      const r = h?.getBoundingClientRect();
      return r ? { x: r.x, y: r.y, w: r.width, h: r.height, title: h!.textContent } : null;
    }, MID);
    console.log(`[slow] card on the path: ${JSON.stringify(tb)}`);
    expect(tb, 'a task card sits on the path').not.toBeNull();
    await page.touchscreen.tap(tb!.x + Math.min(40, tb!.w / 2), tb!.y + tb!.h / 2);
    await expect(readSheet(page), 'the next tap works at once').toBeVisible({ timeout: 3000 });
  });

  test('/app: a cancelled swipe (touchcancel) and a second finger both leave the panel fully closed', async ({ page }) => {
    await gotoApp(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 150, y: MID }, 10, 16, { end: 'cancel' });
    await expectClosedClean(page, 'touchcancel');
    await touchDrag(page, { x: 4, y: MID }, { x: 150, y: MID }, 10, 16, { end: 'second-finger' });
    await expectClosedClean(page, 'second finger');
  });
});

// ---------- (3) nothing else changed near the edge (these pass before AND after) ----------
test.describe('(3) nothing else near the edge changed', () => {
  test('/app: vertical scrolls starting inside the edge zone behave as before (x=6 and x=16)', async ({ page }) => {
    await gotoApp(page);
    const sel = '[data-task-card]';
    const total = async () => Object.values(await scrollState(page, sel)).reduce((a, b) => a + b, 0);
    const reset = async () => {
      await page.evaluate((sel) => {
        let el = document.querySelector(sel)?.parentElement ?? null;
        while (el) { el.scrollTop = 0; el = el.parentElement; }
        window.scrollTo(0, 0);
      }, sel);
      await page.waitForTimeout(400);
    };
    const scrollFrom = async (x: number) => {
      await reset();
      const t0 = await total();
      await touchDrag(page, { x, y: 650 }, { x, y: 400 }, 12, 16, { holdMs: 250 });
      await page.waitForTimeout(600);
      return (await total()) - t0;
    };
    const mid = await scrollFrom(195);
    const x6 = await scrollFrom(6);
    const x16 = await scrollFrom(16);
    const what6 = await page.evaluate(() => { const e = document.elementFromPoint(6, 650); return `${e?.tagName}.${String(e?.className).split(' ')[0]}`; });
    const what16 = await page.evaluate(() => { const e = document.elementFromPoint(16, 650); return `${e?.tagName}.${String(e?.className).split(' ')[0]}`; });
    console.log(`[scroll] middle start scrolled ${mid}px; x=6 start (${what6}) scrolled ${x6}px; x=16 start (${what16}) scrolled ${x16}px`);
    expect(mid, 'the list really scrolls').toBeGreaterThan(100);
    // Untouched 0f26a1e measured x=6 -> 0 px: at x=6 the finger is outside the list's scroll box, so the
    // list never moved from there. It must still move by the same amount it did before (within 10 px).
    expect(Math.abs(x6 - 0), `x=6 scroll ${x6} vs the untouched 0 px`).toBeLessThanOrEqual(10);
    expect(Math.abs(x16 - mid), `x=16 scroll ${x16} vs middle scroll ${mid}`).toBeLessThanOrEqual(10);
    await expectClosedClean(page, 'after vertical scrolls');
  });

  test('/app: a tap at the left edge of a task card opens the read view; a tap on its checkbox completes it', async ({ page, request }) => {
    await gotoApp(page);
    const c = page.locator('[data-task-card]:visible').filter({ hasText: TASKS[1] }).first();
    await c.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const b = (await c.boundingBox())!;
    console.log(`[card edge tap] card box ${JSON.stringify(b)}`);
    await page.touchscreen.tap(b.x + 4, b.y + b.height / 2);
    await expect(readSheet(page), 'card tap at its left edge opens the read view').toBeVisible({ timeout: 5000 });
    await expectClosedClean(page, 'after card tap');
    await page.goBack().catch(() => {});
    await gotoApp(page);
    const c2 = page.locator('[data-task-card]:visible').filter({ hasText: TASKS[19] }).first();
    await c2.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const box = c2.locator('button[role="checkbox"]:visible').first();
    const bb = (await box.boundingBox())!;
    await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await expect.poll(async () => {
      const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=status&id=eq.${taskIds[19]}`, {
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${s.token}` },
      });
      return (await res.json())[0]?.status;
    }, { timeout: 15000 }).toBe('completed');
    await expectClosedClean(page, 'after checkbox tap');
  });

  test('/home: the row swipe still moves the row when it starts at the row\'s left end; the drawer stays shut', async ({ page }) => {
    await gotoHome(page);
    const row = page.locator('.lg-utask').first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const b = (await row.boundingBox())!;
    const y = b.y + b.height / 2;
    // 50 px right: past the 12 px intent, short of the 72 px action, so nothing is written
    const cdp = await page.context().newCDPSession(page);
    let moved = 0;
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 3, y }] });
      for (let i = 1; i <= 10; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b.x + 3 + 5 * i, y }] });
        await page.waitForTimeout(20);
      }
      moved = await row.evaluate((el) => { const t = getComputedStyle(el).transform; return t && t !== 'none' ? new DOMMatrixReadOnly(t).m41 : 0; });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await cdp.detach(); }
    console.log(`[home row] row start x=${b.x.toFixed(0)}, row moved ${moved.toFixed(1)}px during the drag`);
    expect(moved, 'the row follows the finger').toBeGreaterThan(20);
    await expectClosedClean(page, 'home row swipe');
  });

  test('/app: a tap on the dock\'s first button (Projects) still opens the drawer', async ({ page }) => {
    await gotoApp(page);
    const btn = page.locator('div.fixed.bottom-0 button').first();
    const b = (await btn.boundingBox())!;
    console.log(`[dock] first button at x=${b.x.toFixed(0)} text="${(await btn.innerText()).trim()}"`);
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expectOpen(page, 'dock first button');
  });

  test('/app: with the read view or the Edit form open an edge drag does nothing', async ({ page }) => {
    await gotoApp(page);
    const tt = page.getByText(TASKS[2], { exact: true }).locator('visible=true').first();
    await tt.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const b = (await tt.boundingBox())!;
    const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return `${e?.tagName}.${String(e?.className).slice(0, 60)} url=${location.pathname}${location.search}`; }, [b.x + Math.min(40, b.width / 2), b.y + b.height / 2]);
    console.log(`[readview tap] ${JSON.stringify(b)} hit ${hit}`);
    await page.touchscreen.tap(b.x + Math.min(40, b.width / 2), b.y + b.height / 2);
    await expect(readSheet(page)).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(500);
    await touchDrag(page, { x: 4, y: 300 }, { x: 220, y: 300 });
    await expectClosedClean(page, 'edge drag over the read view');
    await expect(readSheet(page), 'read view still there').toBeVisible();
    const edit = readSheet(page).getByRole('button', { name: 'Edit', exact: true });
    const eb = (await edit.boundingBox())!;
    await page.touchscreen.tap(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await expect(editSheet(page)).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(500);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await touchDrag(page, { x: 4, y: 300 }, { x: 220, y: 300 });
    await expectClosedClean(page, 'edge drag over the Edit form');
  });

  test('/app: with a text field focused (search box) an edge drag does nothing', async ({ page }) => {
    await gotoApp(page);
    const btn = page.getByRole('button', { name: 'Search tasks' }).first();
    const sb = (await btn.boundingBox())!;
    await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(600);
    let focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? '');
    if (focused !== 'INPUT' && focused !== 'TEXTAREA') {
      await page.locator('input:visible').first().focus();
      focused = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.tagName ?? '');
    }
    console.log(`[focused field] activeElement ${focused}`);
    expect(['INPUT', 'TEXTAREA']).toContain(focused);
    await touchDrag(page, { x: 4, y: MID }, { x: 220, y: MID });
    await expectClosedClean(page, 'edge drag with a text field focused');
  });

  test('at 800 px wide, and with a mouse at 390, an edge drag does nothing', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 844 });
    await gotoHome(page);
    await touchDrag(page, { x: 4, y: MID }, { x: 260, y: MID });
    await expectClosedClean(page, '/home at 800 px');
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoApp(page);
    await page.mouse.move(4, MID);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) { await page.mouse.move(4 + (216 * i) / 14, MID); await page.waitForTimeout(16); }
    await page.mouse.up();
    await expectClosedClean(page, 'mouse at 390');
  });
});

// ---------- (4) after a swipe-open everything closes as before ----------
test.describe('(4) after a swipe-open', () => {
  const swipeOpen = async (page: Page) => {
    await touchDrag(page, { x: 4, y: MID }, { x: 220, y: MID });
    await expectOpen(page, 'swipe open');
  };
  test('/app: overlay tap, Escape, Projects-button spot and drag-to-close all close it', async ({ page }) => {
    await gotoApp(page);
    await swipeOpen(page);
    await closeByOverlay(page);
    await expectClosedClean(page, 'overlay tap');
    await swipeOpen(page);
    await page.keyboard.press('Escape');
    await expectClosedClean(page, 'Escape');
    // The Projects button spot: whatever a tap there does after a BUTTON open, it must do the same
    // after a swipe open.
    const dockBtn = page.locator('div.fixed.bottom-0 button').first();
    const db = (await dockBtn.boundingBox())!;
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await expectOpen(page, 'button open');
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await page.waitForTimeout(600);
    const afterButtonOpen = await panelState(page);
    if (afterButtonOpen === 'open') await closeByOverlay(page);
    await swipeOpen(page);
    await page.touchscreen.tap(db.x + db.width / 2, db.y + db.height / 2);
    await page.waitForTimeout(600);
    const afterSwipeOpen = await panelState(page);
    console.log(`[dock spot] tap on the Projects button spot: after a button open -> ${afterButtonOpen}; after a swipe open -> ${afterSwipeOpen}`);
    expect(afterSwipeOpen, 'same result as after a button open').toBe(afterButtonOpen);
    if (afterSwipeOpen === 'open') await closeByOverlay(page);
    await expectClosedClean(page, 'after the dock spot check');
    await swipeOpen(page);
    await touchDrag(page, { x: 220, y: 500 }, { x: 20, y: 500 }, 14, 16);
    await expectClosedClean(page, 'drag-to-close');
  });

  test('/home: after a swipe-open a project row tap navigates', async ({ page }) => {
    await gotoHome(page);
    await swipeOpen(page);
    const row = page.locator(PANEL).getByText(PROJECT, { exact: true }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const b = (await row.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page).toHaveURL(new RegExp(`/app.*${projectId}`), { timeout: 10000 });
  });
});

// ---------- what the first swipe on /home shows mid-drag (the project list loads at open) ----------
test('/home, fresh load: screenshot halfway through the first swipe', async ({ page }) => {
  await gotoHome(page);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: MID }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 4 + 16 * i, y: MID }] });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(300);
    const info = await page.locator(PANEL).first().evaluate((el) => ({
      right: Math.round(el.getBoundingClientRect().right), dragging: el.hasAttribute('data-dragging'),
      text: (el as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 160),
    }));
    console.log(`[home mid-drag] ${JSON.stringify(info)}`);
    await page.screenshot({ path: `${process.env.EVIDENCE_DIR ?? 'test-results'}/home-first-swipe-mid-drag.png` });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await cdp.detach(); }
  await expectOpen(page, 'first swipe on /home');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${process.env.EVIDENCE_DIR ?? 'test-results'}/home-first-swipe-open.png` });
});
