// The edit box of a long open task must never move the text (2026-12-04).
//
// Igor's recording (2026-12-04): "I'll go select this and it closes by itself, but it doesn't close,
// it moves" and "as soon as I let go, the focus changes". In a task taller than the window, the read
// view turning into the edit box (a released drag, a click-to-type) jumped the list hundreds of px in
// one frame. Cause: the edit box mounted one row tall and the old autosize set height 'auto' and read
// scrollHeight, so the list lost about 860 px for an instant and the browser cut its scrollTop. Typing
// ran the same autosize on every key. The fix sizes the box from an invisible copy of its text in the
// same grid cell, so the box is never one row tall in a laid-out frame.
//
// LIVE against the demo account: zz rows, cleanup of exactly this run's ids, baseline 3 projects / 7
// tasks. Every gesture is a REAL mouse gesture at coordinates. Per-frame sampling with rAF.
//
// Run: PW_PORT=8095 npx playwright test tests/desktop-task-edit-no-jump.spec.ts --project=desktop-mouse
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

const restHeaders = (s: Session, extra: Record<string, string> = {}) => ({
  apikey: ANON_KEY, Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json', ...extra,
});

const restSignIn = async (request: APIRequestContext): Promise<Session> => {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    data: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  expect(res.ok(), 'REST sign-in as the demo account must succeed').toBeTruthy();
  const body = await res.json();
  return { token: body.access_token, userId: body.user.id };
};

const restInsert = async (request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks', row: Record<string, unknown>): Promise<string> => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/${table}`, { headers: restHeaders(s, { Prefer: 'return=representation' }), data: row });
  expect(res.ok(), `insert into ${table} must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  expect(rows.length).toBe(1);
  return rows[0].id as string;
};

const restDelete = async (request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks', id: string): Promise<string | null> => {
  const res = await request.delete(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, { headers: restHeaders(s, { Prefer: 'return=representation' }) });
  if (!res.ok()) return `${table} ${id}: HTTP ${res.status()}`;
  const rows = await res.json();
  return rows.length === 1 ? null : `${table} ${id}: delete removed ${rows.length} rows`;
};

const restCount = async (request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks'): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, { headers: restHeaders(s, { Prefer: 'count=exact' }) });
  expect(res.ok()).toBeTruthy();
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

const readDescription = async (request: APIRequestContext, s: Session, id: string): Promise<string> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=description&id=eq.${id}`, { headers: restHeaders(s) });
  expect(res.ok()).toBeTruthy();
  return ((await res.json())[0]?.description as string | null) ?? '';
};

const resetDescription = async (request: APIRequestContext, s: Session, id: string, description: string) => {
  const res = await request.patch(`${SUPABASE_URL}/rest/v1/focusos_tasks?id=eq.${id}`, { headers: restHeaders(s), data: { description } });
  expect(res.ok()).toBeTruthy();
};

const signIn = async (page: Page) => {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
};

// Shaped like Igor's "Priorities" task (2026-12-04 recording): long lines, then short lines; taller
// than the 790 px window, with ONE task under it in the next priority group ("HIGH 1").
const LONG = ['1. Dashboard', '- Booking System + Teacher Coverage now FINISHED', '- Updated R3 and OTP forms FINISHED',
  '+ Combine ALL R3s into October R3s (Rename it Term 1 26? or Leave it as Oct 26?)', '+ Finish RECOMMENDATIONS for the remaining R3s',
  '+ PD FOR COACHES/INSPECTORS ON THE NEW FEATURES', '+ Teacher Portal', '+ Google SSO', '+ APR Process (Archify it first + Work on it with Brendan)',
  '2. Attendance App (Working through the wishlist for Secondary + Primary)', '4. The Feedback App -', '3. Pat Data and Cat 4 correlation dashboard (Victoria and Ang)',
  '5. Calendar Automation - Needs to be ready Start of Next Term', '- Teacher Calendars', '+ Student Calendars in Google Calendars', '6. IRL/TRS Automation - Start of Next Term',
  '+ IRL automation', '7. The Academic Reports - Start working on it aiming for end of Term 2.', '8. Lesson Planning Pipeline - ???', '9. AI and Data Policies - ??? *** ???',
  '10. I would like to do some courses with Anthropic. It is free.ffs'];
