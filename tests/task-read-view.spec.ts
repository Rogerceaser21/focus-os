// PHONE READ VIEW (Stage 4, 2026-12-05). Igor, 2026-12-01: "when in mobile view... it opens in that
// edit view which is pretty inflexible and doesn't look good". Below 768 px one tap on a task opens a
// READ VIEW (bottom sheet: full title, chips, whole description with live links, photos, Add photo and
// Edit), never the Edit form straight away. Real demo account, real backend, real touch taps
// (mobile-touch project, 390x844). Seeds a zz project and tasks, deletes exactly those (and every object
// the page uploaded) after, and proves the demo baseline.
//
// Run: PW_PORT=8095 npx playwright test --project=mobile-touch tests/task-read-view.spec.ts
import { test, expect, type Page, type Locator } from '@playwright/test';
import {
  BASELINE_PROJECTS, BASELINE_TASKS, type Session,
  restSignIn, restInsert, restDelete, restCount, readTaskRow, trackUploads, deleteObjects, signIn,
  longDescription, onebarPick, readSheet, editSheet, scrollState, expectScrollKept,
} from './helpers/readViewEnv';

const stamp = Date.now().toString().slice(-6);
const T = {
  R: `zz Read R ${stamp}`,
  E: `zz Read E ${stamp}`,
  P: `zz Read P ${stamp}`,
  C: `zz Read C ${stamp}`,
  K: `zz Read K ${stamp}`,
  U: `zz Read U ${stamp}`,
};
const FILLERS = Array.from({ length: 10 }, (_, i) => `zz Read filler ${i + 1} ${stamp}`);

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
  await page.touchscreen.tap(b.x + Math.min(40, b.width / 2), b.y + b.height / 2);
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
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await expect(readSheet(page)).toHaveCount(0, { timeout: 5000 });
};

const closeByDim = async (page: Page) => {
  // the strip of list left visible above the sheet
  await page.touchscreen.tap(195, 24);
  await expect(readSheet(page)).toHaveCount(0, { timeout: 5000 });
};

const touchDrag = async (page: Page, from: { x: number; y: number }, dy: number) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x, y: from.y + (dy * i) / steps }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await cdp.detach();
  }
};

const setView = async (page: Page, view: 'list' | 'grid', density?: 'full' | 'compact' | 'minimal') => {
  await onebarPick(page, `onebar-view-${view}`);
  if (density) await onebarPick(page, `onebar-density-${density}`);
  await page.waitForTimeout(400);
};

