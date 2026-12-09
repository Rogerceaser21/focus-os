/**
 * Hermetic rig + shared cases for "an open task's inline text saves by itself" (task A3, 2026-12-09).
 * Used by tests/desktop-task-autosave.spec.ts (desktop-mouse, 1335x792) and
 * tests/task-autosave.spec.ts (mobile-touch, 390x844). Not a *.spec.ts.
 *
 * Backend: the seeded session + read intercepts of braindumpEnv, plus a fake focusos_tasks row
 * store (TASK_COUNT rows due today) that serves the list read and applies every PATCH in
 * arrival order, so a spec can assert both the PATCH bodies and the final stored row.
 * PATCH modes: ok (apply, 204) | abort (network down, nothing applied) | hold (wait for
 * `release()`, then apply). `script` holds modes used once each, in order, before `mode`.
 *
 * Unload requests: a cross-origin keepalive request sent while the page unloads did not always
 * reach Playwright's route handler in Chromium (a static-page spike, 2026-12-09, saw it only in the
 * `request` event; inside the app it was routed). So every PATCH is ALSO recorded from the
 * context's `request` event (`seen`), with its body and Authorization header, and case (c)
 * asserts on that.
 */
import { test, expect, type BrowserContext, type Page, type Route, type Locator } from '@playwright/test';
import { baseTaskRow, createCounts, installIntercepts, seedSession, PROJECT_REF } from './braindumpEnv';

export type PatchMode = 'ok' | 'abort' | 'hold';

export const TARGET_ID = 'aaaaaaaa-0000-4000-8000-000000000015';
export const TARGET_TITLE = 'Autosave target task';
export const TARGET_DESC = 'line one\nline two';
const TASK_COUNT = 24;
const TARGET_INDEX = 15;

export interface PatchRecord { id: string; body: Record<string, unknown>; keys: string[]; auth: string; mode: PatchMode; at: number }
export interface SeenRecord { id: string; body: Record<string, unknown> | null; auth: string; at: number }

export interface AutosaveServer {
  rows: Map<string, Record<string, unknown>>;
  patches: PatchRecord[];
  seen: SeenRecord[];
  listGets: number;
  mode: PatchMode;
  script: PatchMode[];
  held: (() => void)[];
  /** Apply and answer the oldest held PATCH. */
  release: () => void;
}

export interface AutosaveTiming { debounceMs?: number; timeoutMs?: number; delaysMs?: number[]; savedHoldMs?: number }

const idOf = (url: string) => decodeURIComponent((url.match(/[?&]id=eq\.([^&]+)/) || [])[1] ?? '');

export async function bootAutosaveRig(page: Page, context: BrowserContext, timing?: AutosaveTiming): Promise<AutosaveServer> {
  const rows = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < TASK_COUNT; i++) {
    const id = i === TARGET_INDEX ? TARGET_ID : `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`;
    const title = i === TARGET_INDEX ? TARGET_TITLE : `Filler task ${String(i).padStart(2, '0')}`;
    const { images, ...slim } = baseTaskRow(id, title, 600_000 - i * 1000);
    rows.set(id, { ...slim, description: i === TARGET_INDEX ? TARGET_DESC : `Filler note ${i}`, sort_order: i });
  }
  const server: AutosaveServer = {
    rows, patches: [], seen: [], listGets: 0, mode: 'ok', script: [], held: [],
    release: () => { const r = server.held.shift(); if (r) r(); },
  };
  await seedSession(page);
  await page.addInitScript((t) => { (window as any).__fosAutosaveTiming = t; }, timing ?? {});
  await installIntercepts(context, createCounts());

  context.on('request', (req) => {
    if (req.method() !== 'PATCH' || !req.url().includes('/rest/v1/focusos_tasks')) return;
    let body: Record<string, unknown> | null = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    server.seen.push({ id: idOf(req.url()), body, auth: req.headers()['authorization'] ?? '', at: Date.now() });
  });

  // Registered AFTER installIntercepts, so it wins for focusos_tasks.
  await context.route('**/rest/v1/focusos_tasks*', async (route: Route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === 'GET' && url.includes('status=neq.completed') && url.includes('description')) {
      server.listGets += 1;
      const list = [...server.rows.values()].filter((r) => r.status !== 'completed');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list) });
    }
    if (req.method() !== 'PATCH') return route.fallback();
    const id = idOf(url);
    let body: Record<string, unknown> = {};
    try { body = req.postDataJSON() ?? {}; } catch { body = {}; }
    const mode = server.script.length ? server.script.shift()! : server.mode;
    server.patches.push({ id, body, keys: Object.keys(body).sort(), auth: req.headers()['authorization'] ?? '', mode, at: Date.now() });
    const apply = () => {
      const row = server.rows.get(id);
      if (row) server.rows.set(id, { ...row, ...body });
    };
    try {
      if (mode === 'abort') return await route.abort('internetdisconnected');
      if (mode === 'hold') {
        await new Promise<void>((resolve) => server.held.push(resolve));
      }
      apply();
      return await route.fulfill({ status: 204, body: '' });
    } catch {
      // The page gave up on the request (time limit) or closed.
    }
  });
  return server;
}

