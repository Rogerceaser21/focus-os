/**
 * Shared cases for "Add Task panel size + growing description" (task 35ef4b7f, 2026-12-09).
 * Used by tests/desktop-add-task-panel-size.spec.ts (desktop-mouse, 1335x792 and 1120x792) and
 * tests/add-task-panel-size.spec.ts (mobile-touch, 390 wide). Not a *.spec.ts.
 * Hermetic: reuses the rig of addTaskNeverLostEnv.ts (read only).
 */
import { test, expect, type Page } from '@playwright/test';
import { bootAddTaskRig, openAddTask } from './addTaskNeverLostEnv';

// The desktop panel is declared 420 px wide in SidePanel but index.css makes it 380 px
// (measured on the base build at 1335x792 and 1120x792, 2026-12-09): 380 is the base width.
export const BASE_DESKTOP_WIDTH = 380;
// Phone panel (measured on the base build at 390x844, mobile-touch): must not change.
export const BASE_PHONE = { width: 390, height: 598 };

const desc = (page: Page) => page.locator('#description');
const panel = (page: Page) => page.locator('[data-side-panel="true"]');
const phoneDialog = (page: Page) => page.locator('[role="dialog"]').filter({ has: page.locator('#description') });

// The phone dialog scales in when it opens (its box reads 5 percent small mid-animation): let it settle.
const settle = (page: Page) => page.waitForTimeout(1_200);

async function box(page: Page) {
  return desc(page).evaluate((el: HTMLTextAreaElement) => {
    const r = el.getBoundingClientRect();
    return { h: r.height, w: r.width, sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth };
  });
}