const SHORT = ['sadf', 'asdf', 'asd', 'fsad', 'fsad', 'fasd', 'fsad', 'fsad', 'fsa', 'dfs', 'adf', 'sadf', 'sadf', 'sadf', 'sadf', 'sadf', 'sad', 'fsad', 'fsda', 'fsd', 'afsda', 'sdaf', 'sadf'];
const DESCRIPTION = [...LONG, ...SHORT].join('\n');
const DRAGGED = SHORT.slice(-9).join('\n'); // the last 9 lines, dragged over below

const card = (page: Page, title: string): Locator => page.locator('[data-task-card]').filter({ hasText: title }).first();
const readText = (page: Page, title: string): Locator => card(page, title).locator('p.whitespace-pre-wrap:visible').first();

const foldSettled = async (page: Page) => {
  await expect.poll(
    () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-task-card]')].some((e) => e.style.height !== '')),
    { timeout: 5000, message: 'the open/close fold settles' },
  ).toBe(false);
};

const lineY = async (loc: Locator, fromEnd: number) => {
  const b = (await loc.boundingBox())!;
  const m = await loc.evaluate((el) => { const cs = getComputedStyle(el); return { lh: parseFloat(cs.lineHeight) || 20, pb: parseFloat(cs.paddingBottom) || 0 }; });
  return { y: b.y + b.height - m.pb - m.lh / 2 - fromEnd * m.lh, b, lh: m.lh };
};

/**
 * Per-frame sampler: where the LAST line of the description sits on screen (bottom edge of the
 * visible read view or edit box), and the scrollTop of the list. Started before the gesture.
 */
