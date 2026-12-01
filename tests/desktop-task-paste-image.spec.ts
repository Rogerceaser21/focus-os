// Paste or drop a photo straight onto the open task (Stage 2, 2026-12-01).
//
// Igor: "If I want to paste a picture I have to be in edit task mode... that's
// annoying for me and I own the app." On the task list, with exactly one task
// open and no dialog or pane up, Cmd/Ctrl+V with an image on the clipboard, or an
// image file dropped on the open card, attaches the image to that task through
// the same upload and the same merge-on-save write the Edit Task pane uses.
//
// LIVE against the real backend as the Apple-review demo account, like
// tests/desktop-task-drag-select.spec.ts: rows are zz-prefixed and stamped in a zz
// project, cleanup deletes exactly the ids this run created and proves each
// delete, every storage object the PAGE uploaded (recorded from its own upload
// requests) is deleted and proved gone, and the run ends on the demo account's
// pristine baseline (3 projects, 7 tasks). Seeded photo paths are path strings
// only (no object behind them), as in desktop-task-images-persist.spec.ts.
//
// Pastes are real `paste` events whose clipboardData is a DataTransfer carrying a
// PNG File (what the app reads); the text paste in (e) is a real Cmd/Ctrl+V of
// the system clipboard. Drops are dragenter/dragover/drop with a DataTransfer
// holding the file. Tasks are opened with REAL mouse clicks at coordinates.
//
// Cases:
//   (a) task open, no dialog: image paste -> row holds 1 image, badge reads 1;
//   (b) a second paste -> 2 images, the first still there (merge, not replace);
//   (c) task with a stored photo the screen never loaded (photo read blinded,
//       realtime cut), paste -> the row holds old + new (the photo-loss guard);
//   (d) Edit pane open: paste -> exactly one upload, row untouched until Save,
//       then exactly 1 image (no double attach);
//   (e) text paste in the open task's inline editor -> text inserted, no image;
//   (e2) image paste in the inline editor with unsaved typed text -> 1 image,
//       editor still open, typed text intact and saved afterwards;
//   (f) no task open: image paste -> nothing uploaded, no row changes, no toast;
//   (g) image dropped on the open card -> drop highlight while dragged over,
//       1 image, the card still open;
//   (h) at the 8-image cap, screen blinded as in (c) -> nothing uploaded, cap
//       toast shows (the cap is judged on the stored row);
//   (i) two pastes fired back to back -> both images land (the attach queue).
//
// Run: PW_PORT=8096 npx playwright test tests/desktop-task-paste-image.spec.ts --project=desktop-mouse
import { test, expect, type Page, type APIRequestContext, type Locator, type Request } from '@playwright/test';

const BASE = process.env.WAVE_BASE_URL ?? '';

const DEMO_EMAIL = 'apple.review@focusos.tech';
const DEMO_PASSWORD = 'FocusOS-Review-2026';
const SUPABASE_URL = 'https://mshlbsgsyzzfxyxramjj.supabase.co';
const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zaGxic2dzeXp6Znh5eHJhbWpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDMyNDQ3NDEsImV4cCI6MjA1ODgyMDc0MX0.iyucDGqQuYmJbvejLpCEoSpHP--HsHMw1ZablfMQKmY';

const BASELINE_PROJECTS = 3;
const BASELINE_TASKS = 7;
const IMAGE_BUCKET = 'focusos-task-images';
// The list's deferred photo read (fetchTaskImagesShared), as in the persist spec.
const IMAGE_SELECT = 'select=id%2Cimages';

// A valid 1 px PNG (same bytes as desktop-task-images-persist.spec.ts).
const PIXEL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

const restInsert = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
  row: Record<string, unknown>,
): Promise<string> => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/${table}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
    data: row,
  });
  expect(res.ok(), `insert into ${table} must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  expect(rows.length, `insert into ${table} must return the new row`).toBe(1);
  return rows[0].id as string;
};

const restDelete = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
  id: string,
): Promise<string | null> => {
  const res = await request.delete(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
  });
  if (!res.ok()) return `${table} ${id}: HTTP ${res.status()}`;
  const rows = await res.json();
  return rows.length === 1 ? null : `${table} ${id}: delete removed ${rows.length} rows`;
};

const restCount = async (
  request: APIRequestContext,
  s: Session,
  table: 'focusos_projects' | 'focusos_tasks',
): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, {
    headers: restHeaders(s, { Prefer: 'count=exact' }),
  });
  expect(res.ok(), `counting ${table} must succeed (${res.status()})`).toBeTruthy();
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

const readRow = async (request: APIRequestContext, s: Session, taskId: string): Promise<{ images: string[]; description: string }> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=images,description&id=eq.${taskId}`, {
    headers: restHeaders(s),
  });
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  return { images: (rows[0]?.images as string[] | null) ?? [], description: (rows[0]?.description as string | null) ?? '' };
};
const readImages = async (request: APIRequestContext, s: Session, taskId: string) => (await readRow(request, s, taskId)).images;