export function registerPanelSizeCases(kind: 'desktop' | 'phone') {
  test.use({ actionTimeout: 15_000 });
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

  if (kind === 'desktop') {
    test('desktop panel is about double the old 380 px width and keeps 24 px from the window edges', async ({ page, context }) => {
      await bootAddTaskRig(page, context);
      await openAddTask(page);
      const vw = page.viewportSize()!.width;
      const r = await panel(page).evaluate((el) => { const b = el.getBoundingClientRect(); return { w: b.width, l: b.left, r: b.right }; });
      console.log(`PANEL viewport=${vw} width=${r.w} left=${r.l} right=${r.r} ratio=${(r.w / BASE_DESKTOP_WIDTH).toFixed(2)}`);
      expect(r.w / BASE_DESKTOP_WIDTH, `width ${r.w}`).toBeGreaterThanOrEqual(1.9);
      expect(r.w, 'at most window width minus 38 (24 left + 14 right)').toBeLessThanOrEqual(vw - 38 + 1);
      expect(r.l, 'left edge keeps 24 px').toBeGreaterThanOrEqual(24 - 1);
    });
  } else {
    test('phone panel size is unchanged', async ({ page, context }) => {
      await bootAddTaskRig(page, context);
      await openAddTask(page);
      await settle(page);
      const r = await phoneDialog(page).evaluate((el) => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height }; });
      console.log(`PHONE PANEL width=${r.w} height=${r.h}`);
      expect(Math.abs(r.w - BASE_PHONE.width), `width ${r.w}`).toBeLessThanOrEqual(2);
      expect(Math.abs(r.h - BASE_PHONE.height), `height ${r.h}`).toBeLessThanOrEqual(2);
    });
  }

  test('typing grows the description line by line up to a cap, then it scrolls inside', async ({ page, context }) => {
    await bootAddTaskRig(page, context);
    await openAddTask(page);
    await settle(page);
    const vh = page.viewportSize()!.height;
    const cap = vh * (kind === 'desktop' ? 0.35 : 0.4);
    const topOf = async () => (kind === 'desktop' ? panel(page) : phoneDialog(page)).evaluate((el) => el.getBoundingClientRect().top);
    await desc(page).click();
    const start = await box(page);
    const top0 = await topOf();
    const heights: number[] = [start.h];
    let maxTopMove = 0;
    for (let n = 1; n <= 20; n++) {
      await desc(page).fill(lines(n));
      heights.push((await box(page)).h);
      maxTopMove = Math.max(maxTopMove, Math.abs((await topOf()) - top0));
    }
    console.log(`HEIGHTS ${kind} ${heights.map((h) => Math.round(h)).join(',')} cap=${Math.round(cap)} maxTopMove=${maxTopMove.toFixed(1)}`);
    // Lines 4 to 10: every extra line makes the box taller (strictly).
    for (let n = 4; n <= 10; n++) {
      expect(heights[n], `n=${n} taller than n-1 (${heights.join(',')})`).toBeGreaterThan(heights[n - 1] + 10);
    }
    expect(Math.max(...heights), 'never above the cap').toBeLessThanOrEqual(cap + 2);
    const end = await box(page);
    expect(end.h, 'reached the cap').toBeGreaterThanOrEqual(cap - 30);
    expect(end.sh, 'then scrolls inside').toBeGreaterThan(end.ch);
    if (kind === 'desktop') expect(maxTopMove, 'panel top stays put').toBeLessThanOrEqual(2);
  });

  test('a 400-character unbroken link does not widen the description box', async ({ page, context }) => {
    await bootAddTaskRig(page, context);
    await openAddTask(page);
    await settle(page);
    const before = await box(page);
    await desc(page).fill('https://example.com/' + 'a'.repeat(400));
    const after = await box(page);
    console.log(`LINK width before=${before.w} after=${after.w} scrollW=${after.sw} clientW=${after.cw}`);
    expect(after.sw, 'no sideways overflow').toBeLessThanOrEqual(after.cw + 1);
    expect(Math.abs(after.w - before.w), 'width unchanged').toBeLessThanOrEqual(1);
  });

  if (kind === 'desktop') {
    const insideBoth = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => {
      const b = el.getBoundingClientRect(); const p = document.querySelector('[data-side-panel="true"]')!.getBoundingClientRect();
      return { b: [b.left, b.top, b.right, b.bottom].map(Math.round), p: [p.left, p.top, p.right, p.bottom].map(Math.round), vw: innerWidth, vh: innerHeight,
        inPanel: b.left >= p.left - 1 && b.right <= p.right + 1 && b.top >= p.top - 1 && b.bottom <= p.bottom + 1,
        inWindow: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
        hit: (() => { const h = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return !!h && (el === h || el.contains(h)); })() };
    });
    for (const n of [0, 20]) {
      test(`Create Task and Cancel stay visible and clickable with ${n} lines typed`, async ({ page, context }) => {
        await bootAddTaskRig(page, context);
        await openAddTask(page);
        if (n) await desc(page).fill(lines(n));
        await page.waitForTimeout(500);
        for (const sel of ['[data-testid="add-task-submit"]', 'button:has-text("Cancel")']) {
          const r = await insideBoth(page, sel);
          console.log(`FOOTER n=${n} ${sel} ${JSON.stringify(r)}`);
          expect(r.inPanel, `${sel} inside panel`).toBe(true);
          expect(r.inWindow, `${sel} inside window`).toBe(true);
          expect(r.hit, `${sel} hit-testable`).toBe(true);
        }
        // Project / Priority / Status row visible without scrolling the form.
        for (const id of ['#project', '#priority', '#status']) {
          if (!(await page.locator(id).count())) continue;
          const r = await insideBoth(page, id);
          console.log(`ROW n=${n} ${id} ${JSON.stringify(r)}`);
          const foot = await page.locator('[data-testid="add-task-submit"]').evaluate((e) => e.getBoundingClientRect().top);
          expect(r.b[3], `${id} bottom above the footer`).toBeLessThanOrEqual(foot);
        }
      });
    }

    test('every toolbar control in the list column is hit-testable with the panel open', async ({ page, context }) => {
      await bootAddTaskRig(page, context);
      await openAddTask(page);
      await page.waitForTimeout(800); // the column animates its reservation
      const res = await page.evaluate(() => {
        const pane = document.querySelector('[data-side-panel="true"]')!.getBoundingClientRect();
        const out: { name: string; shown: boolean; ok: boolean; right: number }[] = [];
        document.querySelectorAll('.lg-row1 input, .lg-row1 button').forEach((el) => {
          const b = el.getBoundingClientRect();
          if (!b.width || !b.height) return; // display:none is not a control on screen
          const h = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
          out.push({ name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 20), shown: true, ok: !!h && (el === h || el.contains(h) || h.contains(el)) && b.right <= pane.left, right: Math.round(b.right) });
        });
        return { out, paneLeft: Math.round(pane.left) };
      });
      console.log(`TOOLBAR ${JSON.stringify(res)}`);
      expect(res.out.length, 'toolbar controls found').toBeGreaterThanOrEqual(6);
      for (const c of res.out) expect(c.ok, `${c.name} (right edge ${c.right}, panel left ${res.paneLeft})`).toBe(true);
    });

    registerStandaloneDockCases();
  }
}

/** html.standalone + the wide Add panel: every dock button hit-testable, footer visible.
 *  Desktop-mouse project only (call it inside a viewport describe). */
export function registerStandaloneDockCases() {
  test.use({ actionTimeout: 15_000 });
  test('standalone mode (html.standalone): every dock button is hit-testable and the footer stays visible', async ({ page, context }) => {
    await bootAddTaskRig(page, context);
    await openAddTask(page);
    await page.evaluate(() => document.documentElement.classList.add('standalone'));
    await page.waitForTimeout(600);
    const res = await page.evaluate(() => {
      const pane = document.querySelector('[data-side-panel="true"]')!.getBoundingClientRect();
      const dock = [...document.querySelectorAll('.lg-dock > button')].map((el) => {
        const b = el.getBoundingClientRect();
        const h = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        return { name: (el.textContent || '').trim(), ok: !!h && (el === h || el.contains(h)) };
      });
      const f = document.querySelector('[data-testid="add-task-submit"]')!.getBoundingClientRect();
      return { dock, paneBottom: Math.round(pane.bottom), footerInside: f.bottom <= pane.bottom + 1 && f.bottom <= innerHeight };
    });
    console.log(`STANDALONE ${JSON.stringify(res)}`);
    expect(res.dock.length, 'dock buttons found').toBeGreaterThanOrEqual(5);
    for (const d of res.dock) expect(d.ok, `dock button ${d.name} hit-testable`).toBe(true);
    expect(res.footerInside, 'footer inside the panel and window').toBe(true);
  });
}