export const isPhone = () => test.info().project.name === 'mobile-touch';

export const card = (page: Page): Locator => page.locator(`[data-task-card][data-task-id="${TARGET_ID}"]`).first();
export const statusLabel = (page: Page) => card(page).locator('[data-testid="task-autosave-status"]:visible');
export const box = (page: Page) => card(page).locator('textarea:visible').first();

export async function openList(page: Page) {
  await page.goto('/app?view=today');
  await expect(card(page)).toBeVisible({ timeout: 25_000 });
  await card(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
}

/** Fake a tab switch: the page reports hidden/visible and hears visibilitychange. */
export const setVisibility = (page: Page, state: 'hidden' | 'visible') => page.evaluate((st) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => st });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => st === 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
}, state);

const caretToEnd = (page: Page) => box(page).evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });

/** Desktop: open the task's description edit box by today's markup (two clicks on the text). */
export async function openDescriptionBox(page: Page) {
  await openList(page);
  for (let i = 0; i < 3 && (await box(page).count()) === 0; i++) {
    await card(page).locator('p[data-description-read]:visible').first().click();
    await page.waitForTimeout(500);
  }
  await expect(box(page)).toBeVisible({ timeout: 5_000 });
  await expect(box(page)).toHaveValue(TARGET_DESC);
  await caretToEnd(page);
}

/** Desktop: open the title edit box (one click on the title). */
export async function openTitleBox(page: Page) {
  await openList(page);
  await card(page).locator('h3:visible').first().click();
  await expect(box(page)).toBeVisible({ timeout: 5_000 });
  await expect(box(page)).toHaveValue(TARGET_TITLE);
  await caretToEnd(page);
}

/** In-app page change WITHOUT blurring the box (no click): the router hears a popstate. */
export const spaNavigate = (page: Page, path: string) =>
  page.evaluate((p) => { history.pushState({}, '', p); window.dispatchEvent(new PopStateEvent('popstate')); }, path);

export const seededToken = (page: Page) =>
  page.evaluate((ref) => JSON.parse(localStorage.getItem(`sb-${ref}-auth-token`) || '{}').access_token as string, PROJECT_REF);

const textPatches = (server: AutosaveServer, column: 'title' | 'description') =>
  server.patches.filter((p) => p.id === TARGET_ID && column in p.body);