/** Object names directly under the demo user's folder in the image bucket. */
const listStorage = async (request: APIRequestContext, s: Session): Promise<string[]> => {
  const res = await request.post(`${SUPABASE_URL}/storage/v1/object/list/${IMAGE_BUCKET}`, {
    headers: restHeaders(s),
    data: { prefix: `${s.userId}/`, limit: 1000 },
  });
  if (!res.ok()) return [];
  const rows = (await res.json()) as Array<{ name?: string }>;
  return rows.map((r) => r.name ?? '').filter((n) => n !== '');
};

// ---- the app ------------------------------------------------------------------

const signIn = async (page: Page) => {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
};

const card = (page: Page, title: string): Locator =>
  page.locator('[data-task-card]').filter({ hasText: title }).first();
// The meta row renders only while the task is open; its date chip reads "no date"
// on these seeded tasks (same marker as desktop-task-drag-select.spec.ts).
const metaRow = (page: Page, title: string): Locator => card(page, title).locator(':text-is("no date"):visible');
const readText = (page: Page, title: string): Locator => card(page, title).locator('p.whitespace-pre-wrap:visible').first();
const editor = (page: Page, title: string): Locator => card(page, title).locator('textarea:visible');
const badgeOf = (page: Page, title: string): Locator => card(page, title).locator('button:has(svg.lucide-image):visible span');

const openTask = async (page: Page, title: string) => {
  await expect(metaRow(page, title), 'a closed task shows no meta row (Compact density)').toHaveCount(0);
  // 17 seeded tasks overflow the list: bring the row into view before a coordinate click.
  await readText(page, title).scrollIntoViewIfNeeded();
  const b = (await readText(page, title).boundingBox())!;
  await page.mouse.click(b.x + 240, b.y + 8);
  await expect(metaRow(page, title), 'one click on the text opens the task').toHaveCount(1);
};

const startEditing = async (page: Page, title: string) => {
  // 17 seeded tasks overflow the list: bring the row into view before a coordinate click.
  await readText(page, title).scrollIntoViewIfNeeded();
  const b = (await readText(page, title).boundingBox())!;
  await page.mouse.click(b.x + 240, b.y + 8);
  await expect(editor(page, title), 'a second click on the text starts editing').toHaveCount(1);
};

/**
 * Fire a real `paste` at the focused element carrying a PNG File. Returns the
 * dispatch result: false means a handler called preventDefault (it took it).
 */
const pasteImage = (page: Page, times = 1): Promise<boolean> =>
  page.evaluate(({ b64, times }) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    let taken = false;
    // `times` > 1 fires the pastes back to back in one task, before any upload
    // can finish: the attach queue is what keeps both photos.
    for (let n = 0; n < times; n++) {
      const file = new File([bytes], `pasted-${n}.png`, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      const target = (document.activeElement as HTMLElement | null) ?? document.body;
      taken = !target.dispatchEvent(ev) || taken;
    }
    return !taken;
  }, { b64: PIXEL_PNG_B64, times });

// Every upload the page makes to the image bucket, so cleanup deletes exactly
// these objects and each case can count its own uploads.
const uploaded: string[] = [];
let uploadsThisTest = 0;
const trackUploads = (page: Page) => {
  page.on('request', (r: Request) => {
    const marker = `/storage/v1/object/${IMAGE_BUCKET}/`;
    const url = r.url();
    if (r.method() === 'POST' && url.includes(marker)) {
      uploaded.push(decodeURIComponent(url.split(marker)[1].split('?')[0]));
      uploadsThisTest++;
    }
  });
};