const startSampler = (page: Page, title: string) => page.evaluate((t) => {
  const c = [...document.querySelectorAll('[data-task-card]')].find((e) => e.textContent?.includes(t))!;
  let s = c.parentElement as HTMLElement | null;
  while (s && !(s.scrollHeight > s.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
  const w = window as unknown as { __f: { t: number; bottom: number | null; st: number }[]; __stop: boolean };
  w.__f = []; w.__stop = false;
  const t0 = performance.now();
  const tick = () => {
    const ta = [...c.querySelectorAll('textarea')].find((x) => x.getClientRects().length && x.value.length > 100);
    const p = [...c.querySelectorAll('p.whitespace-pre-wrap')].find((x) => x.getClientRects().length);
    const el = (ta ?? p) as HTMLElement | undefined;
    w.__f.push({ t: performance.now() - t0, bottom: el ? el.getBoundingClientRect().bottom : null, st: s ? s.scrollTop : 0 });
    if (!w.__stop) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}, title);
const markNow = (page: Page) => page.evaluate(() => (window as unknown as { __f: { t: number }[] }).__f.at(-1)?.t ?? 0);
const stopSampler = (page: Page) => page.evaluate(() => { const w = window as unknown as { __f: { t: number; bottom: number | null; st: number }[]; __stop: boolean }; w.__stop = true; return w.__f; });

const worstMove = (frames: { t: number; bottom: number | null }[], tMark: number) => {
  const before = frames.filter((f) => f.t <= tMark).at(-1)!;
  const after = frames.filter((f) => f.t > tMark);
  expect(after.length, 'frames were sampled after the gesture').toBeGreaterThan(20);
  return Math.max(...after.map((f) => Math.abs((f.bottom ?? -9999) - (before.bottom ?? 0))));
};

test.describe('desktop: the edit box of a long open task never moves the text', () => {
  test.use({ viewport: { width: 1335, height: 790 } });
  let s: Session;
  let projectId = '';
  let taskId = '';
  const others: string[] = [];
  const stamp = Date.now().toString().slice(-6);
  const TITLE = `zz Priorities ${stamp}`;

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz NoJump ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    for (let i = 1; i <= 4; i++) others.push(await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: `zz Above ${i} ${stamp}`, description: `note ${i}\nsecond line ${i}`, status: 'todo', priority: 'urgent' }));
    taskId = await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: TITLE, description: DESCRIPTION, status: 'todo', priority: 'urgent' });
    others.push(await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: `zz Below 1 ${stamp}`, description: '1. below note', status: 'todo', priority: 'high' }));
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    for (const id of [taskId, ...others]) { if (!id) continue; const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    expect(leaks, 'every row this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  /** Open the long task with one real click and bring the end of its text into view (the recording). */
  const openAtEnd = async (page: Page) => {
    await page.goto(`${BASE}/app?view=${projectId}`);
    await expect(card(page, TITLE)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(900);
    const compact = page.locator('.lg-density button', { hasText: 'Compact' }).first();
    if (await compact.isVisible()) await compact.click();
    await page.waitForTimeout(300);
    await readText(page, TITLE).scrollIntoViewIfNeeded();
    const pb = (await readText(page, TITLE).boundingBox())!;
    await page.mouse.click(pb.x + 120, pb.y + 8);
    await foldSettled(page);
    await page.waitForTimeout(300);
    await readText(page, TITLE).evaluate((el) => el.scrollIntoView({ block: 'end' }));
    await page.waitForTimeout(400);
  };

  test.beforeEach(async ({ page, request }) => {
    await resetDescription(request, s, taskId, DESCRIPTION);
    await signIn(page);
  });

  test('a drag over the last lines, released in the card padding: the text stays put and stays selected', async ({ page }) => {
    await openAtEnd(page);
    const last = await lineY(readText(page, TITLE), 0);
    const first = await lineY(readText(page, TITLE), 8);
    const cb = (await card(page, TITLE).boundingBox())!;
    await startSampler(page, TITLE);
    await page.waitForTimeout(150);
    await page.mouse.move(last.b.x + 40, last.y);
    await page.mouse.down();
    await page.mouse.move(last.b.x + 20, (last.y + first.y) / 2, { steps: 8 });
    await page.mouse.move(cb.x + 3, first.y - 4, { steps: 8 });
    await page.waitForTimeout(150);
    const tUp = await markNow(page);
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const frames = await stopSampler(page);
    expect(worstMove(frames, tUp), 'the last line moves 8 px or less on every frame after the release').toBeLessThanOrEqual(8);
    const picked = await page.evaluate(() => { const t = document.activeElement as HTMLTextAreaElement; return t?.tagName === 'TEXTAREA' ? t.value.slice(t.selectionStart, t.selectionEnd) : null; });
    expect(picked, 'the edit box selects exactly the dragged lines').toBe(DRAGGED);
  });

  test('a plain second click on a bottom line: the text stays put and the caret lands there', async ({ page }) => {
    await openAtEnd(page);
    const line = await lineY(readText(page, TITLE), 2);
    await startSampler(page, TITLE);
    await page.waitForTimeout(150);
    const tUp = await markNow(page);
    await page.mouse.click(line.b.x + 12, line.y);
    await page.waitForTimeout(1200);
    const frames = await stopSampler(page);
    expect(worstMove(frames, tUp), 'the last line moves 8 px or less on every frame after the click').toBeLessThanOrEqual(8);
    const caret = await page.evaluate(() => { const t = document.activeElement as HTMLTextAreaElement; return t?.tagName === 'TEXTAREA' ? [t.selectionStart, t.selectionEnd] : null; });
    const lineStart = DESCRIPTION.length - SHORT.slice(-3).join('\n').length;
    expect(caret, 'a collapsed caret in the edit box').not.toBeNull();
    expect(caret![0]).toBe(caret![1]);
    expect(caret![0], 'the caret sits on the clicked line').toBeGreaterThanOrEqual(lineStart);
    expect(caret![0]).toBeLessThanOrEqual(lineStart + SHORT.at(-3)!.length);
  });

  test('typing a letter at the end of the open edit box does not move the list', async ({ page }) => {
    await openAtEnd(page);
    const line = await lineY(readText(page, TITLE), 0);
    // First click opens the edit box with the caret on the last line; then a real click at the end.
    await page.mouse.click(line.b.x + 12, line.y);
    await page.waitForTimeout(1200);
    const ta = card(page, TITLE).locator('textarea:visible');
    const tl = await lineY(ta, 0);
    await page.mouse.click(tl.b.x + tl.b.width - 20, tl.y);
    await page.waitForTimeout(400);
    const atEnd = await page.evaluate(() => { const t = document.activeElement as HTMLTextAreaElement | null; return t?.tagName === 'TEXTAREA' && t.selectionStart === t.value.length; });
    expect(atEnd, 'the real click put the caret at the end').toBe(true);
    await startSampler(page, TITLE);
    await page.waitForTimeout(150);
    const tKey = await markNow(page);
    await page.keyboard.type('x');
    await page.waitForTimeout(800);
    const frames = await stopSampler(page);
    const st0 = frames.filter((f) => f.t <= tKey).at(-1)!.st;
    const moved = Math.max(...frames.filter((f) => f.t > tKey).map((f) => Math.abs(f.st - st0)));
    expect(moved, 'the list moves 2 px or less while typing').toBeLessThanOrEqual(2);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);
  });
});

