// Select lines in an open task's description, press delete: the lines must go (2026-12-03).
//
// Igor's report (screen recording, 2026-12-03): he opened a long task with one
// click, drag-selected about 28 lines at the end of its description and pressed
// delete. Often nothing was deleted, and a dark outline appeared around the
// whole task list panel.
//
// Cause (proven by handoff/evidence/bug-select-delete-2026-12-03/builder/
// probe-select-delete.mjs, WebKit and Chromium): one click opens the task in its
// READ view, a plain <p>, not an edit box. A drag there selects static text.
//   - Released outside the <p> (card padding, below, outside the card): no edit
//     box exists and focus sits on the nearest focusable ancestor, the Radix
//     Tabs panel (tabindex 0). The key does nothing; the key press turns on
//     that panel's :focus-visible ring = the dark outline.
//   - Released inside the <p>: the click enters the edit box with a collapsed
//     caret, the selection is gone, and Backspace deletes ONE character (saved).
// Present since the read view exists (fails the same on d3a5408 and caedf54).
//
// LIVE against the demo account like tests/desktop-task-drag-select.spec.ts:
// zz rows, cleanup of exactly this run's ids, baseline 3 projects / 7 tasks.
// Every gesture is a REAL mouse gesture at coordinates, never locator.click().
//
// Run: PW_PORT=8095 npx playwright test tests/desktop-task-select-delete.spec.ts --project=desktop-mouse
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

// Shaped like Igor's "Priorities" task: long lines (one with links) then 28 short lines.
const KEEP_LINES = [
  '1. Dashboard', '- Booking System + Teacher Coverage now FINISHED', '- Updated R3 and OTP forms FINISHED',
  '+ Combine ALL R3s into October R3s (Rename it Term 1 26? or Leave it as Oct 26?)',
  '+ Finish RECOMMENDATIONS for the remaining R3s', '+ Teacher Portal', '+ Google SSO',
  'Links: https://docs.google.com/document/d/1XyZ_ab-cd/edit?tab=t.0 and www.example.com/page',
  '10. I would like to do some courses with Anthropic, it is free.',
];
const SHORT = ['sadf', 'asdf', 'asd', 'fsad', 'fsad', 'fasd', 'fsad', 'fsad', 'fsa', 'dfs', 'adf', 'sadf', 'sadf', 'sadf', 'sadf', 'sadf', 'sadf', 'sad', 'fsad', 'fsda', 'fsd', 'afsda', 'sdaf', 'sadf', 'qwer', 'zxcv', 'tyui', 'ghjk'];
const KEEP = KEEP_LINES.join('\n');
const DESCRIPTION = `${KEEP}\n${SHORT.join('\n')}`;

const card = (page: Page, title: string): Locator => page.locator('[data-task-card]').filter({ hasText: title }).first();
const metaRow = (page: Page, title: string): Locator => card(page, title).locator(':text-is("no date"):visible');
const readText = (page: Page, title: string): Locator => card(page, title).locator('p.whitespace-pre-wrap:visible').first();
const editor = (page: Page, title: string): Locator => card(page, title).locator('textarea:visible');

const foldSettled = async (page: Page) => {
  await expect.poll(
    () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-task-card]')].some((e) => e.style.height !== '')),
    { timeout: 5000, message: 'the open/close fold settles' },
  ).toBe(false);
};

const setDensity = async (page: Page, d: 'Compact' | 'Full') => {
  const btn = page.locator('.lg-density button', { hasText: d }).first();
  if (await btn.isVisible()) await btn.click();
  await page.waitForTimeout(300);
};

/** One real click on the description text: opens the task into its read view (Compact). */
const openTask = async (page: Page, title: string, { settle = true } = {}) => {
  await expect(metaRow(page, title), 'a closed task shows no meta row (Compact density)').toHaveCount(0);
  await readText(page, title).scrollIntoViewIfNeeded();
  const b = (await readText(page, title).boundingBox())!;
  await page.mouse.click(b.x + 120, b.y + 8);
  if (settle) {
    await expect(metaRow(page, title), 'one click on the text opens the task').toHaveCount(1);
    await foldSettled(page);
  } else {
    await page.waitForTimeout(60);
  }
};

