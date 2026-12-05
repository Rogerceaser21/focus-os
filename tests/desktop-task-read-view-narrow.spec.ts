// NARROW-WINDOW READ VIEW, MOUSE (Stage 4, 2026-12-05). Igor also uses a narrowed Mac window: below
// 768 px the same read view opens on one CLICK. desktop-mouse project (no touch), viewport set here to
// 700x900, real page.mouse clicks at coordinates. Sister spec of tests/task-read-view.spec.ts.
//
// PHONE READ VIEW (Stage 4, 2026-12-05). Igor, 2026-12-01: "when in mobile view... it opens in that
// edit view which is pretty inflexible and doesn't look good". Below 768 px one tap on a task opens a
// READ VIEW (bottom sheet: full title, chips, whole description with live links, photos, Add photo and
// Edit), never the Edit form straight away. Real demo account, real backend, real touch taps
// (mobile-touch project, 390x844). Seeds a zz project and tasks, deletes exactly those (and every object
// the page uploaded) after, and proves the demo baseline.
//
// Run: PW_PORT=8095 npx playwright test --project=desktop-mouse tests/desktop-task-read-view-narrow.spec.ts
import { test, expect, type Page, type Locator } from '@playwright/test';
import {
  BASELINE_PROJECTS, BASELINE_TASKS, type Session,
  restSignIn, restInsert, restDelete, restCount, readTaskRow, trackUploads, deleteObjects, signIn,
  longDescription, onebarPick, readSheet, editSheet, scrollState, expectScrollKept,
} from './helpers/readViewEnv';

const stamp = Date.now().toString().slice(-6);
const T = {
  R: `zz ReadN R ${stamp}`,
  E: `zz ReadN E ${stamp}`,
  P: `zz ReadN P ${stamp}`,
  C: `zz ReadN C ${stamp}`,
  K: `zz ReadN K ${stamp}`,
};
const FILLERS = Array.from({ length: 24 }, (_, i) => `zz ReadN filler ${i + 1} ${stamp}`);

let s: Session;
let projectId = '';
const taskIds: string[] = [];
const ids: Record<string, string> = {};
const uploaded: string[] = [];
let seedPhoto = '';

const card = (page: Page, title: string): Locator => page.locator('[data-task-card]').filter({ hasText: title }).first();
const titleIn = (page: Page, title: string): Locator => page.getByText(title, { exact: true }).locator('visible=true').first();

const tapTitle = async (page: Page, title: string) => {
  const t = titleIn(page, title);
  await t.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const b = (await t.boundingBox())!;
  await page.mouse.click(b.x + Math.min(40, b.width / 2), b.y + b.height / 2);
};

/** Read view up, Edit form not, and still up 700 ms later (the opening tap's click never closes it). */
const expectReadViewOpen = async (page: Page, title: string) => {
  await expect(readSheet(page), 'one tap opens the read view').toBeVisible({ timeout: 5000 });
  await expect(editSheet(page), 'one tap does NOT open the Edit form').toHaveCount(0);
  await expect(readSheet(page).getByRole('heading', { name: title }), 'the read view shows the full title').toBeVisible();
  await page.waitForTimeout(700);
  await expect(readSheet(page), 'no ghost click: the read view is still open').toBeVisible();
};