test.describe('desktop: paste or drop a photo onto the open task', () => {
  let s: Session;
  let projectId = '';
  const taskIds: string[] = [];
  const ids: Record<string, string> = {};
  const stamp = Date.now().toString().slice(-6);
  const T = {
    A: `zz Paste A ${stamp}`,
    C: `zz Paste C ${stamp}`,
    D: `zz Paste D ${stamp}`,
    E: `zz Paste E ${stamp}`,
    E2: `zz Paste E2 ${stamp}`,
    G: `zz Paste G ${stamp}`,
    H: `zz Paste H ${stamp}`,
    I: `zz Paste I ${stamp}`,
    B: `zz Paste B ${stamp}`,
    J1: `zz Paste J1 ${stamp}`,
    J1Q: `zz Paste J1Q ${stamp}`,
    J2: `zz Paste J2 ${stamp}`,
    J3: `zz Paste J3 ${stamp}`,
    K: `zz Paste K ${stamp}`,
    K2: `zz Paste K2 ${stamp}`,
    L: `zz Paste L ${stamp}`,
    M: `zz Paste M ${stamp}`,
    N: `zz Paste N ${stamp}`,
    O: `zz Paste O ${stamp}`,
  };
  /** A seeded photo path (string only, no object) for task `key`. */
  const seed = (key: string) => `${s.userId}/zz-paste-${key.toLowerCase()}-${stamp}.png`;
  let seedPath = '';
  let capPaths: string[] = [];

  test.beforeAll(async ({ request }) => {
    s = await restSignIn(request);
    seedPath = `${s.userId}/zz-paste-seed-${stamp}.png`;
    capPaths = Array.from({ length: 8 }, (_, i) => `${s.userId}/zz-paste-cap-${stamp}-${i}.png`);
    projectId = await restInsert(request, s, 'focusos_projects', { name: `zz Paste ${stamp}`, color: '#8b5cf6', user_id: s.userId });
    const mk = async (key: keyof typeof T, images: string[], status = 'todo') => {
      const id = await restInsert(request, s, 'focusos_tasks', {
        user_id: s.userId, project_id: projectId, title: T[key],
        description: `Paste test body for ${key}, long enough to give the text a real width on the card`,
        status, priority: 'urgent', images,
      });
      taskIds.push(id);
      ids[key] = id;
    };
    await mk('A', []);
    await mk('C', [seedPath]);
    await mk('D', []);
    await mk('E', []);
    await mk('E2', []);
    await mk('G', []);
    await mk('H', capPaths);
    await mk('I', []);
    await mk('B', [seed('B')]);
    await mk('J1', [seed('J1')]);
    await mk('J1Q', [seed('J1Q')]);
    await mk('J2', [seed('J2')]);
    await mk('J3', [seed('J3')]);
    await mk('K', []);
    await mk('K2', [seed('K2')]);
    await mk('L', [], 'completed');
    await mk('M', []);
    await mk('N', []);
    await mk('O', []);
  });

  test.afterAll(async ({ request }) => {
    const leaks: string[] = [];
    for (const id of taskIds) { const l = await restDelete(request, s, 'focusos_tasks', id); if (l) leaks.push(l); }
    if (projectId) { const l = await restDelete(request, s, 'focusos_projects', projectId); if (l) leaks.push(l); }
    // Delete exactly the objects this run's page uploaded, then prove they are gone.
    const mine = Array.from(new Set(uploaded));
    for (let round = 0; round < 3; round++) {
      const present = new Set((await listStorage(request, s)).map((n) => `${s.userId}/${n}`));
      const left = mine.filter((p) => present.has(p));
      if (left.length === 0) break;
      for (const p of left) {
        const obj = await request.delete(`${SUPABASE_URL}/storage/v1/object/${IMAGE_BUCKET}/${p}`, {
          headers: { apikey: ANON_KEY, Authorization: `Bearer ${s.token}` },
        });
        if (!obj.ok() && obj.status() !== 404) leaks.push(`storage ${p}: HTTP ${obj.status()}`);
      }
      await new Promise((r) => setTimeout(r, 750));
    }
    const present = new Set((await listStorage(request, s)).map((n) => `${s.userId}/${n}`));
    const survived = mine.filter((p) => present.has(p));
    if (survived.length) leaks.push(`storage objects survived: ${survived.join(', ')}`);
    console.log(`[cleanup] task rows deleted: ${taskIds.length}, project: 1, uploaded objects deleted: ${mine.length}`);
    expect(leaks, 'every row and object this run created must be deleted').toEqual([]);
    expect(await restCount(request, s, 'focusos_projects'), 'demo baseline projects').toBe(BASELINE_PROJECTS);
    expect(await restCount(request, s, 'focusos_tasks'), 'demo baseline tasks').toBe(BASELINE_TASKS);
  });

  test.beforeEach(async ({ page }, testInfo) => {
    uploadsThisTest = 0;
    trackUploads(page);
    // (c) and (h) run BLIND to stored photos: the list's photo read answers empty
    // and realtime is cut (its row echo carries `images`), so the screen holds no
    // photos while the row does. Only the stored-row merge and the stored-row cap
    // check can then get these cases right.
    if (/^\((c|h)\)/.test(testInfo.title)) {
      await page.route(
        (url) => url.href.includes(IMAGE_SELECT),
        (route) => route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: '[]',
        }),
      );
      await page.routeWebSocket(/realtime\/v1\/websocket/, () => { /* never connected */ });
    }
    await signIn(page);
    await page.goto(`${BASE}/app?view=${projectId}`);
    const viewSeg = page.locator('.lg-seg:not(.lg-density)');
    await expect(viewSeg).toBeVisible({ timeout: 30000 });
    await viewSeg.getByRole('button', { name: 'List' }).click();
    const density = page.locator('.lg-density');
    await expect(density).toBeVisible({ timeout: 10000 });
    await density.getByRole('button', { name: 'Compact' }).click();
    await expect(card(page, T.A)).toBeVisible({ timeout: 30000 });
    await page.waitForTimeout(800);
  });

  test('(a) task open, no dialog: an image paste attaches it and the badge reads 1', async ({ page, request }) => {
    await openTask(page, T.A);
    expect(await pasteImage(page), 'the paste must be taken by the app').toBe(false);
    await expect.poll(() => readImages(request, s, ids.A), { timeout: 20000 }).toHaveLength(1);
    await expect(badgeOf(page, T.A), 'the badge updates without a reload').toHaveText('1', { timeout: 10000 });
    await expect(page.getByText('Image uploaded', { exact: true }).first()).toBeVisible();
    await expect(metaRow(page, T.A), 'the task stays open').toHaveCount(1);
    expect(uploadsThisTest).toBe(1);
  });

  test('(b) a second paste adds a second image and keeps the first', async ({ page, request }) => {
    // Own task, seeded with one photo: independent of case (a).
    await openTask(page, T.B);
    await expect(badgeOf(page, T.B), 'the seeded photo is on screen').toHaveText('1', { timeout: 10000 });
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.B), { timeout: 20000 }).toHaveLength(2);
    const after = await readImages(request, s, ids.B);
    expect(after[0], 'the first image is still there').toBe(seed('B'));
    await expect(badgeOf(page, T.B)).toHaveText('2', { timeout: 10000 });
  });

  test('(c) a stored photo survives a paste made straight after a fresh load', async ({ page, request }) => {
    // The photo read is blinded (beforeEach), so the card shows no photo at all.
    await openTask(page, T.C);
    await page.waitForTimeout(2500);
    await expect(badgeOf(page, T.C), 'the screen does not know the stored photo').toHaveCount(0);
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.C), { timeout: 20000 }).toHaveLength(2);
    const after = await readImages(request, s, ids.C);
    expect(after[0], 'the stored photo is kept').toBe(seedPath);
    await expect(badgeOf(page, T.C)).toHaveText('2', { timeout: 10000 });
  });

  test('(d) with the Edit pane open only the pane takes the paste', async ({ page, request }) => {
    await openTask(page, T.D);
    await card(page, T.D).locator('[title="Edit task"]:visible').click();
    const pane = page.locator('[data-side-panel]');
    await expect(pane).toBeVisible({ timeout: 10000 });
    // The pane reads the signed-in user asynchronously on open; a paste inside that
    // first beat says "Not authenticated" (the known, parked TP4 pick race, on the
    // old code too), so give it its read before pasting.
    await page.waitForTimeout(3000);
    expect(await pasteImage(page)).toBe(false);
    await expect(pane.getByRole('button', { name: /Choose from Gallery \(1\/8\)/ })).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(2500);
    expect(uploadsThisTest, 'exactly one upload (the pane only)').toBe(1);
    expect(await readImages(request, s, ids.D), 'the list did not attach on its own').toHaveLength(0);
    await pane.getByRole('button', { name: /^save/i }).click();
    await expect.poll(() => readImages(request, s, ids.D), { timeout: 20000 }).toHaveLength(1);
    await page.waitForTimeout(1500);
    expect(await readImages(request, s, ids.D), 'still exactly one image').toHaveLength(1);
  });

  test('(e) a text paste in the inline editor inserts text and adds no image', async ({ page, request, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openTask(page, T.E);
    await startEditing(page, T.E);
    const marker = `ZZTEXT${stamp}`;
    await page.evaluate((m) => navigator.clipboard.writeText(m), marker);
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.press('ControlOrMeta+V');
    await expect(editor(page, T.E)).toHaveValue(new RegExp(marker));
    await expect(editor(page, T.E), 'the editor stays open').toHaveCount(1);
    await expect(metaRow(page, T.E)).toHaveCount(1);
    await page.waitForTimeout(2000);
    expect(uploadsThisTest).toBe(0);
    expect(await readImages(request, s, ids.E)).toHaveLength(0);
  });

  test('(e2) an image paste in the inline editor attaches it and keeps the unsaved text', async ({ page, request }) => {
    await openTask(page, T.E2);
    await startEditing(page, T.E2);
    const marker = `ZZTYPED${stamp}`;
    await page.keyboard.press('ControlOrMeta+ArrowDown');
    await page.keyboard.type(` ${marker}`);
    expect(await pasteImage(page), 'the image paste is taken').toBe(false);
    await expect.poll(() => readImages(request, s, ids.E2), { timeout: 20000 }).toHaveLength(1);
    await expect(editor(page, T.E2), 'the editor stays open').toHaveCount(1);
    await expect(editor(page, T.E2)).toBeFocused();
    await expect(editor(page, T.E2), 'the typed text is intact, nothing inserted').toHaveValue(new RegExp(`${marker}$`));
    await expect(badgeOf(page, T.E2)).toHaveText('1', { timeout: 10000 });
    // Leave the editor the normal way and prove the typed text was saved too.
    const cb = (await card(page, T.E2).boundingBox())!;
    await page.mouse.click(cb.x + cb.width / 2, 8);
    await expect.poll(async () => (await readRow(request, s, ids.E2)).description, { timeout: 10000 }).toContain(marker);
    expect(await readImages(request, s, ids.E2), 'the description save kept the image').toHaveLength(1);
  });

  test('(f) with no task open an image paste does nothing', async ({ page, request }) => {
    const before: Record<string, string[]> = {};
    for (const k of Object.keys(ids)) before[k] = await readImages(request, s, ids[k]);
    for (const title of Object.values(T)) await expect(metaRow(page, title)).toHaveCount(0);
    expect(await pasteImage(page), 'nobody takes the paste').toBe(true);
    await page.waitForTimeout(3000);
    expect(uploadsThisTest).toBe(0);
    for (const k of Object.keys(ids)) expect(await readImages(request, s, ids[k]), `row ${k} unchanged`).toEqual(before[k]);
    await expect(page.getByText(/Maximum images reached|Upload failed|Not authenticated|Image uploaded/)).toHaveCount(0);
  });

  test('(g) an image dropped on the open card attaches it and the card stays open', async ({ page, request }) => {
    await openTask(page, T.G);
    const c = card(page, T.G);
    const restBorder = await c.evaluate((el) => getComputedStyle(el).borderTopColor);
    await c.scrollIntoViewIfNeeded();
    const cb = (await c.boundingBox())!;
    const at = { x: cb.x + cb.width / 2, y: cb.y + cb.height - 4 };
    // Enter + over on the element under the card's bottom strip, as a real drag would.
    await page.evaluate(({ b64, x, y }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
      (window as any).__zzDrop = { dt, el: document.elementFromPoint(x, y) };
      const fire = (type: string) => (window as any).__zzDrop.el.dispatchEvent(
        new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
      fire('dragenter');
      fire('dragover');
    }, { b64: PIXEL_PNG_B64, x: at.x, y: at.y });
    await expect(c, 'the card shows the drop highlight').toHaveAttribute('data-image-drop-over', 'true');
    await page.waitForTimeout(300);
    await page.screenshot({ path: test.info().outputPath('drop-highlight.png') });
    // The row skin eases border-color over 0.14 s, so sample after it settles.
    await expect.poll(() => c.evaluate((el) => getComputedStyle(el).borderTopColor), { timeout: 3000, message: 'the highlight paints the card border in the primary colour' })
      .not.toBe(restBorder);
    const primary = await c.evaluate((el) => {
      const probe = document.createElement('div');
      probe.style.color = `hsl(${getComputedStyle(el).getPropertyValue('--primary')})`;
      document.body.appendChild(probe);
      const v = getComputedStyle(probe).color;
      probe.remove();
      return v;
    });
    // rgb() and rgba(..., 1) are the same colour; compare the channels.
    const rgba = (v: string) => { const n = (v.match(/[\d.]+/g) ?? []).map(Number); return [n[0], n[1], n[2], n[3] ?? 1].join(','); };
    await expect.poll(async () => rgba(await c.evaluate((el) => getComputedStyle(el).borderTopColor)), { timeout: 3000, message: 'the border is the primary colour' })
      .toBe(rgba(primary));
    const dropTaken = await page.evaluate(({ x, y }) => {
      const { dt, el } = (window as any).__zzDrop;
      return el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    }, { x: at.x, y: at.y });
    expect(dropTaken, 'the drop is taken (default prevented)').toBe(false);
    await expect(c).not.toHaveAttribute('data-image-drop-over', 'true');
    await expect.poll(() => readImages(request, s, ids.G), { timeout: 20000 }).toHaveLength(1);
    await expect(badgeOf(page, T.G)).toHaveText('1', { timeout: 10000 });
    await expect(metaRow(page, T.G), 'the card is still open').toHaveCount(1);
  });

  test('(h) at the 8-image cap nothing is added and the cap toast shows', async ({ page, request }) => {
    await openTask(page, T.H);
    await page.waitForTimeout(2500);
    await expect(badgeOf(page, T.H), 'the screen does not know the 8 stored photos').toHaveCount(0);
    expect(await pasteImage(page)).toBe(false);
    await expect(page.getByText('Maximum images reached', { exact: true }).first()).toBeVisible({ timeout: 10000 });
    await page.waitForTimeout(1500);
    expect(uploadsThisTest, 'nothing uploaded').toBe(0);
    expect(await readImages(request, s, ids.H)).toEqual(capPaths);
  });

  test('(i) two pastes fired back to back both land (the attach queue)', async ({ page, request }) => {
    await openTask(page, T.I);
    expect(await pasteImage(page, 2), 'both pastes are taken').toBe(false);
    await expect.poll(() => readImages(request, s, ids.I), { timeout: 30000 }).toHaveLength(2);
    await page.waitForTimeout(1500);
    expect(await readImages(request, s, ids.I), 'still exactly two').toHaveLength(2);
    await expect(badgeOf(page, T.I)).toHaveText('2', { timeout: 10000 });
    expect(uploadsThisTest).toBe(2);
  });

  // ---- Fix round 1: the Edit pane must never drop a photo it did not remove ----

  const PANE_OPEN_TOAST = 'Photo not added. The edit form is open, paste it there.';

  /** JSON bodies of every PATCH the page sends to one task row, in order. */
  const watchPatches = (page: Page, taskId: string): Array<Record<string, unknown>> => {
    const bodies: Array<Record<string, unknown>> = [];
    page.on('request', (r) => {
      if (r.method() === 'PATCH' && r.url().includes('/rest/v1/focusos_tasks') && r.url().includes(`id=eq.${taskId}`)) {
        bodies.push((r.postDataJSON() ?? {}) as Record<string, unknown>);
      }
    });
    return bodies;
  };
  const isTaskPatch = (url: string, method: string, taskId: string) =>
    method === 'PATCH' && url.includes('/rest/v1/focusos_tasks') && url.includes(`id=eq.${taskId}`);

  const openPane = async (page: Page, title: string): Promise<Locator> => {
    await card(page, title).locator('[title="Edit task"]:visible').click();
    const pane = page.locator('[data-side-panel]');
    await expect(pane).toBeVisible({ timeout: 10000 });
    // The pane reads the signed-in user on open (TP4 race); let it finish.
    await page.waitForTimeout(3000);
    return pane;
  };
  const savePane = async (page: Page, pane: Locator) => {
    await pane.getByRole('button', { name: 'Save Changes' }).click();
    await expect(pane).toHaveCount(0, { timeout: 10000 });
    await page.waitForTimeout(2500);
  };
  const addInPane = async (pane: Locator, count: number) => {
    await pane.locator('#edit-file-input').setInputFiles({ name: 'q.png', mimeType: 'image/png', buffer: Buffer.from(PIXEL_PNG_B64, 'base64') });
    await expect(pane.getByRole('button', { name: new RegExp(`Choose from Gallery \\(${count}/8\\)`) })).toBeVisible({ timeout: 20000 });
  };
  const storageHas = async (request: APIRequestContext, path: string) =>
    (await listStorage(request, s)).map((n) => `${s.userId}/${n}`).includes(path);

  test('(j1) list paste, then the Edit pane saved untouched: the pasted photo stays', async ({ page, request }) => {
    await openTask(page, T.J1);
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.J1), { timeout: 20000 }).toHaveLength(2);
    const pane = await openPane(page, T.J1);
    await savePane(page, pane);
    const after = await readImages(request, s, ids.J1);
    expect(after, 'A and P both kept').toHaveLength(2);
    expect(after[0]).toBe(seed('J1'));
  });

  test('(j1q) list paste, then Q added in the Edit pane: A, P and Q all kept', async ({ page, request }) => {
    await openTask(page, T.J1Q);
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.J1Q), { timeout: 20000 }).toHaveLength(2);
    const withP = await readImages(request, s, ids.J1Q);
    const pane = await openPane(page, T.J1Q);
    await addInPane(pane, 3);
    await savePane(page, pane);
    const after = await readImages(request, s, ids.J1Q);
    expect(after, 'A, P and Q').toHaveLength(3);
    for (const p of withP) expect(after).toContain(p);
  });

  test('(j2) pane opened while a list paste is still uploading: no stored photo is lost, no orphan', async ({ page, request }) => {
    // Hold the upload 5 s so the pane opens while it is in flight.
    await page.route((url) => url.href.includes(`/storage/v1/object/${IMAGE_BUCKET}/`), async (route) => {
      if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 5000));
      await route.continue();
    });
    await openTask(page, T.J2);
    expect(await pasteImage(page)).toBe(false);
    const pane = await openPane(page, T.J2);
    // Toasts close themselves after about 5 s, so look for it as it arrives.
    await expect(page.getByText(PANE_OPEN_TOAST, { exact: true }), 'one "edit form is open" toast').toHaveCount(1, { timeout: 10000 });
    await page.waitForTimeout(5000); // the held upload completes and the attach settles
    const beforeSave = await readImages(request, s, ids.J2);
    await savePane(page, pane);
    const after = await readImages(request, s, ids.J2);
    for (const p of beforeSave) expect(after, `stored photo ${p} must survive the pane Save`).toContain(p);
    expect(after).toContain(seed('J2'));
    // The attach may stop before its upload (pane already open) or after it.
    expect(uploadsThisTest).toBeLessThanOrEqual(1);
    if (uploadsThisTest === 1) {
      const mine = uploaded[uploaded.length - 1];
      if (!after.includes(mine)) expect(await storageHas(request, mine), 'a dropped upload leaves no orphan object').toBe(false);
    }
  });

  test('(j3) a photo that arrives by another route while the pane is open survives the pane Save (with Q)', async ({ page, request }) => {
    await openTask(page, T.J3);
    await expect(badgeOf(page, T.J3)).toHaveText('1', { timeout: 10000 });
    const pane = await openPane(page, T.J3);
    // As MCP add_task_image or another tab would: write the row directly.
    const remote = `${s.userId}/zz-paste-remote-${stamp}.png`;
    const patch = await request.patch(`${SUPABASE_URL}/rest/v1/focusos_tasks?id=eq.${ids.J3}`, {
      headers: restHeaders(s, { Prefer: 'return=minimal' }),
      data: { images: [seed('J3'), remote] },
    });
    expect(patch.ok()).toBeTruthy();
    // Realtime brings it into the list behind the pane.
    await expect(badgeOf(page, T.J3), 'realtime delivered the remote photo to the list').toHaveText('2', { timeout: 20000 });
    await addInPane(pane, 2);
    await savePane(page, pane);
    const after = await readImages(request, s, ids.J3);
    expect(after, 'A, the remote photo and Q').toHaveLength(3);
    expect(after).toContain(seed('J3'));
    expect(after).toContain(remote);
  });

  const dropFiles = async (page: Page, c: Locator, n: number) => {
    await c.scrollIntoViewIfNeeded();
    const cb = (await c.boundingBox())!;
    const at = { x: cb.x + cb.width / 2, y: cb.y + cb.height - 4 };
    return page.evaluate(({ b64, x, y, n }) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      for (let k = 0; k < n; k++) dt.items.add(new File([bytes], `dropped-${k}.png`, { type: 'image/png' }));
      const el = document.elementFromPoint(x, y)!;
      const fire = (type: string) => el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
      fire('dragenter');
      fire('dragover');
      return fire('drop');
    }, { b64: PIXEL_PNG_B64, x: at.x, y: at.y, n });
  };

  test('(k) a two-file drop attaches both', async ({ page, request }) => {
    await openTask(page, T.K);
    expect(await dropFiles(page, card(page, T.K), 2)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.K), { timeout: 30000 }).toHaveLength(2);
    await expect(badgeOf(page, T.K)).toHaveText('2', { timeout: 10000 });
    expect(uploadsThisTest).toBe(2);
  });

  test('(k2) a two-file drop with the pane opened after the first: second not attached, nothing lost, no orphan', async ({ page, request }) => {
    let posts = 0;
    await page.route((url) => url.href.includes(`/storage/v1/object/${IMAGE_BUCKET}/`), async (route) => {
      if (route.request().method() === 'POST' && ++posts === 2) await new Promise((r) => setTimeout(r, 6000));
      await route.continue();
    });
    await openTask(page, T.K2);
    expect(await dropFiles(page, card(page, T.K2), 2)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.K2), { timeout: 20000 }).toHaveLength(2);
    const firstFile = (await readImages(request, s, ids.K2))[1];
    await card(page, T.K2).locator('[title="Edit task"]:visible').click();
    const pane = page.locator('[data-side-panel]');
    await expect(pane).toBeVisible({ timeout: 10000 });
    // The second file stops either before its upload starts or after the held
    // upload ends (then its object is removed); one toast says so either way.
    await expect(page.getByText(PANE_OPEN_TOAST, { exact: true }), 'one "edit form is open" toast').toHaveCount(1, { timeout: 12000 });
    await page.waitForTimeout(3000);
    const after = await readImages(request, s, ids.K2);
    expect(after, 'A and the first file only').toEqual([seed('K2'), firstFile]);
    expect(uploadsThisTest).toBeGreaterThanOrEqual(1);
    expect(uploadsThisTest).toBeLessThanOrEqual(2);
    if (uploadsThisTest === 2) {
      const second = uploaded[uploaded.length - 1];
      expect(after).not.toContain(second);
      expect(await storageHas(request, second), 'the dropped second upload is deleted').toBe(false);
    }
    await savePane(page, pane);
    expect(await readImages(request, s, ids.K2), 'the pane Save keeps both').toEqual(after);
  });

  test('(l) a paste onto a completed task: images-only write, no completion side effects, view unchanged', async ({ page, request }) => {
    const sideCalls: string[] = [];
    let pasted = false;
    page.on('request', (r) => {
      const u = r.url();
      if (!pasted) return;
      if (u.includes('focusos-sync-task-completion') || (u.includes('focusos_shared_items') && u.includes(ids.L))) sideCalls.push(u);
    });
    const patches = watchPatches(page, ids.L);
    const done = page.getByRole('tab', { name: /^Done/ }).first();
    await done.click();
    await expect(card(page, T.L)).toBeVisible({ timeout: 10000 });
    await openTask(page, T.L);
    const url = page.url();
    pasted = true;
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.L), { timeout: 20000 }).toHaveLength(1);
    await page.waitForTimeout(2500);
    expect(patches.map((b) => Object.keys(b).sort()), 'one PATCH, `images` only (no status, no completed_by_email)').toEqual([['images']]);
    const row = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=status&id=eq.${ids.L}`, { headers: restHeaders(s) });
    expect((await row.json())[0].status, 'still completed').toBe('completed');
    expect(sideCalls, 'no completion-sync or shared-items lookup for this task').toEqual([]);
    expect(page.url(), 'the view did not change').toBe(url);
    await expect(done).toHaveAttribute('aria-selected', 'true');
    await expect(badgeOf(page, T.L)).toHaveText('1', { timeout: 10000 });
  });

  test('(m) a title edited while the attach is between its read and its write is kept, and the photo lands', async ({ page, request }) => {
    // Hold ONLY the second stored-row read for M (the one inside the images-only
    // save, after the cap-check read and the upload), and edit the title inside it.
    let reads = 0;
    let started!: () => void;
    const holdStarted = new Promise<void>((r) => { started = r; });
    let release!: () => void;
    const released = new Promise<void>((r) => { release = r; });
    await page.route((url) => url.href.includes('select=images') && url.href.includes(`id=eq.${ids.M}`), async (route) => {
      if (route.request().method() === 'GET' && ++reads === 2) {
        started();
        await released;
      }
      await route.continue();
    });
    const patches: Array<{ after: boolean; body: Record<string, unknown> }> = [];
    let afterRelease = false;
    page.on('request', (r) => {
      if (isTaskPatch(r.url(), r.method(), ids.M)) patches.push({ after: afterRelease, body: (r.postDataJSON() ?? {}) as Record<string, unknown> });
    });
    const c = page.locator(`[data-task-card][data-task-id="${ids.M}"]`);
    await openTask(page, T.M);
    expect(await pasteImage(page)).toBe(false);
    await holdStarted;
    const newTitle = `zz Paste M renamed ${stamp}`;
    await c.getByText(T.M, { exact: true }).locator('visible=true').first().scrollIntoViewIfNeeded();
    const t = (await c.getByText(T.M, { exact: true }).locator('visible=true').first().boundingBox())!;
    await page.mouse.click(t.x + 20, t.y + t.height / 2);
    const ed = c.locator('textarea:visible').first();
    await expect(ed).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type(newTitle);
    await page.keyboard.press('Enter');
    const readTitle = async () => {
      const r = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=title,images&id=eq.${ids.M}`, { headers: restHeaders(s) });
      const row = (await r.json())[0];
      return `${row.title}|${(row.images ?? []).length}`;
    };
    await expect.poll(readTitle, { timeout: 15000, message: 'the title save lands while the attach is held' }).toBe(`${newTitle}|0`);
    afterRelease = true;
    release();
    await expect.poll(readTitle, { timeout: 30000 }).toBe(`${newTitle}|1`);
    await page.waitForTimeout(2000);
    expect(await readTitle(), 'the new title is not reverted').toBe(`${newTitle}|1`);
    const attachPatches = patches.filter((p) => p.after);
    expect(attachPatches.map((p) => Object.keys(p.body).sort()), 'the attach PATCH carries `images` only').toEqual([['images']]);
  });

  test('(n) the attach PATCH commits but its reply is lost: the photo is kept and reported as added', async ({ page, request }) => {
    await page.route((url) => url.href.includes('/rest/v1/focusos_tasks') && url.href.includes(`id=eq.${ids.N}`), async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await route.fetch(); // the write reaches the server and commits
      await route.abort('failed'); // the browser never hears back
    });
    await openTask(page, T.N);
    expect(await pasteImage(page)).toBe(false);
    await expect.poll(() => readImages(request, s, ids.N), { timeout: 20000 }).toHaveLength(1);
    await page.waitForTimeout(3000);
    const path = (await readImages(request, s, ids.N))[0];
    expect(path).toBe(uploaded[uploaded.length - 1]);
    expect(await storageHas(request, path), 'the object the row points to still exists').toBe(true);
    await expect(badgeOf(page, T.N)).toHaveText('1', { timeout: 10000 });
    await expect(page.getByText('Image uploaded', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Photos not saved, try again')).toHaveCount(0);
  });

  test('(o) the attach PATCH genuinely fails: row unchanged, object removed, not-saved toast', async ({ page, request }) => {
    await page.route((url) => url.href.includes('/rest/v1/focusos_tasks') && url.href.includes(`id=eq.${ids.O}`), async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ message: 'zz forced failure', code: 'XX000' }),
      });
    });
    await openTask(page, T.O);
    expect(await pasteImage(page)).toBe(false);
    await expect(page.getByText('Photos not saved, try again').first()).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(2000);
    expect(await readImages(request, s, ids.O), 'row unchanged').toEqual([]);
    expect(uploadsThisTest).toBe(1);
    expect(await storageHas(request, uploaded[uploaded.length - 1]), 'the never-saved object is removed').toBe(false);
    await expect(page.getByText('Image uploaded', { exact: true })).toHaveCount(0);
  });

  test('(p) the attach PATCH gets no answer at all (dropped connection): row unchanged, object KEPT, not-saved toast', async ({ page, request }) => {
    // No HTTP status came back, so the app cannot prove the write did not commit:
    // it must not delete the upload (an orphan is acceptable, a deleted photo a
    // row points to is not). Here the request never reached the server, so the
    // row stays as it was and the object simply remains until cleanup.
    await page.route((url) => url.href.includes('/rest/v1/focusos_tasks') && url.href.includes(`id=eq.${ids.O}`), async (route) => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await route.abort('connectionfailed');
    });
    const before = await readImages(request, s, ids.O);
    await openTask(page, T.O);
    expect(await pasteImage(page)).toBe(false);
    await expect(page.getByText('Photos not saved, try again').first()).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(2000);
    expect(await readImages(request, s, ids.O), 'row unchanged').toEqual(before);
    expect(uploadsThisTest).toBe(1);
    expect(await storageHas(request, uploaded[uploaded.length - 1]), 'with no answer from the server the upload is kept').toBe(true);
    await expect(page.getByText('Image uploaded', { exact: true })).toHaveCount(0);
  });
});