/** Where line `fromEnd` (0 = last) of a text element sits on screen. */
const lineY = async (loc: Locator, fromEnd: number) => {
  const b = (await loc.boundingBox())!;
  const m = await loc.evaluate((el) => { const cs = getComputedStyle(el); return { lh: parseFloat(cs.lineHeight) || 20, pb: parseFloat(cs.paddingBottom) || 0 }; });
  return { y: b.y + b.height - m.pb - m.lh / 2 - fromEnd * m.lh, b };
};

type Release = 'inText' | 'leftOfText' | 'outsideCard';

/** Real drag from the end of the last line up to the start of the first short line; release per `release`. */
type Press = 'inText' | 'leftPad' | 'belowText';

const selectShortLines = async (page: Page, title: string, target: Locator, release: Release, press: Press = 'inText') => {
  // A press below the last line needs room under the text, so those variants centre the text instead.
  await target.evaluate((el, roomBelow) => {
    el.scrollIntoView({ block: 'end' });
    if (!roomBelow) return;
    // Leave about 120 px under the text so a press just below the last line lands inside the card.
    let s = el.parentElement;
    while (s && !(s.scrollHeight > s.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    (s ?? document.scrollingElement)?.scrollBy(0, 120);
  }, press === 'belowText');
  await page.waitForTimeout(250);
  const last = await lineY(target, 0);
  const first = await lineY(target, SHORT.length - 1);
  const cb = (await card(page, title).boundingBox())!;
  let from = { x: last.b.x + 40, y: last.y };
  // The press point the owner uses: the card's own padding left of the text, or just below the last line.
  if (press === 'leftPad') from = { x: cb.x + 4, y: first.y };
  if (press === 'belowText') from = { x: last.b.x + 40, y: last.b.y + last.b.height + 6 };
  if (press !== 'inText') {
    const inCard = await page.evaluate(({ x, y, t }) => {
      const el = document.elementFromPoint(x, y);
      const c = [...document.querySelectorAll('[data-task-card]')].find((e) => e.textContent?.includes(t));
      return { ok: !!el && !!c && c.contains(el) && el.tagName !== 'P' && el.tagName !== 'TEXTAREA', hit: `${el?.tagName}.${(el as HTMLElement | null)?.className ?? ''}`.slice(0, 80) };
    }, { x: from.x, y: from.y, t: title });
    expect(inCard.ok, `the ${press} press point is inside the open card and outside the text (hit ${inCard.hit})`).toBe(true);
  }
  let to = { x: last.b.x + 6, y: first.y - 4 };
  // A press in the left padding on the first short line drags DOWN to the end of the last line.
  if (press === 'leftPad') to = { x: last.b.x + 40, y: last.y };
  if (release === 'leftOfText') to = { x: cb.x + 2, y: to.y };
  if (release === 'outsideCard') to = { x: cb.x - 10, y: to.y };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 8 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
};

/** Nothing on the page may carry a focus ring except an edit box. */
const focusState = (page: Page) => page.evaluate(() => {
  const ae = document.activeElement as HTMLElement | null;
  return { tag: ae?.tagName.toLowerCase() ?? 'none', focusVisibleNonEditor: !!ae && !/^(textarea|input)$/i.test(ae.tagName) && ae.matches(':focus-visible') };
});

/** The deleted short lines are gone in the edit box and in storage; the long lines are intact. */
const expectShortLinesGone = async (page: Page, request: APIRequestContext, s: Session, title: string, id: string, typed = '') => {
  await expect(editor(page, title), 'the key press lands in the description edit box').toHaveCount(1);
  const value = await editor(page, title).inputValue();
  expect(value.startsWith(KEEP), 'the long lines above the selection are untouched').toBe(true);
  expect(value.length, 'the selected short lines are deleted in the edit box').toBeLessThanOrEqual(KEEP.length + 8);
  if (typed) expect(value.endsWith(typed), 'the typed letter replaced the selection').toBe(true);
  expect(await focusState(page), 'focus is in the edit box, no outline on the list panel').toEqual({ tag: 'textarea', focusVisibleNonEditor: false });
  // Leave the editor the normal way (a click on empty page), then prove it was saved and survives a reload.
  const cb = (await card(page, title).boundingBox())!;
  await page.mouse.click(cb.x + cb.width / 2, 6);
  await expect.poll(async () => {
    const d = await readDescription(request, s, id);
    return d.startsWith(KEEP) && d.length <= KEEP.length + 8;
  }, { timeout: 10000, message: 'the stored description no longer holds the deleted lines' }).toBe(true);
  await page.reload();
  await expect(card(page, title)).toBeVisible({ timeout: 30000 });
  const shown = await card(page, title).locator('p.whitespace-pre-wrap:visible').first().textContent();
  expect(shown?.includes('ghjk'), 'after a reload the deleted lines stay deleted').toBe(false);
};

test.describe('desktop: selected description lines can always be deleted', () => {
  let s: Session;
  let projectId = '';
  let taskId = '';
  const others: string[] = [];
  const stamp = Date.now().toString().slice(-6);
  const TITLE = `zz Priorities ${stamp}`;

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz SelDel ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    taskId = await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: TITLE, description: DESCRIPTION, status: 'todo', priority: 'urgent' });
    // A task in the next priority group, so the long task is the last of its group (as in the recording).
    others.push(await restInsert(request, s, 'focusos_tasks', { user_id: s.userId, project_id: projectId, title: `zz Next group ${stamp}`, description: '1. sfa subdomain note', status: 'todo', priority: 'high' }));
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    for (const id of [taskId, ...others]) { if (!id) continue; const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    expect(leaks, 'every row this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  test.beforeEach(async ({ page, request }) => {
    await resetDescription(request, s, taskId, DESCRIPTION);
    await page.setViewportSize({ width: 1706, height: 1100 });
    await signIn(page);
    await page.goto(`${BASE}/app?view=${projectId}`);
    await expect(card(page, TITLE)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(900);
    await setDensity(page, 'Compact');
  });

  for (const release of ['inText', 'leftOfText', 'outsideCard'] as const) {
    test(`read view: drag released ${release}, Backspace deletes the lines`, async ({ page, request }) => {
      await openTask(page, TITLE);
      await selectShortLines(page, TITLE, readText(page, TITLE), release);
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(200);
      await expectShortLinesGone(page, request, s, TITLE, taskId);
    });
  }

  for (const press of ['leftPad', 'belowText'] as const) {
    test(`read view: drag pressed ${press} (outside the text), Backspace deletes the lines`, async ({ page, request }) => {
      await openTask(page, TITLE);
      await selectShortLines(page, TITLE, readText(page, TITLE), 'inText', press);
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(200);
      await expectShortLinesGone(page, request, s, TITLE, taskId);
    });
  }

  test('read view: drag released left of the text, the forward Delete key deletes the lines', async ({ page, request }) => {
    await openTask(page, TITLE);
    await selectShortLines(page, TITLE, readText(page, TITLE), 'leftOfText');
    await page.keyboard.press('Delete');
    await page.waitForTimeout(200);
    await expectShortLinesGone(page, request, s, TITLE, taskId);
  });

  test('read view: typing a letter over the selected lines replaces them', async ({ page, request }) => {
    await openTask(page, TITLE);
    await selectShortLines(page, TITLE, readText(page, TITLE), 'leftOfText');
    await page.keyboard.type('Q');
    await page.waitForTimeout(200);
    await expectShortLinesGone(page, request, s, TITLE, taskId, 'Q');
  });

  test('read view: drag straight after opening, while the fold still runs', async ({ page, request }) => {
    // 60 ms after the opening click the card is still folding open, so only its first lines hold
    // still (the fold grows downward and the row keeps its place): drag over lines 2 to 4 at once.
    await openTask(page, TITLE, { settle: false });
    const p = readText(page, TITLE);
    const b = (await p.boundingBox())!;
    const m = await p.evaluate((el) => { const cs = getComputedStyle(el); return { lh: parseFloat(cs.lineHeight) || 20, pt: parseFloat(cs.paddingTop) || 0 }; });
    const y = (line: number) => b.y + m.pt + m.lh * (line - 0.5);
    await page.mouse.move(b.x + 6, y(2));
    await page.mouse.down();
    await page.mouse.move(b.x + 200, y(3), { steps: 6 });
    await page.mouse.move(b.x + 2 - 8, y(4), { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    await expect(editor(page, TITLE), 'the selection lands in the edit box').toHaveCount(1);
    const [start, end] = await editor(page, TITLE).evaluate((t: HTMLTextAreaElement) => [t.selectionStart, t.selectionEnd]);
    expect(end - start, 'the dragged lines are still selected in the edit box').toBeGreaterThan(40);
    const expected = DESCRIPTION.slice(0, start) + DESCRIPTION.slice(end);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(200);
    expect(await editor(page, TITLE).inputValue(), 'exactly the selected characters are deleted').toBe(expected);
    expect(await focusState(page)).toEqual({ tag: 'textarea', focusVisibleNonEditor: false });
    const cb = (await card(page, TITLE).boundingBox())!;
    await page.mouse.click(cb.x + cb.width / 2, 6);
    await expect.poll(() => readDescription(request, s, taskId), { timeout: 10000, message: 'the deletion is saved' }).toBe(expected);
  });

  test('edit box (second click first): drag released left of the text, Backspace deletes the lines', async ({ page, request }) => {
    await openTask(page, TITLE);
    const b = (await readText(page, TITLE).boundingBox())!;
    await page.mouse.click(b.x + 120, b.y + 8);
    await expect(editor(page, TITLE), 'a second click on the text starts editing').toHaveCount(1);
    await selectShortLines(page, TITLE, editor(page, TITLE), 'leftOfText');
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(200);
    await expectShortLinesGone(page, request, s, TITLE, taskId);
  });

  // Skeptic round 3: with the edit box open, a press in the card padding or on the meta row under the text
  // (outside the textarea) blurs it and the read view comes back mid-drag; the selection must still be deletable.
  for (const press of ['leftPad', 'belowText'] as const) {
    test(`edit box (second click first): drag pressed ${press} (outside the edit box), Backspace deletes exactly those lines`, async ({ page, request }) => {
      await openTask(page, TITLE);
      const b = (await readText(page, TITLE).boundingBox())!;
      await page.mouse.click(b.x + 120, b.y + 8);
      await expect(editor(page, TITLE), 'a second click on the text starts editing').toHaveCount(1);
      await selectShortLines(page, TITLE, editor(page, TITLE), 'inText', press);
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(200);
      await expectShortLinesGone(page, request, s, TITLE, taskId);
      expect(await readDescription(request, s, taskId), 'exactly the highlighted short lines are gone, nothing more').toBe(KEEP);
    });
  }

  test('Full density: drag in the read text released left of it, Backspace deletes the lines', async ({ page, request }) => {
    await setDensity(page, 'Full');
    try {
      const p = readText(page, TITLE);
      // Full shows every task open; one click on the text shows the whole description.
      await p.scrollIntoViewIfNeeded();
      const b = (await p.boundingBox())!;
      await page.mouse.click(b.x + 120, b.y + 8);
      await page.waitForTimeout(400);
      if (await editor(page, TITLE).count()) test.skip(true, 'Full density went straight to the edit box');
      await selectShortLines(page, TITLE, readText(page, TITLE), 'leftOfText');
      await page.keyboard.press('Backspace');
      await page.waitForTimeout(200);
      await expectShortLinesGone(page, request, s, TITLE, taskId);
    } finally {
      await setDensity(page, 'Compact');
    }
  });

  test('read view: a description stored with CRLF line ends deletes exactly the highlighted lines', async ({ page, request }) => {
    // MCP, API or pasted text can store "\r\n"; the edit box's value normalises it to "\n".
    const LINES = ['line one AAAA', 'line two BBBB', 'line three CCCC', 'line four DDDD', 'line five EEEE', 'line six FFFF', 'line seven GGGG', 'line eight HHHH'];
    await resetDescription(request, s, taskId, LINES.join('\r\n'));
    expect((await readDescription(request, s, taskId)).includes('\r\n'), 'the stored description keeps CRLF').toBe(true);
    await page.reload();
    await expect(card(page, TITLE)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(900);
    await setDensity(page, 'Compact');
    await openTask(page, TITLE);
    const p = readText(page, TITLE);
    await p.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(250);
    const b = (await p.boundingBox())!;
    const m = await p.evaluate((el) => { const cs = getComputedStyle(el); return { lh: parseFloat(cs.lineHeight) || 20, pt: parseFloat(cs.paddingTop) || 0, pl: parseFloat(cs.paddingLeft) || 0 }; });
    const y = (line: number) => b.y + m.pt + m.lh * (line - 0.5);
    // From the start of line 3 down to the start of line 6: lines 3, 4 and 5 with their line ends.
    await page.mouse.move(b.x + m.pl + 1, y(3));
    await page.mouse.down();
    await page.mouse.move(b.x + m.pl + 120, y(4), { steps: 6 });
    await page.mouse.move(b.x + m.pl + 1, y(6), { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
    await expect(editor(page, TITLE), 'the selection lands in the edit box').toHaveCount(1);
    const picked = await editor(page, TITLE).evaluate((t: HTMLTextAreaElement) => t.value.slice(t.selectionStart, t.selectionEnd));
    expect(picked, 'the edit box selects exactly the highlighted lines').toBe('line three CCCC\nline four DDDD\nline five EEEE\n');
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(200);
    const expected = [...LINES.slice(0, 2), ...LINES.slice(5)].join('\n');
    expect(await editor(page, TITLE).inputValue(), 'only the highlighted lines are deleted').toBe(expected);
    const cb = (await card(page, TITLE).boundingBox())!;
    await page.mouse.click(cb.x + cb.width / 2, 6);
    await expect.poll(() => readDescription(request, s, taskId), { timeout: 10000, message: 'the deletion is saved, nothing else changed' }).toBe(expected);
  });

  test('read view still works for reading: a plain second click edits with a caret, a click on a link opens it', async ({ page }) => {
    await openTask(page, TITLE);
    // A link click opens a new tab and does not enter the edit box.
    const link = readText(page, TITLE).locator('a').first();
    await link.scrollIntoViewIfNeeded();
    const lb = (await link.boundingBox())!;
    const popup = page.waitForEvent('popup', { timeout: 5000 });
    await page.mouse.click(lb.x + 10, lb.y + lb.height / 2);
    const tab = await popup;
    await tab.close();
    await expect(editor(page, TITLE), 'a link click does not open the edit box').toHaveCount(0);
    // A plain second click still edits, with a collapsed caret (nothing selected).
    const b = (await readText(page, TITLE).boundingBox())!;
    await page.mouse.click(b.x + 120, b.y + 8);
    await expect(editor(page, TITLE)).toHaveCount(1);
    const sel = await editor(page, TITLE).evaluate((t: HTMLTextAreaElement) => [t.selectionStart, t.selectionEnd]);
    expect(sel[0], 'a plain click leaves a caret, not a selection').toBe(sel[1]);
    expect(await metaRow(page, TITLE).count(), 'the task stays open').toBe(1);
  });
});