// A long link in an open task (2026-12-04, after 7f00269): the read view drew links with
// `break-all`, filling each line to the edge, while the edit box breaks a link after a slash, hyphen or
// question mark. A 220-character Google Docs link took 2 lines in the read view and 3 in the edit box,
// so every line under it moved down 20 px when the read view turned into the edit box. And a link with
// no break point at all (400 characters) stretched the edit box's grid track, so the edit box ran off
// the card sideways (card scrollWidth 2730 against 989). Both are checked here with a real click on a
// line BELOW the links, sampled on every frame.
test.describe('desktop: a long link in an open task wraps the same in the read view and the edit box', () => {
  test.use({ viewport: { width: 1335, height: 790 } });
  let s: Session;
  let projectId = '';
  let taskId = '';
  const stamp = Date.now().toString().slice(-6);
  const TITLE = `zz LinkWrap ${stamp}`;
  const GDOC = 'https://docs.google.com/document/d/16GHS9HJdVZGleuP29plE5HglbOrEXes86VGWsBgoRUedit/edit?usp=drive-dynamite&ts=6b05370f&tab=t.0&heading=h.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-long-tail-0123456789';
  const NOHYPHEN = 'https://example.com/' + 'abcdefghij'.repeat(38);
  const MARK = 'zzmark line below';
  const LINK_DESCRIPTION = ['1. Dashboard', 'Link: ' + GDOC + ' and more', 'Raw ' + NOHYPHEN + ' tail', 'line 1 sadf', MARK].join('\n');

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz LinkWrap ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    taskId = await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: TITLE, description: LINK_DESCRIPTION, status: 'todo', priority: 'urgent' });
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    if (taskId) { const l = await restDelete(request, s, 'focusos_tasks', taskId); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    expect(leaks, 'every row this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  test('a click on a line below the links: same height, the line stays put, nothing sticks out sideways', async ({ page, request }) => {
    await resetDescription(request, s, taskId, LINK_DESCRIPTION);
    await signIn(page);
    await page.goto(`${BASE}/app?view=${projectId}`);
    await expect(card(page, TITLE)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(900);
    const compact = page.locator('.lg-density button', { hasText: 'Compact' }).first();
    if (await compact.isVisible()) await compact.click();
    await page.waitForTimeout(300);
    const read = card(page, TITLE).locator('[data-description-read]:visible').first();
    await read.scrollIntoViewIfNeeded();
    const pb = (await read.boundingBox())!;
    await page.mouse.click(pb.x + 30, pb.y + 8); // "1. Dashboard": plain text, not a link
    await foldSettled(page);
    await page.waitForTimeout(300);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), { message: 'the first click only opens the task' }).not.toBe('TEXTAREA');

    // Where the marker line sits: the first character's box, in the read view or in the edit box's
    // sizing copy (an invisible copy of the text in the same grid cell that wraps exactly like the box).
    const geo = await read.evaluate((el, mark) => {
      const markTop = (host: Element) => {
        const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT); let n: Node | null; let off = 0;
        const at = (host.textContent ?? '').indexOf(mark);
        while ((n = w.nextNode())) { const t = n as Text; if (at >= off && at < off + t.data.length) { const r = document.createRange(); r.setStart(t, at - off); r.setEnd(t, at - off + 1); return r.getClientRects()[0] ?? null; } off += t.data.length; }
        return null;
      };
      const c = el.closest('[data-task-card]')!;
      const w = window as unknown as { __mf: { t: number; top: number | null; kind: string }[]; __mstop: boolean };
      w.__mf = []; w.__mstop = false; const t0 = performance.now();
      const tick = () => {
        const ta = [...c.querySelectorAll('textarea')].find((x) => x.getClientRects().length && x.value.includes(mark));
        const p = [...c.querySelectorAll('[data-description-read]')].find((x) => x.getClientRects().length);
        const host = ta ? ta.parentElement!.querySelector('div[aria-hidden="true"]') : p;
        const r = host ? markTop(host) : null;
        w.__mf.push({ t: performance.now() - t0, top: r ? r.top : null, kind: ta ? 'edit' : p ? 'read' : 'none' });
        if (!w.__mstop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const m = markTop(el)!;
      return { x: m.left + 20, y: m.top + m.height / 2, readH: el.getBoundingClientRect().height, cardSW: c.scrollWidth, cardCW: c.clientWidth };
    }, MARK);
    expect(geo.cardSW, 'the open read view stays inside the card').toBeLessThanOrEqual(geo.cardCW);
    await page.waitForTimeout(150);
    const tDown = await page.evaluate(() => (window as unknown as { __mf: { t: number }[] }).__mf.at(-1)?.t ?? 0);
    await page.mouse.click(geo.x, geo.y);
    await page.waitForTimeout(900);
    const frames = await page.evaluate(() => { const w = window as unknown as { __mf: { t: number; top: number | null; kind: string }[]; __mstop: boolean }; w.__mstop = true; return w.__mf; });
    const before = frames.filter((f) => f.t <= tDown).at(-1)!;
    const after = frames.filter((f) => f.t > tDown && f.top !== null);
    expect(after.some((f) => f.kind === 'edit'), 'the read view turned into the edit box').toBe(true);
    const moved = Math.max(...after.map((f) => Math.abs((f.top as number) - (before.top as number))));
    expect(moved, 'the clicked line moves 2 px or less on every frame of the swap').toBeLessThanOrEqual(2);
    const edit = await page.evaluate((mark) => {
      const t = document.activeElement as HTMLTextAreaElement; if (t?.tagName !== 'TEXTAREA') return null;
      const c = t.closest('[data-task-card]')!;
      return { h: t.getBoundingClientRect().height, sw: t.scrollWidth, cw: t.clientWidth, cardSW: c.scrollWidth, cardCW: c.clientWidth, caret: t.selectionStart, markAt: t.value.indexOf(mark) };
    }, MARK);
    expect(edit, 'the click opened the edit box').not.toBeNull();
    expect(Math.abs(edit!.h - geo.readH), 'the edit box is the read view\'s height').toBeLessThanOrEqual(1);
    expect(edit!.sw, 'the edit box does not run off sideways').toBeLessThanOrEqual(edit!.cw);
    expect(edit!.cardSW, 'the card does not scroll sideways with the edit box open').toBeLessThanOrEqual(edit!.cardCW);
    expect(edit!.caret, 'the caret lands on the clicked line').toBeGreaterThanOrEqual(edit!.markAt);
    expect(edit!.caret).toBeLessThanOrEqual(edit!.markAt + MARK.length);
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 300);
    await page.waitForTimeout(500);
    expect(await readDescription(request, s, taskId), 'nothing was written').toBe(LINK_DESCRIPTION);
  });
});