test.describe('phone 390x844: one tap opens the read view', () => {
  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    seedPhoto = `${s.userId}/zz-read-seed-${stamp}.png`;
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz Read ${stamp}`, color: '#8b5cf6', user_id: s.userId });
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
    await mk('U', T.U, 'high', 'Upload-then-edit body');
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
    const vh = 844;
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
    await page.touchscreen.tap(kb.x, kb.y);
    const popup = await popupP;
    expect(popup.url()).toContain('example.com/zz-read');
    await popup.close();
    await expect(sheet, 'a link tap leaves the read view open').toBeVisible();
    await expect(editSheet(page), 'a link tap does not open the Edit form').toHaveCount(0);
    await closeByX(page);
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, `[data-task-card][data-task-id="${ids.R}"]`), 'after X');
  });

  test('(c) Compact: closes by a tap on the dim and by dragging the handle down; list kept its place', async ({ page }) => {
    await titleIn(page, T.R).scrollIntoViewIfNeeded();
    const sel = `[data-task-card][data-task-id="${ids.R}"]`;
    const before = await scrollState(page, sel);
    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
    await closeByDim(page);
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, sel), 'after dim tap');

    await tapTitle(page, T.R);
    await expectReadViewOpen(page, T.R);
    const h = (await readSheet(page).locator('[data-read-handle]').boundingBox())!;
    // a short drag springs back
    await touchDrag(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, 40);
    await page.waitForTimeout(600);
    await expect(readSheet(page), 'a 40 px drag does not close it').toBeVisible();
    await touchDrag(page, { x: h.x + h.width / 2, y: h.y + h.height / 2 }, 200);
    await expect(readSheet(page), 'a 200 px drag closes it').toHaveCount(0, { timeout: 5000 });
    await page.waitForTimeout(300);
    expectScrollKept(before, await scrollState(page, sel), 'after drag');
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
    await page.touchscreen.tap(d.x + 30, d.y + 6);
    await expectReadViewOpen(page, T.E);
    await closeByDim(page);
  });

  test('(e) Edit hands over to the Edit form and a title saved there is stored', async ({ page, request }) => {
    await tapTitle(page, T.E);
    await expectReadViewOpen(page, T.E);
    const edit = readSheet(page).getByRole('button', { name: 'Edit', exact: true });
    const b = (await edit.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(editSheet(page), 'Edit opens the existing Edit form').toBeVisible({ timeout: 5000 });
    await expect(readSheet(page), 'the read view has closed').toHaveCount(0, { timeout: 5000 });
    const newTitle = `${T.E} renamed`;
    await editSheet(page).locator('#title').fill(newTitle);
    await editSheet(page).getByRole('button', { name: 'Save Changes' }).tap();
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

  test('(k) while a read-view photo uploads, Edit is disabled; the photo is stored and a later Edit + Save keeps it', async ({ page, request }) => {
    // Hold the storage upload open until released (skeptic 2026-12-05: Edit tapped 60 to 300 ms after
    // the pick opened the Edit form mid-upload and the attach queue's pane-open gate deleted the photo).
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let uploadSeen = false;
    await page.route('**/storage/v1/object/focusos-task-images/**', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      uploadSeen = true;
      await held;
      await route.continue();
    });
    await tapTitle(page, T.U);
    await expectReadViewOpen(page, T.U);
    const sheet = readSheet(page);
    await expect(sheet.getByText('Photos (0)')).toBeVisible();
    await sheet.locator('input[type="file"][data-read-photo-input]').setInputFiles('tests/fixtures/photo-bright.png');
    await expect(sheet.getByRole('button', { name: 'Uploading...' }), 'Add photo reads Uploading...').toBeVisible({ timeout: 5000 });
    const edit = sheet.getByRole('button', { name: 'Edit', exact: true });
    await expect(edit, 'Edit is disabled while the photo uploads').toBeDisabled();
    await expect.poll(() => uploadSeen, { timeout: 15000, message: 'the upload request is being held' }).toBe(true);
    const eb = (await edit.boundingBox())!;
    await page.touchscreen.tap(eb.x + eb.width / 2, eb.y + eb.height / 2);
    await page.waitForTimeout(700);
    await expect(sheet, 'a tap on the disabled Edit leaves the read view open').toBeVisible();
    await expect(editSheet(page), 'a tap on the disabled Edit opens no Edit form').toHaveCount(0);
    // release the upload: the photo is stored, shown, and Edit comes back
    await page.waitForTimeout(1300);
    release();
    await expect.poll(async () => (await readTaskRow(request, s, ids.U)).images.length, { timeout: 30000 }).toBe(1);
    await expect(sheet.getByText('Photos (1)'), 'the read view shows the stored photo').toBeVisible({ timeout: 10000 });
    await expect(sheet.locator('[data-read-photo]')).toHaveCount(1);
    await expect(sheet.getByRole('button', { name: 'Add photo' })).toBeVisible({ timeout: 10000 });
    await expect(edit, 'Edit is enabled again after the upload').toBeEnabled();
    const stored = (await readTaskRow(request, s, ids.U)).images;
    // then Edit, change the title, Save: title stored and the photo still stored
    const eb2 = (await edit.boundingBox())!;
    await page.touchscreen.tap(eb2.x + eb2.width / 2, eb2.y + eb2.height / 2);
    await expect(editSheet(page), 'Edit opens the Edit form').toBeVisible({ timeout: 5000 });
    await expect(sheet).toHaveCount(0, { timeout: 5000 });
    const newTitle = `${T.U} renamed`;
    await editSheet(page).locator('#title').fill(newTitle);
    await editSheet(page).getByRole('button', { name: 'Save Changes' }).tap();
    await expect(editSheet(page)).toHaveCount(0, { timeout: 5000 });
    await expect.poll(async () => (await readTaskRow(request, s, ids.U)).title, { timeout: 15000 }).toBe(newTitle);
    expect((await readTaskRow(request, s, ids.U)).images, 'the photo is still stored after Edit + Save').toEqual(stored);
  });

  test('(g) card controls on a phone still work and never open the read view', async ({ page, request }) => {
    const c = card(page, T.C);
    await c.scrollIntoViewIfNeeded();
    // timer play
    const play = c.locator('button:has(svg.lucide-play):visible').first();
    if (await play.count()) {
      const pb = (await play.boundingBox())!;
      await page.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height / 2);
      await page.waitForTimeout(700);
      await expect(readSheet(page), 'timer play does not open the read view').toHaveCount(0);
      await expect(c.locator('button:has(svg.lucide-pause):visible').first(), 'the timer runs').toBeVisible({ timeout: 5000 });
      const pause = (await c.locator('button:has(svg.lucide-pause):visible').first().boundingBox())!;
      await page.touchscreen.tap(pause.x + pause.width / 2, pause.y + pause.height / 2);
      await page.waitForTimeout(700);
      await expect(readSheet(page), 'timer pause does not open the read view').toHaveCount(0);
    } else {
      throw new Error('no play button on the compact phone row');
    }
    // complete checkbox
    const box = c.locator('button[role="checkbox"]:visible').first();
    const bb = (await box.boundingBox())!;
    await page.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.waitForTimeout(700);
    await expect(readSheet(page), 'the checkbox does not open the read view').toHaveCount(0);
    await expect.poll(async () => (await readTaskRow(request, s, ids.C)).status, { timeout: 15000 }).toBe('completed');
  });
  test('(h) Full density: the photo chip and the share button keep their own job and never open the read view', async ({ page }) => {
    await setView(page, 'list', 'full');
    const c = card(page, T.E); // (g) completed T.C, so it has left the list
    await c.scrollIntoViewIfNeeded();
    const third = c.locator('[data-third-row]:visible').first();
    const photo = third.locator('button:has(svg.lucide-image)').first();
    const pb = (await photo.boundingBox())!;
    await page.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height / 2);
    await expect(editSheet(page), 'the photo chip still opens the Edit form').toBeVisible({ timeout: 5000 });
    await expect(readSheet(page), 'the photo chip does not open the read view').toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(editSheet(page)).toHaveCount(0, { timeout: 5000 });
    const share = third.locator('button[title="Share Task"]').first();
    const sb = (await share.boundingBox())!;
    await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(700);
    await expect(readSheet(page), 'the share button does not open the read view').toHaveCount(0);
    await expect(page.getByRole('dialog').first(), 'the share button opens its own dialog').toBeVisible({ timeout: 5000 });
    await page.keyboard.press('Escape');
  });

  test('(j) press on one element and release on another (7 px) never opens the read view', async ({ page }) => {
    const c = card(page, T.R);
    await titleIn(page, T.R).scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const slide = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
        await page.waitForTimeout(30);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x, y: to.y }] });
        await page.waitForTimeout(30);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally { await cdp.detach(); }
    };
    const tagAt = (p: { x: number; y: number }) => page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      return el ? `${el.tagName}.${el.className}` : '';
    }, p);
    // 1. press on the checkbox's right edge, release 7 px right on the title
    const bb = (await c.locator('button[role="checkbox"]:visible').first().boundingBox())!;
    const f1 = { x: bb.x + bb.width - 1, y: bb.y + bb.height / 2 };
    const t1 = { x: f1.x + 7, y: f1.y };
    expect(await tagAt(f1), 'press point 1 is on the checkbox').not.toBe(await tagAt(t1));
    for (let i = 0; i < 3; i++) {
      await slide(f1, t1);
      await page.waitForTimeout(600);
      await expect(readSheet(page), `checkbox -> title slide ${i + 1}: no read view`).toHaveCount(0);
    }
    // 2. press on the title's bottom edge, release 7 px lower on the card padding
    const tb = (await c.locator('h3').first().boundingBox())!;
    const f2 = { x: tb.x + Math.min(30, tb.width / 2), y: tb.y + tb.height - 1 };
    const t2 = { x: f2.x, y: f2.y + 7 };
    expect(await tagAt(f2), 'press point 2 is on the title').toMatch(/^H3/);
    expect(await tagAt(t2), 'release point 2 is not the title').not.toBe(await tagAt(f2));
    for (let i = 0; i < 3; i++) {
      await slide(f2, t2);
      await page.waitForTimeout(600);
      await expect(readSheet(page), `title -> padding slide ${i + 1}: no read view`).toHaveCount(0);
    }
    expect((await readTaskRow(page.request, s, ids.R)).status, 'the slide off the checkbox did not complete the task').toBe('todo');
    // control: a plain tap on the same title point still opens it
    await page.touchscreen.tap(f2.x, f2.y - 3);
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
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.getByText('Maximum images reached').first(), 'the app cap message shows').toBeVisible({ timeout: 5000 });
    await expect(page.getByText('You can only add up to 8 images per task').first()).toBeVisible();
    expect(await chooser, 'no file picker opens at the cap').toBe(false);
    await expect(readSheet(page), 'the read view stays open').toBeVisible();
    expect((await readTaskRow(request, s, ids.K)).images.length, 'nothing stored').toBe(8);
  });
});