/** Every desktop case. */
export function registerDesktopAutosaveCases() {
  test.use({ actionTimeout: 15_000 });

  test('(a) type, wait 1.5 s: exactly one PATCH with only the changed column, the box keeps focus', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    const before = server.patches.length;
    await page.keyboard.type(' ADDED-A filter by department');
    await page.waitForTimeout(1_500);
    const mine = server.patches.slice(before);
    expect(mine.length, `PATCHes: ${JSON.stringify(mine)}`).toBe(1);
    expect(mine[0].id).toBe(TARGET_ID);
    expect(mine[0].keys, 'only the changed column').toEqual(['description']);
    expect(mine[0].body.description).toBe(`${TARGET_DESC} ADDED-A filter by department`);
    await expect(box(page), 'no click away: the box still has focus').toBeFocused();
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} ADDED-A filter by department`);
  });

  test('(b) type, then an in-app page change within 0.5 s: saved', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    await page.keyboard.type(' ADDED-B');
    await page.waitForTimeout(200);
    await spaNavigate(page, '/meetings');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/meetings');
    await page.waitForTimeout(3_000);
    expect(server.rows.get(TARGET_ID)!.description, `PATCHes: ${JSON.stringify(server.patches)}`).toBe(`${TARGET_DESC} ADDED-B`);
    const mine = textPatches(server, 'description');
    expect(mine.length).toBe(1);
    expect(mine[0].keys).toEqual(['description']);
  });

  test('(c) type, then reload: the unload-time request carries the text and the user\'s token', async ({ page, context, browserName }) => {
    test.setTimeout(60_000);
    // A 60 s pause: only the leave path can explain a request before the reload finishes.
    const server = await bootAutosaveRig(page, context, { debounceMs: 60_000 });
    await openDescriptionBox(page);
    const token = await seededToken(page);
    expect(token, 'seeded session token').toBeTruthy();
    await page.keyboard.type(' ADDED-C LOA filter');
    const t0 = Date.now();
    await page.reload();
    await expect(card(page)).toBeVisible({ timeout: 25_000 });
    await page.waitForTimeout(1_000);
    const unload = server.seen.filter((s) => s.id === TARGET_ID && s.at >= t0 && s.body && s.body.description === `${TARGET_DESC} ADDED-C LOA filter`);
    const path = await page.evaluate(() => sessionStorage.getItem('fos-autosave-leave-path'));
    console.log(`[A3 c] ${browserName}: leave path=${path} seen=${JSON.stringify(server.seen.filter((s) => s.at >= t0))} routed=${JSON.stringify(server.patches.filter((p) => p.at >= t0))}`);
    expect(unload.length, `unload-time PATCH sent once: ${JSON.stringify(server.seen)}`).toBe(1);
    expect(Object.keys(unload[0].body!), 'only the changed column').toEqual(['description']);
    expect(unload[0].auth, 'sent with the user\'s own token').toBe(`Bearer ${token}`);
  });

  test('(d) label: Saving... then Saved; offline -> Not saved, retrying, saves once when back; a late older reply never shows Saved', async ({ page, context }) => {
    test.setTimeout(90_000);
    // Long retry delays: only the browser's online event can explain the save when it returns.
    const server = await bootAutosaveRig(page, context, { delaysMs: [120_000] });
    await page.addInitScript(() => {
      (window as any).__labelLog = [] as string[];
      new MutationObserver(() => {
        const el = Array.from(document.querySelectorAll('[data-testid="task-autosave-status"]')).find((e) => (e as HTMLElement).getClientRects().length > 0);
        const text = el?.textContent ?? '';
        const log = (window as any).__labelLog as string[];
        if (log[log.length - 1] !== text) log.push(text);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await openDescriptionBox(page);
    await page.keyboard.type(' D1');
    await expect(statusLabel(page)).toHaveText('Saving...', { timeout: 2_000 });
    await expect(statusLabel(page)).toHaveText('Saved', { timeout: 5_000 });

    // Network down.
    server.mode = 'abort';
    await context.setOffline(true);
    await page.keyboard.type(' D2');
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 8_000 });
    await page.waitForTimeout(2_000);
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} D1`);
    const okBefore = server.patches.filter((p) => p.mode === 'ok').length;
    server.mode = 'ok';
    await context.setOffline(false);
    await expect(statusLabel(page)).toHaveText('Saved', { timeout: 8_000 });
    await page.waitForTimeout(1_500);
    const okAfter = server.patches.filter((p) => p.mode === 'ok').slice(okBefore);
    expect(okAfter.length, `saved once when back: ${JSON.stringify(okAfter)}`).toBe(1);
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} D1 D2`);

    // Late older reply: hold save 1, type more (save 2 waits behind it), release save 1.
    server.script = ['hold', 'hold'];
    await page.keyboard.type(' D3');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1);
    await page.keyboard.type(' D4');
    await page.waitForTimeout(1_500); // save 2's pause is over; it waits for save 1
    await page.evaluate(() => { (window as any).__labelLog = []; });
    server.release(); // save 1 (" D3") answers late
    await page.waitForTimeout(1_000);
    let log = await page.evaluate(() => (window as any).__labelLog as string[]);
    expect(log, `labels after the older reply: ${JSON.stringify(log)}`).not.toContain('Saved');
    await expect(statusLabel(page)).not.toHaveText('Saved');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1); // save 2 went out after save 1
    server.release();
    await expect(statusLabel(page)).toHaveText('Saved', { timeout: 5_000 });
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} D1 D2 D3 D4`);
    log = await page.evaluate(() => (window as any).__labelLog as string[]);
    expect(log[log.length - 1]).toBe('Saved');
  });

  test('(f) typing for 5 s across several autosaves: text exact incl. trailing space, caret at end, no second save on blur, list does not move', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    const scroller = await card(page).evaluate((el) => {
      let p = el.parentElement;
      while (p && !(p.scrollHeight > p.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
      if (p) p.setAttribute('data-a3-scroller', '1');
      return p ? { top: p.scrollTop, tag: p.tagName } : null;
    });
    const scrollTop = () => page.evaluate(() => {
      const p = document.querySelector('[data-a3-scroller]');
      return p ? p.scrollTop : window.scrollY;
    });
    const top0 = await scrollTop();
    const rect0 = await card(page).boundingBox();
    const words = [' alpha ', 'beta ', 'gamma ', 'delta '];
    for (const w of words) {
      await page.keyboard.type(w, { delay: 40 });
      await page.waitForTimeout(1_300);
    }
    // An echo of the saved row: the list re-reads (window focus) while the box still has focus.
    const getsBefore = server.listGets;
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(1_200);
    const typed = `${TARGET_DESC}${words.join('')}`;
    await expect(box(page), 'box text exact, trailing space kept').toHaveValue(typed);
    const sel = await box(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.value.length]);
    expect(sel, 'caret at the end').toEqual([typed.length, typed.length, typed.length]);
    await expect(box(page)).toBeFocused();
    const saves = textPatches(server, 'description');
    expect(saves.length, `several autosaves: ${JSON.stringify(saves.map((s) => s.body))}`).toBeGreaterThanOrEqual(3);
    expect(saves.every((s) => s.keys.length === 1)).toBe(true);
    expect(server.rows.get(TARGET_ID)!.description).toBe(typed.trim());
    const top1 = await scrollTop();
    const rect1 = await card(page).boundingBox();
    console.log(`[A3 f] scroller=${JSON.stringify(scroller)} scrollTop ${top0} -> ${top1}; card y ${rect0?.y} -> ${rect1?.y}; list re-reads ${getsBefore} -> ${server.listGets}`);
    expect(Math.abs(top1 - top0), 'list scrollTop').toBeLessThanOrEqual(8);
    expect(Math.abs((rect1?.y ?? 0) - (rect0?.y ?? 0)), 'card did not move').toBeLessThanOrEqual(8);
    const count = server.patches.length;
    await box(page).evaluate((el: HTMLTextAreaElement) => el.blur());
    await page.waitForTimeout(1_500);
    expect(server.patches.slice(count), 'no second save on blur').toEqual([]);
  });

  test('(g) type, then within 0.5 s pick a priority or tick Done: the stored row ends with the NEW text', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    await page.keyboard.type(' ADDED-G1');
    await page.waitForTimeout(150);
    await card(page).locator('button:visible', { hasText: /^medium$/ }).first().click();
    await page.getByRole('menuitem', { name: 'high' }).click();
    await page.waitForTimeout(2_000);
    let row = server.rows.get(TARGET_ID)!;
    expect(row.priority).toBe('high');
    expect(row.description, `PATCHes: ${JSON.stringify(server.patches.map((p) => p.body))}`).toBe(`${TARGET_DESC} ADDED-G1`);

    // After an autosave (the host's copy may lag), the title box, then Done.
    await card(page).locator('h3:visible').first().click();
    await expect(box(page)).toHaveValue(TARGET_TITLE);
    await caretToEnd(page);
    await page.keyboard.type(' renamed');
    await page.waitForTimeout(150);
    await card(page).getByRole('checkbox').locator('visible=true').first().click();
    await page.waitForTimeout(2_500);
    row = server.rows.get(TARGET_ID)!;
    expect(row.status).toBe('completed');
    expect(row.title).toBe(`${TARGET_TITLE} renamed`);
    expect(row.description).toBe(`${TARGET_DESC} ADDED-G1`);
    const fullRows = server.patches.filter((p) => p.keys.length > 1);
    expect(fullRows.length, 'the full-row updates happened').toBeGreaterThanOrEqual(2);
    for (const p of fullRows) {
      expect(p.body.description, 'no full-row write carries the old description').toBe(`${TARGET_DESC} ADDED-G1`);
    }
    expect(fullRows[fullRows.length - 1].body.title).toBe(`${TARGET_TITLE} renamed`);
  });

  test('(h) emptying the title or the description writes nothing empty (today\'s behaviour kept)', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openTitleBox(page);
    await box(page).fill('');
    await page.waitForTimeout(1_500);
    expect(server.patches, 'emptied title: no autosave').toEqual([]);
    await box(page).evaluate((el: HTMLTextAreaElement) => el.blur());
    await page.waitForTimeout(1_000);
    expect(server.patches.filter((p) => 'title' in p.body), 'no title write at all').toEqual([]);
    await expect(card(page).locator('h3:visible').first()).toHaveText(TARGET_TITLE);

    await card(page).locator('p[data-description-read]:visible').first().click();
    await page.waitForTimeout(400);
    if ((await box(page).count()) === 0) await card(page).locator('p[data-description-read]:visible').first().click();
    await expect(box(page)).toHaveValue(TARGET_DESC);
    await box(page).fill('');
    await page.waitForTimeout(1_500);
    expect(server.patches.filter((p) => 'description' in p.body), 'emptied description: no autosave').toEqual([]);
    await box(page).evaluate((el: HTMLTextAreaElement) => el.blur());
    await page.waitForTimeout(1_000);
    for (const p of server.patches) {
      expect('description' in p.body, `no write touches the description: ${JSON.stringify(p.body)}`).toBe(false);
      expect(p.body.title === '' , 'never an empty title').toBe(false);
    }
    expect(server.rows.get(TARGET_ID)!.description, 'stored description not cleared').toBe(TARGET_DESC);
    expect(server.rows.get(TARGET_ID)!.title).toBe(TARGET_TITLE);
  });

  test('(h2) Backspace through the whole text, then blur or change page: nothing on the way to empty is written', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openTitleBox(page);
    await page.keyboard.type('X');
    for (let i = 0; i < TARGET_TITLE.length + 1; i++) await page.keyboard.press('Backspace');
    await expect(box(page)).toHaveValue('');
    await page.waitForTimeout(1_500);
    await box(page).evaluate((el: HTMLTextAreaElement) => el.blur());
    await page.waitForTimeout(1_000);
    expect(server.patches.map((p) => p.body), 'title: nothing written').toEqual([]);
    await expect(card(page).locator('h3:visible').first()).toHaveText(TARGET_TITLE);

    await card(page).locator('p[data-description-read]:visible').first().click();
    await page.waitForTimeout(400);
    if ((await box(page).count()) === 0) await card(page).locator('p[data-description-read]:visible').first().click();
    await expect(box(page)).toHaveValue(TARGET_DESC);
    await caretToEnd(page);
    for (let i = 0; i < TARGET_DESC.length; i++) await page.keyboard.press('Backspace');
    await expect(box(page)).toHaveValue('');
    await spaNavigate(page, '/meetings'); // no blur: the card unmounts
    await page.waitForTimeout(2_500);
    for (const p of server.patches) {
      expect('description' in p.body, `no write touches the description: ${JSON.stringify(p.body)}`).toBe(false);
      expect('title' in p.body, `no title write: ${JSON.stringify(p.body)}`).toBe(false);
    }
    expect(server.rows.get(TARGET_ID)!.description).toBe(TARGET_DESC);
    expect(server.rows.get(TARGET_ID)!.title).toBe(TARGET_TITLE);
  });

  test('(d2) a reply that never comes: the 10 s limit (shortened here) ends it, "Not saved, retrying", then saved', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context, { timeoutMs: 2_000, delaysMs: [1_000] });
    await openDescriptionBox(page);
    server.script = ['hold']; // never released
    await page.keyboard.type(' HUNG');
    await expect(statusLabel(page)).toHaveText('Not saved, retrying', { timeout: 6_000 });
    await expect(statusLabel(page)).toHaveText('Saved', { timeout: 6_000 });
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} HUNG`);
    expect(server.patches.length, `attempts: ${JSON.stringify(server.patches.map((p) => p.mode))}`).toBe(2);
  });

  test('(i) after an autosave, the Edit pane puts the old text back: a later priority change keeps the Edit pane\'s text', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    await page.keyboard.type(' AUTOSAVED');
    await page.waitForTimeout(1_500);
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} AUTOSAVED`);
    await box(page).evaluate((el: HTMLTextAreaElement) => el.blur());
    await page.waitForTimeout(500);
    await card(page).hover();
    await card(page).getByTitle('Edit task').locator('visible=true').first().click();
    const pane = page.locator('[data-side-panel="true"]');
    await expect(pane.locator('#description')).toHaveValue(`${TARGET_DESC} AUTOSAVED`, { timeout: 8_000 });
    await pane.locator('#description').fill(TARGET_DESC);
    await pane.getByRole('button', { name: 'Save Changes' }).click();
    await expect.poll(() => server.rows.get(TARGET_ID)!.description, { timeout: 5_000 }).toBe(TARGET_DESC);
    await page.waitForTimeout(800);
    await card(page).locator('button:visible', { hasText: /^medium$/ }).first().click();
    await page.getByRole('menuitem', { name: 'high' }).click();
    await page.waitForTimeout(1_500);
    const row = server.rows.get(TARGET_ID)!;
    expect(row.priority).toBe('high');
    expect(row.description, `PATCHes: ${JSON.stringify(server.patches.map((p) => p.body))}`).toBe(TARGET_DESC);
  });

  test('(order1) an older save is slow, more is typed, the tab is hidden and shown: the newer text goes out once, the row ends on it', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    server.script = ['hold', 'hold'];
    await page.keyboard.type(' O1');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1);
    await page.keyboard.type(' O2');
    await page.waitForTimeout(200);
    await setVisibility(page, 'hidden');
    await page.waitForTimeout(300);
    await setVisibility(page, 'visible');
    await page.waitForTimeout(500);
    server.release(); // the older save (O1) answers
    await page.waitForTimeout(2_000);
    while (server.held.length) { server.release(); await page.waitForTimeout(300); }
    await page.waitForTimeout(1_500);
    const sends = (text: string) => server.seen.filter((x) => x.id === TARGET_ID && x.body?.description === text).length;
    expect(sends(`${TARGET_DESC} O1`), `O1 sends: ${JSON.stringify(server.seen.map((x) => x.body))}`).toBe(1);
    expect(sends(`${TARGET_DESC} O1 O2`), 'O2 sends').toBe(1);
    expect(server.rows.get(TARGET_ID)!.description).toBe(`${TARGET_DESC} O1 O2`);
    await expect(statusLabel(page)).toHaveText('Saved');
  });

  test('(order2) a tab switch sends K1 as keepalive and it is slow, K2 is typed: K2 waits for K1\'s answer, the row ends on K2', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    await page.keyboard.type(' K1');
    await page.waitForTimeout(150);
    server.script = ['hold'];
    await setVisibility(page, 'hidden');
    await page.waitForTimeout(100);
    await setVisibility(page, 'visible');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1);
    await caretToEnd(page);
    await page.keyboard.type(' K2');
    await page.waitForTimeout(2_000);
    const k2 = `${TARGET_DESC} K1 K2`;
    expect(server.patches.filter((p) => p.body.description === k2).length, 'K2 not sent while K1 is unanswered').toBe(0);
    server.release();
    await page.waitForTimeout(1_500);
    expect(server.seen.filter((x) => x.body?.description === `${TARGET_DESC} K1`).length, 'K1 sent once').toBe(1);
    expect(server.seen.filter((x) => x.body?.description === k2).length, 'K2 sent once').toBe(1);
    expect(server.rows.get(TARGET_ID)!.description, 'server ends on the newest').toBe(k2);
  });

  // Back/forward cache: the page hides with an older save in flight and comes back.
  const bfcacheOut = async (page: Page) => {
    await setVisibility(page, 'hidden');
    await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
    await page.waitForTimeout(300);
    await setVisibility(page, 'visible');
    await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await page.waitForTimeout(300);
  };

  test('(bf1) back/forward cache, older save answers BEFORE the pagehide keepalive: the newest text goes out once', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    server.script = ['hold', 'hold'];
    await page.keyboard.type(' P1');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1);
    await page.keyboard.type(' P2');
    await page.waitForTimeout(200);
    await bfcacheOut(page);
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(2); // the newest text went out at pagehide
    server.release(); // older (P1) answers first
    await page.waitForTimeout(1_000);
    server.release(); // then the pagehide keepalive (P2)
    await page.waitForTimeout(2_000);
    const p2 = `${TARGET_DESC} P1 P2`;
    expect(server.patches.filter((p) => p.body.description === p2).length, `seq ${JSON.stringify(server.patches.map((p) => [p.mode, p.body.description]))}`).toBe(1);
    expect(server.rows.get(TARGET_ID)!.description).toBe(p2);
    await expect(statusLabel(page)).toHaveText('Saved');
  });

  test('(bf2) back/forward cache, the pagehide keepalive answers FIRST and the older save lands after it: the newest text is sent again so the row ends on it', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openDescriptionBox(page);
    server.script = ['hold'];
    await page.keyboard.type(' P1');
    await expect.poll(() => server.held.length, { timeout: 5_000 }).toBe(1);
    await page.keyboard.type(' P2');
    await page.waitForTimeout(200);
    await bfcacheOut(page);
    const p2 = `${TARGET_DESC} P1 P2`;
    expect(server.rows.get(TARGET_ID)!.description, 'the pagehide keepalive landed').toBe(p2);
    server.release(); // the older save lands now, AFTER the newest: the server holds the OLDER text
    await expect.poll(() => server.rows.get(TARGET_ID)!.description, { timeout: 1_000 }).toBe(`${TARGET_DESC} P1`);
    await page.waitForTimeout(2_000);
    expect(server.rows.get(TARGET_ID)!.description, 'the row ends on the newest text').toBe(p2);
    expect(server.patches.filter((p) => p.body.description === p2).length, 'sent at pagehide and once more after the older answer').toBe(2);
    await expect(statusLabel(page)).toHaveText('Saved');
  });
}

