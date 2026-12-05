// Shared set-up for the phone read view specs (Stage 4, 2026-12-05). Constants copied by script
// from tests/project-rollups.spec.ts (demo account, shared Supabase project).
import { expect, type APIRequestContext, type Page, type Locator } from '@playwright/test';

export const DEMO_EMAIL = 'apple.review@focusos.tech';
export const DEMO_PASSWORD = 'FocusOS-Review-2026';
export const SUPABASE_URL = 'https://mshlbsgsyzzfxyxramjj.supabase.co';
export const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1zaGxic2dzeXp6Znh5eHJhbWpqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NDMyNDQ3NDEsImV4cCI6MjA1ODgyMDc0MX0.iyucDGqQuYmJbvejLpCEoSpHP--HsHMw1ZablfMQKmY';

export const BASELINE_PROJECTS = 3;
export const BASELINE_TASKS = 7;
export const IMAGE_BUCKET = 'focusos-task-images';

export interface Session { token: string; userId: string; }

export const restSignIn = async (request: APIRequestContext): Promise<Session> => {
  const res = await request.post(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
    data: { email: DEMO_EMAIL, password: DEMO_PASSWORD },
  });
  expect(res.ok(), 'REST sign-in as the demo account must succeed').toBeTruthy();
  const body = await res.json();
  return { token: body.access_token, userId: body.user.id };
};

export const restHeaders = (s: Session, extra: Record<string, string> = {}) => ({
  apikey: ANON_KEY,
  Authorization: `Bearer ${s.token}`,
  'Content-Type': 'application/json',
  ...extra,
});

export const restInsert = async (
  request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks', row: Record<string, unknown>,
): Promise<string> => {
  const res = await request.post(`${SUPABASE_URL}/rest/v1/${table}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
    data: row,
  });
  expect(res.ok(), `insert into ${table} must succeed (${res.status()})`).toBeTruthy();
  const rows = await res.json();
  return rows[0].id as string;
};

export const restDelete = async (
  request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks', id: string,
): Promise<string | null> => {
  const res = await request.delete(`${SUPABASE_URL}/rest/v1/${table}?id=eq.${id}`, {
    headers: restHeaders(s, { Prefer: 'return=representation' }),
  });
  if (!res.ok()) return `${table} ${id}: HTTP ${res.status()}`;
  const rows = await res.json();
  return rows.length === 1 ? null : `${table} ${id}: delete removed ${rows.length} rows`;
};

export const restCount = async (request: APIRequestContext, s: Session, table: 'focusos_projects' | 'focusos_tasks'): Promise<number> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/${table}?select=id`, { headers: restHeaders(s, { Prefer: 'count=exact' }) });
  expect(res.ok()).toBeTruthy();
  return Number((res.headers()['content-range'] ?? '').split('/')[1]);
};

export const readTaskRow = async (request: APIRequestContext, s: Session, taskId: string): Promise<{ title: string; images: string[]; status: string }> => {
  const res = await request.get(`${SUPABASE_URL}/rest/v1/focusos_tasks?select=title,images,status&id=eq.${taskId}`, { headers: restHeaders(s) });
  expect(res.ok()).toBeTruthy();
  const rows = await res.json();
  return { title: rows[0]?.title ?? '', images: (rows[0]?.images as string[] | null) ?? [], status: rows[0]?.status ?? '' };
};

export const listStorage = async (request: APIRequestContext, s: Session): Promise<string[]> => {
  const res = await request.post(`${SUPABASE_URL}/storage/v1/object/list/${IMAGE_BUCKET}`, {
    headers: restHeaders(s),
    data: { prefix: `${s.userId}/`, limit: 1000 },
  });
  if (!res.ok()) return [];
  const rows = (await res.json()) as Array<{ name?: string }>;
  return rows.map((r) => r.name ?? '').filter((n) => n !== '');
};

/** Every object the page uploads to the image bucket, so cleanup deletes exactly these. */
export const trackUploads = (page: Page, into: string[]) => {
  page.on('request', (r) => {
    const marker = `/storage/v1/object/${IMAGE_BUCKET}/`;
    const url = r.url();
    if (r.method() === 'POST' && url.includes(marker)) into.push(decodeURIComponent(url.split(marker)[1].split('?')[0]));
  });
};

export const deleteObjects = async (request: APIRequestContext, s: Session, paths: string[]): Promise<string[]> => {
  const leaks: string[] = [];
  const mine = Array.from(new Set(paths));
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
  return leaks;
};

export const signIn = async (page: Page, base = '') => {
  await page.goto(`${base}/auth`);
  await page.getByLabel(/email/i).first().fill(DEMO_EMAIL);
  await page.getByLabel(/password/i).first().fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/(home|app)/, { timeout: 30000 });
};

/** A 30-line description: line 3 carries a link, the last line a unique marker. */
export const longDescription = (stamp: string) => {
  const lines: string[] = [];
  for (let i = 1; i <= 30; i++) {
    if (i === 3) lines.push(`Line 3 holds a link https://example.com/zz-read-${stamp} in the middle`);
    else if (i === 30) lines.push(`LAST LINE zz-${stamp}`);
    else lines.push(`Line ${i} of the long note, written so the read view has real text to scroll`);
  }
  return lines.join('\n');
};

/** One-bar context sheet: switch view / density on a phone or narrow window. */
export const onebarPick = async (page: Page, testId: string) => {
  await page.locator('[data-testid="onebar-title"]').click();
  const sheet = page.locator('[data-testid="onebar-context-sheet"]');
  await expect(sheet).toBeVisible({ timeout: 5000 });
  await page.locator(`[data-testid="${testId}"]`).click();
  await expect(sheet).toHaveCount(0, { timeout: 5000 });
};

export const readSheet = (page: Page): Locator => page.locator('[data-task-read-sheet]');
export const editSheet = (page: Page): Locator => page.locator('.lg-editsheet');

/** scrollTop of the page and of every scrollable box above `selector`. */
export const scrollState = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const out: Record<string, number> = { window: Math.round(window.scrollY) };
    let el = document.querySelector(sel)?.parentElement ?? null;
    let i = 0;
    while (el) {
      if (el.scrollHeight > el.clientHeight + 1) out[`${i}:${el.tagName.toLowerCase()}.${(el.className || '').toString().split(' ')[0]}`] = Math.round(el.scrollTop);
      el = el.parentElement; i++;
    }
    return out;
  }, selector);

export const expectScrollKept = (before: Record<string, number>, after: Record<string, number>, what: string) => {
  for (const k of Object.keys(before)) {
    expect(Math.abs((after[k] ?? 0) - before[k]), `${what}: scroll of ${k} moved (${before[k]} -> ${after[k]})`).toBeLessThanOrEqual(2);
  }
};