const closeByX = async (page: Page) => {
  const x = readSheet(page).getByRole('button', { name: 'Close' });
  const b = (await x.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(readSheet(page)).toHaveCount(0, { timeout: 5000 });
};

const closeByDim = async (page: Page) => {
  // the strip of list left visible above the sheet
  await page.mouse.click(350, 24);
  await expect(readSheet(page)).toHaveCount(0, { timeout: 5000 });
};

const setView = async (page: Page, view: 'list' | 'grid', density?: 'full' | 'compact' | 'minimal') => {
  await onebarPick(page, `onebar-view-${view}`);
  if (density) await onebarPick(page, `onebar-density-${density}`);
  await page.waitForTimeout(400);
};

test.describe('narrow window 700x900, mouse: one click opens the read view', () => {
  test.use({ viewport: { width: 700, height: 900 } });

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    seedPhoto = `${s.userId}/zz-read-seed-${stamp}.png`;
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz ReadN ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    const mk = async (key: string, title: string, priority: string, description: string, images: string[] = []) => {
      const id = await restInsert(request, s, 'focusos_tasks', {
        user_id: s.userId, project_id: projectId, title, description, status: 'todo', priority, images,
      });
      taskIds.push(id);
      ids[key] = id;
    };
    for (let i = 0; i < FILLERS.length; i++) await mk(`F${i}`, FILLERS[i], 'urgent', `Filler body ${i + 1}`);
    await mk('R', T.R, 'high', longDescription(stamp), [seedPhoto]);
    await mk('E', T.E, 'high', 'Edit hand-over body');
    await mk('P', T.P, 'high', 'Photo body', [seedPhoto]);
    await mk('C', T.C, 'high', 'Controls body');
    await mk('K', T.K, 'high', 'Cap body', Array.from({ length: 8 }, (_, i) => `${s.userId}/zz-read-cap-${stamp}-${i}.png`));
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    for (const id of taskIds) { const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    leaks.push(...(await deleteObjects(request, s, uploaded)));
    console.log(`[cleanup] task rows deleted: ${taskIds.length}, project: 1, uploaded objects deleted: ${new Set(uploaded).size}`);
    expect(leaks, 'every row and object this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  test.beforeEach(async ({ page }) => {
    trackUploads(page, uploaded);
    await signIn(page);
    await page.goto(`/app?view=${projectId}`);
    await expect(page.locator('[data-testid="onebar-title"]')).toBeVisible({ timeout: 30000 });
    await setView(page, 'list', 'compact');
    await expect(card(page, T.R)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(600);
  });

  test('(a) Compact: one tap on a task opens the read view, not the Edit form', async ({ page }) => {
    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
  });

  test('(b) Compact: long note scrolls inside the sheet, Edit stays on screen, link opens a tab, X closes, list kept its place', async ({ page, context }) => {
    await titleIn(page, T.R).scrollIntoViewIfNeeded();
    const before = await scrollState(page, `[data-task-card][data-task-id="${ids.R}"]`);
    expect(Object.values(before).some((v) => v > 0), `the list must be scrolled for this check (${JSON.stringify(before)})`).toBeTruthy();
    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
    const sheet = readSheet(page);
    await expect(sheet.getByText('Photos (1)')).toBeVisible();
    // scroll the sheet's own body until the note's last line shows; its box is read off a Range
    // around the marker text (the line shares one text node with the lines before it).
    const box = await page.evaluate((marker) => {
      const scroller = document.querySelector('[data-task-read-sheet] [data-read-scroll]') as HTMLElement;
      const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT);
      let node: Node | null; let range: Range | null = null;
      while ((node = walker.nextNode())) {
        const i = (node.textContent ?? '').indexOf(marker);
        if (i >= 0) { range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + marker.length); break; }
      }
      if (!range) return null;
      const sr0 = scroller.getBoundingClientRect();
      const before = range.getBoundingClientRect();
      const startedHidden = before.bottom > sr0.bottom;
      scroller.scrollTop += before.top - sr0.top - 40;
      const r = range.getBoundingClientRect();
      const sr = scroller.getBoundingClientRect();
      return { startedHidden, top: r.top, bottom: r.bottom, sTop: sr.top, sBottom: sr.bottom, scrolled: scroller.scrollTop };
    }, `LAST LINE zz-${stamp}`);
    expect(box, 'the last line is in the read view').not.toBeNull();
    expect(box!.startedHidden, 'the last line starts below the fold (the note really is long)').toBeTruthy();
    expect(box!.scrolled, 'the sheet body scrolled').toBeGreaterThan(0);
    expect(box!.top >= box!.sTop && box!.bottom <= box!.sBottom, `last line inside the sheet body (${JSON.stringify(box)})`).toBeTruthy();
    const vh = 900;
    expect(box!.top >= 0 && box!.bottom <= vh, 'last line inside the viewport').toBeTruthy();
    const edit = sheet.getByRole('button', { name: 'Edit', exact: true });
    const eb = (await edit.boundingBox())!;
    expect(eb.y >= 0 && eb.y + eb.height <= vh, `Edit button inside the viewport (${eb.y})`).toBeTruthy();
    expect(box!.bottom <= eb.y, 'last line sits above the footer').toBeTruthy();
    // the link: scroll back up, tap it, a new tab opens and the sheet stays
    await sheet.locator('[data-read-scroll]').evaluate((el) => { el.scrollTop = 0; });
    await page.waitForTimeout(200);
    const link = sheet.locator('[data-read-scroll] a[href*="example.com/zz-read"]').first();
    // an inline link can wrap: tap the middle of its FIRST line box, not its union box
    const kb = await link.evaluate((a) => { const r = a.getClientRects()[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const hit = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('a[href*="example.com/zz-read"]'), kb);
    expect(hit, 'the tap point is on the link').toBeTruthy();
    const popupP = context.waitForEvent('page', { timeout: 10000 });
    await page.mouse.click(kb.x, kb.y);
    const popup = await popupP;
    expect(popup.url()).toContain('example.com/zz-read');
    await popup.close();
    await expect(sheet, 'a link tap leaves the read view open').toBeVisible();
    await expect(editSheet(page), 'a link tap does not open the Edit form').toHaveCount(0);
    await closeByX(page);
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, `[data-task-card][data-task-id="${ids.R}"]`), 'after X');
  });

  test('(c) Compact: closes by a click on the dim and by Escape; list kept its place', async ({ page }) => {
    await titleIn(page, T.R).scrollIntoViewIfNeeded();
    const sel = `[data-task-card][data-task-id="${ids.R}"]`;
    const before = await scrollState(page, sel);
    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
    await closeByDim(page);
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, sel), 'after dim click');

    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
    await page.keyboard.press('Escape');
    await expect(readSheet(page), 'Escape closes it').toHaveCount(0, { timeout: 5000 });
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, sel), 'after Escape');
  });

  test('(d) Full, Minimal and Grid: one tap opens the read view', async ({ page }) => {
    for (const [view, density] of [['list', 'full'], ['list', 'minimal'], ['grid', undefined]] as const) {
      await setView(page, view, density);
      const sel = view === 'grid' ? `[data-grid-task-id="${ids.R}"]` : `[data-task-card][data-task-id="${ids.R}"]`;
      await titleIn(page, T.R).scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      const before = await scrollState(page, sel);
      expect(Object.values(before).some((v) => v > 0), `${view} ${density ?? ''}: the list is scrolled (${JSON.stringify(before)})`).toBeTruthy();
      await tapTitle(page, T.R);
      await expectReadViewOpen(page, T.R);
      await closeByX(page);
      await page.waitForTimeout(300);
      expectScrollKept(before, await scrollState(page, sel), `${view} ${density ?? ''} after X`);
    }
    // Full: a tap on the description text opens it too
    await setView(page, 'list', 'full');
    const desc = card(page, T.E).locator('p.whitespace-pre-wrap:visible').first();
    await desc.scrollIntoViewIfNeeded();
    const d = (await desc.boundingBox())!;
    await page.mouse.click(d.x + 30, d.y + 6);
    await expectReadViewOpen(page, T.E);
    await closeByDim(page);
  });

  test('(e) Edit hands over to the Edit form and a title saved there is stored', async ({ page, request }) => {
    await tapTitle(page, T.E);
    await expectReadViewOpen(page, T.E);
    const edit = readSheet(page).getByRole('button', { name: 'Edit', exact: true });
    const b = (await edit.boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(editSheet(page), 'Edit opens the existing Edit form').toBeVisible({ timeout: 5000 });
    await expect(readSheet(page), 'the read view has closed').toHaveCount(0, { timeout: 5000 });
    const newTitle = `${T.E} renamed`;
    await editSheet(page).locator('#title').fill(newTitle);
    await editSheet(page).getByRole('button', { name: 'Save Changes' }).click();
    await expect(editSheet(page)).toHaveCount(0, { timeout: 5000 });
    await expect.poll(async () => (await readTaskRow(request, s, ids.E)).title, { timeout: 15000 }).toBe(newTitle);
  });

  test('(f) Add photo stores a second photo through the images-only save and keeps the first', async ({ page, request }) => {
    await tapTitle(page, T.P);
    await expectReadViewOpen(page, T.P);
    await expect(readSheet(page).getByText('Photos (1)')).toBeVisible();
    await readSheet(page).locator('input[type="file"][data-read-photo-input]').setInputFiles('tests/fixtures/photo-bright.png');
    await expect.poll(async () => (await readTaskRow(request, s, ids.P)).images.length, { timeout: 30000 }).toBe(2);
    const stored = (await readTaskRow(request, s, ids.P)).images;
    expect(stored, 'the first photo is still stored').toContain(seedPhoto);
    await expect(readSheet(page).getByText('Photos (2)'), 'the read view shows the new photo at once').toBeVisible({ timeout: 10000 });
    await expect(readSheet(page).locator('[data-read-photo]')).toHaveCount(2);
    await expect(readSheet(page), 'still open after the upload').toBeVisible();
  });

  test('(g) card controls on a phone still work and never open the read view', async ({ page, request }) => {
    const c = card(page, T.C);
    await c.scrollIntoViewIfNeeded();
    // timer play
    const play = c.locator('button:has(svg.lucide-play):visible').first();
    if (await play.count()) {
      const pb = (await play.boundingBox())!;
      await page.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2);
      await page.waitForTimeout(700);
      await expect(readSheet(page), 'timer play does not open the read view').toHaveCount(0);
      await expect(c.locator('button:has(svg.lucide-pause):visible').first(), 'the timer runs').toBeVisible({ timeout: 5000 });
      const pause = (await c.locator('button:has(svg.lucide-pause):visible').first().boundingBox())!;
      await page.mouse.click(pause.x + pause.width / 2, pause.y + pause.height / 2);
      await page.waitForTimeout(700);
      await expect(readSheet(page), 'timer pause does not open the read view').toHaveCount(0);
    } else {
      throw new Error('no play button on the compact phone row');
    }
    // complete checkbox
    const box = c.locator('button[role="checkbox"]:visible').first();
    const bb = (await box.boundingBox())!;
    await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.waitForTimeout(700);
    await expect(readSheet(page), 'the checkbox does not open the read view').toHaveCount(0);
    await expect.poll(async () => (await readTaskRow(request, s, ids.C)).status, { timeout: 15000 }).toBe('completed');
  });

  test('(h) Grid: a press on the title that moves 120 px and releases on the card body does NOT open the read view', async ({ page }) => {
    await setView(page, 'grid');
    const gridCard = page.locator(`[data-grid-task-id="${ids.R}"]`);
    await gridCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const t = (await gridCard.locator('h3').first().boundingBox())!;
    const body = (await gridCard.boundingBox())!;
    const from = { x: t.x + Math.min(40, t.width / 2), y: t.y + t.height / 2 };
    const to = { x: Math.min(body.x + body.width - 20, from.x + 120), y: Math.min(body.y + body.height - 10, from.y + 30) };
    expect(Math.hypot(to.x - from.x, to.y - from.y), 'the drag travels more than 6 px').toBeGreaterThan(6);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(700);
    await expect(readSheet(page), 'press on one element, release on another: no read view').toHaveCount(0);
    // control: a plain click on the same title still opens it
    await page.mouse.click(from.x, from.y);
    await expectReadViewOpen(page, T.R);
    await closeByX(page);
  });

  test('(j) List Compact: a press on the title that moves 5 px down onto the card padding does NOT open the read view', async ({ page }) => {
    const c = card(page, T.R);
    await titleIn(page, T.R).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const tb = (await c.locator('h3').first().boundingBox())!;
    const from = { x: tb.x + Math.min(30, tb.width / 2), y: tb.y + tb.height - 1 };
    const to = { x: from.x, y: from.y + 5 };
    const tagAt = (p: { x: number; y: number }) => page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return el ? `${el.tagName}.${el.className}` : '';
    }, p);
    expect(await tagAt(from), 'press point is on the title').toMatch(/^H3/);
    expect(await tagAt(to), 'release point is not the title').not.toBe(await tagAt(from));
    for (let i = 0; i < 3; i++) {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 3 });
      await page.mouse.up();
      await page.waitForTimeout(600);
      await expect(readSheet(page), `title -> padding press ${i + 1}: no read view`).toHaveCount(0);
    }
    await page.mouse.click(from.x, from.y - 3);
    await expectReadViewOpen(page, T.R);
    await closeByX(page);
  });

  test('(i) Add photo at the cap of 8 answers with the app cap message', async ({ page, request }) => {
    await tapTitle(page, T.K);
    await expectReadViewOpen(page, T.K);
    await expect(readSheet(page).getByText('Photos (8)')).toBeVisible();
    const add = readSheet(page).getByRole('button', { name: 'Add photo' });
    await expect(add, 'Add photo is not a silent disabled button at the cap').toBeEnabled();
    const chooser = page.waitForEvent('filechooser', { timeout: 1500 }).then(() => true).catch(() => false);
    const b = (await add.boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.getByText('Maximum images reached').first(), 'the app cap message shows').toBeVisible({ timeout: 5000 });
    await expect(page.getByText('You can only add up to 8 images per task').first()).toBeVisible();
    expect(await chooser, 'no file picker opens at the cap').toBe(false);
    await expect(readSheet(page), 'the read view stays open').toBeVisible();
    expect((await readTaskRow(request, s, ids.K)).images.length, 'nothing stored').toBe(8);
  });
});