/** Phone (390 wide): no inline edit box (tap opens the read view, Edit opens the Edit pane). */
export function registerPhoneAutosaveCases() {
  test.use({ actionTimeout: 15_000 });

  test('phone: tap -> read view -> Edit pane; no inline box, and the Edit pane does not autosave (Cancel still discards)', async ({ page, context }) => {
    test.setTimeout(60_000);
    const server = await bootAutosaveRig(page, context);
    await openList(page);
    const title = card(page).getByText(TARGET_TITLE).locator('visible=true').first();
    const b = (await title.boundingBox())!;
    await page.touchscreen.tap(b.x + Math.min(40, b.width / 2), b.y + b.height / 2);
    const sheet = page.locator('[data-task-read-sheet]');
    await expect(sheet).toBeVisible({ timeout: 8_000 });
    await page.waitForTimeout(700); // the sheet's slide-in settles before the Edit button is measured
    expect(await page.locator('[data-task-card] textarea:visible').count(), 'no inline edit box on the phone').toBe(0);
    const edit = sheet.getByRole('button', { name: 'Edit', exact: true });
    const eb = (await edit.boundingBox())!;
    await page.touchscreen.tap(eb.x + eb.width / 2, eb.y + eb.height / 2);
    const pane = page.locator('.lg-editsheet');
    await expect(pane).toBeVisible({ timeout: 8_000 });
    await expect(pane.locator('#description')).toHaveValue(TARGET_DESC);
    await pane.locator('#description').fill(`${TARGET_DESC} PHONE-EDIT`);
    await page.waitForTimeout(2_000);
    expect(server.patches, 'the Edit pane does not autosave').toEqual([]);
    await pane.getByRole('button', { name: 'Cancel' }).last().tap();
    await page.waitForTimeout(1_500);
    expect(server.patches, 'Cancel discards').toEqual([]);
    expect(server.rows.get(TARGET_ID)!.description).toBe(TARGET_DESC);
    expect(await statusLabel(page).count(), 'no autosave label').toBe(0);
  });
}
