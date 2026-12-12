/**
 * Slim phone toasts (task "Phone messages: slim pill at the top").
 *
 * Phone (below 768 px): one-line pill at the very top, <= 48 px tall, success
 * gone after about 2 s, error/warning stay until the x, action toasts about 5 s,
 * swipe up dismisses, at most 2 visible. Desktop: unchanged (bottom-right, the
 * base 2f56855 lifetime measured in a scratch run: 4000 ms sonner default).
 * Also the Meetings recording banner: icon, "Recording..." and the timer never
 * overlap at 390 and 360 wide.
 *
 * HERMETIC: seeded session + intercepted Supabase (braindumpEnv), fake mic.
 * Toasts are fired from the page through the app's own sonner module instance
 * (Vite serves /src/components/ui/sonner.tsx, the same URL the app imports).
 * Run with /Users/igor/wt/overnight-cfg/pw-toast.config.ts (both projects).
 */
import { expect, test, type Page } from '@playwright/test';
import { createCounts, installIntercepts, seedSession } from './helpers/braindumpEnv';
import { FAKE_MIC_ARGS, bootRig, startMeetingRecording } from './helpers/meetingRecorderEnv';

const SHOTS = process.env.TOAST_SHOTS || '';

test.use({ timezoneId: 'UTC', launchOptions: { args: process.env.TOAST_WEBKIT ? [] : FAKE_MIC_ARGS } });

async function boot(page: Page, context: any, setup?: Record<string, string>) {
  await seedSession(page);
  if (setup) {
    await page.addInitScript((kv) => {
      for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
    }, setup);
  }
  await installIntercepts(context, createCounts());
  await page.goto('/home');
  await expect(page.getByRole('button', { name: 'Brain dump' })).toBeVisible({ timeout: 30_000 });
  // let the toaster mount and any boot toasts clear
  await page.waitForTimeout(300);
}

/** Fire a toast through the app's sonner instance; returns its id. */
async function fire(page: Page, kind: string, msg: string, opts?: Record<string, unknown>) {
  return page.evaluate(
    async ([k, m, o]) => {
      const mod: any = await import('/src/components/ui/sonner.tsx');
      const t = mod.toast;
      const o2: any = o ? { ...o } : {};
      if (o2.__action) {
        delete o2.__action;
        o2.action = { label: 'Undo', onClick: () => {} };
      }
      (window as any).__t0 = performance.now();
      const fn = k === 'default' ? t : t[k as string];
      return String(fn(m, o2));
    },
    [kind, msg, opts ?? null] as const,
  );
}

const live = (page: Page) => page.locator('[data-sonner-toast]:not([data-removed="true"])');

/** ms from the last fire() until no live toast is left (polls every frame). */
async function lifetime(page: Page, capMs = 12_000) {
  return page.evaluate(async (cap) => {
    const t0 = (window as any).__t0 as number;
    return await new Promise<number>((res) => {
      const tick = () => {
        const n = document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])').length;
        const dt = performance.now() - t0;
        if (n === 0 || dt > cap) res(dt);
        else requestAnimationFrame(tick);
      };
      tick();
    });
  }, capMs);
}

async function waitShown(page: Page) {
  await expect(live(page).first()).toBeVisible();
  await expect(live(page).first()).toHaveAttribute('data-mounted', 'true');
  await page.waitForTimeout(450); // enter transition settles
}

const box = (page: Page) =>
  live(page)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const title = el.querySelector('[data-title]') as HTMLElement | null;
      return {
        x: r.x, y: r.y, w: r.width, h: r.height,
        vw: window.innerWidth, vh: window.innerHeight,
        titleLines: title ? Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)) : 0,
        titleOverflow: title ? title.scrollWidth > title.clientWidth + 1 : false,
      };
    });

test.describe('phone', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'mobile-touch', 'phone only'));

  test('success toast is a slim one-line pill at the top, gone after about 2 s', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'success', 'Task created');
    await waitShown(page);
    const b = await box(page);
    console.log('PHONE_SUCCESS_BOX', JSON.stringify(b));
    expect(b.h).toBeLessThanOrEqual(48);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeLessThanOrEqual(60);
    expect(b.titleLines).toBe(1);
    expect(Math.abs(b.x + b.w / 2 - b.vw / 2)).toBeLessThanOrEqual(2); // centred
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-success-home.png` });
    const ms = await lifetime(page);
    console.log('PHONE_SUCCESS_LIFETIME_MS', Math.round(ms));
    expect(ms).toBeGreaterThan(1500);
    expect(ms).toBeLessThan(3000);
  });

  test('long text stays one line with an ellipsis, description on the same line', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'success', 'A very long message that would normally wrap onto two or three lines on a phone', {
      description: 'and a description that should not add a second line',
    });
    await waitShown(page);
    const b = await box(page);
    console.log('PHONE_LONG_BOX', JSON.stringify(b));
    expect(b.h).toBeLessThanOrEqual(48);
    expect(b.w).toBeLessThanOrEqual(b.vw - 32 + 1);
    expect(b.titleLines).toBe(1);
    expect(b.titleOverflow).toBe(true);
    const desc = await live(page).first().locator('[data-description]').evaluate((el) => getComputedStyle(el).display);
    expect(desc).toBe('none');
  });

  test('error toast stays after 6 s and closes with the x', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'error', "Couldn't save. Try again.");
    await waitShown(page);
    const b = await box(page);
    console.log('PHONE_ERROR_BOX', JSON.stringify(b));
    expect(b.h).toBeLessThanOrEqual(48);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-error.png` });
    await page.waitForTimeout(6000);
    await expect(live(page)).toHaveCount(1);
    const x = live(page).first().locator('[data-close-button]');
    await expect(x).toBeVisible();
    await x.tap();
    await expect(live(page)).toHaveCount(0, { timeout: 2000 });
  });

  test('warning toast also stays until dismissed', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'warning', 'Microphone stopped');
    await waitShown(page);
    await page.waitForTimeout(6000);
    await expect(live(page)).toHaveCount(1);
    await expect(live(page).first().locator('[data-close-button]')).toBeVisible();
  });

  test('action toast keeps its button and lasts about 5 s', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'success', 'Task deleted', { __action: true });
    await waitShown(page);
    await expect(live(page).first().locator('[data-button]')).toHaveText('Undo');
    const b = await box(page);
    expect(b.h).toBeLessThanOrEqual(48);
    const ms = await lifetime(page);
    console.log('PHONE_ACTION_LIFETIME_MS', Math.round(ms));
    expect(ms).toBeGreaterThan(4500);
    expect(ms).toBeLessThan(6500);
  });

  test('swipe up closes a toast', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'error', 'Swipe me away');
    await waitShown(page);
    const b = await box(page);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    // sonner listens to pointer events; a touch drag upward
    const el = live(page).first();
    await el.dispatchEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 1, pointerType: 'touch', button: 0, isPrimary: true });
    for (let i = 1; i <= 8; i++) {
      await page.waitForTimeout(16);
      await el.dispatchEvent('pointermove', { clientX: cx, clientY: cy - i * 12, pointerId: 1, pointerType: 'touch', isPrimary: true });
    }
    await el.dispatchEvent('pointerup', { clientX: cx, clientY: cy - 96, pointerId: 1, pointerType: 'touch', isPrimary: true });
    await expect(live(page)).toHaveCount(0, { timeout: 2000 });
  });

  test('three quick toasts show at most two', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'error', 'First');
    await fire(page, 'error', 'Second');
    await fire(page, 'error', 'Third');
    await page.waitForTimeout(600);
    const shown = await page.evaluate(() =>
      [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].filter(
        (el) => getComputedStyle(el).opacity !== '0' && (el as HTMLElement).dataset.visible !== 'false',
      ).length,
    );
    console.log('PHONE_VISIBLE_OF_3', shown);
    expect(shown).toBeLessThanOrEqual(2);
    // newest is in front
    await expect(page.locator('[data-sonner-toast][data-front="true"] [data-title]')).toHaveText('Third');
  });

  test('pill also applies between 600 and 767 px (sonner\'s own phone CSS stops at 600)', async ({ page, context }) => {
    await page.setViewportSize({ width: 700, height: 900 });
    await boot(page, context);
    await fire(page, 'success', 'Task created');
    await waitShown(page);
    const b = await box(page);
    console.log('PHONE_700_BOX', JSON.stringify(b));
    expect(b.h).toBeLessThanOrEqual(48);
    expect(b.y).toBeLessThanOrEqual(60);
    expect(Math.abs(b.x + b.w / 2 - b.vw / 2)).toBeLessThanOrEqual(2);
  });

  test('standalone: the pill still starts below the notch (safe-area rule kept)', async ({ page, context }) => {
    await boot(page, context);
    await page.evaluate(() => {
      document.documentElement.classList.add('standalone');
      document.documentElement.style.setProperty('--shell-top-inset', '59px');
    });
    await fire(page, 'success', 'Task created');
    await waitShown(page);
    const b = await box(page);
    console.log('PHONE_NOTCH_BOX', JSON.stringify(b));
    expect(b.y).toBeGreaterThanOrEqual(69);
    expect(b.h).toBeLessThanOrEqual(48);
  });

  test('two stacked pills of different widths (screenshot)', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'error', 'Short one');
    await fire(page, 'error', 'A much longer second message for the stack');
    await page.waitForTimeout(700);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-two-stacked.png`, clip: { x: 0, y: 0, width: 390, height: 140 } });
    const fronts = await page.locator('[data-sonner-toast][data-front="true"]').count();
    expect(fronts).toBe(1);
    const lowest = () =>
      page.evaluate(() =>
        Math.max(
          ...[...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].map(
            (el) => el.getBoundingClientRect().bottom,
          ),
        ),
      );
    const collapsed = await lowest();
    console.log('PHONE_STACK_LOWEST_COLLAPSED', collapsed.toFixed(1));
    expect(collapsed).toBeLessThanOrEqual(62);
    // a touch on the stack (sonner expands it) must not spread it down either
    await page.locator('[data-sonner-toast][data-front="true"] [data-title]').dispatchEvent('mouseenter');
    await page.locator('[data-sonner-toaster]').dispatchEvent('mouseenter');
    await page.waitForTimeout(600);
    const expanded = await lowest();
    console.log('PHONE_STACK_LOWEST_TOUCHED', expanded.toFixed(1));
    expect(expanded).toBeLessThanOrEqual(62);
  });

  for (const theme of [
    { name: 'lilies', kv: { 'focusos-wallpaper': 'lilies' } },
    { name: 'plain-white', kv: { 'focusos-wallpaper': 'plain', 'focusos-plain-color': '#ffffff' } },
    { name: 'plain-dark', kv: { 'focusos-wallpaper': 'plain', 'focusos-plain-color': '#111418' } },
  ]) {
    test(`toast text contrast >= 4.5 on ${theme.name}`, async ({ page, context }) => {
      await boot(page, context, theme.kv);
      for (const kind of ['success', 'error']) {
        await fire(page, kind, `Contrast ${kind}`);
        await waitShown(page);
        const c = await live(page).first().evaluate((el) => {
          const parse = (s: string) => {
            const m = s.match(/rgba?\(([^)]+)\)/);
            if (!m) return null;
            const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
            return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
          };
          const lum = (c: { r: number; g: number; b: number }) => {
            const f = (v: number) => {
              v /= 255;
              return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
          };
          const over = (fg: any, bg: any) => ({
            r: fg.r * fg.a + bg.r * (1 - fg.a),
            g: fg.g * fg.a + bg.g * (1 - fg.a),
            b: fg.b * fg.a + bg.b * (1 - fg.a),
          });
          const ratio = (a: any, b: any) => {
            const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
            return (x + 0.05) / (y + 0.05);
          };
          const cs = getComputedStyle(el);
          const fill = parse(cs.backgroundColor)!;
          const title = el.querySelector('[data-title]') as HTMLElement;
          const text = parse(getComputedStyle(title).color)!;
          // worst case: the see-through part of the fill over pure white and pure black
          const out = [] as number[];
          for (const back of [{ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }]) {
            const f = over(fill, back);
            const t = over(text, f);
            out.push(ratio(t, f));
          }
          return { fill: cs.backgroundColor, bgImage: cs.backgroundImage, text: getComputedStyle(title).color, min: Math.min(...out) };
        });
        console.log('CONTRAST', theme.name, kind, JSON.stringify(c));
        expect(c.bgImage).toBe('none');
        expect(c.min).toBeGreaterThanOrEqual(4.5);
        await page.evaluate(async () => ((await import('/src/components/ui/sonner.tsx')) as any).toast.dismiss());
        await expect(live(page)).toHaveCount(0, { timeout: 2000 });
      }
    });
  }
});

test.describe('desktop', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop-mouse', 'desktop only'));

  test('desktop toast unchanged: bottom-right, base lifetime (base measured 4014 ms)', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'success', 'Task created');
    await waitShown(page);
    const b = await box(page);
    console.log('DESKTOP_BOX', JSON.stringify(b));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-success.png` });
    expect(b.x + b.w).toBeGreaterThan(b.vw - 60);
    expect(b.y + b.h).toBeGreaterThan(b.vh - 60);
    if (!process.env.TOAST_BASE) {
      // base 2f56855 numbers from the scratch run (scratch-toast/base.log)
      // base: {"x":947,"y":706.5,"w":356,"h":53.5} at 1335x792
      expect(Math.abs(b.x - 947)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.y - 706.5)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.w - 356)).toBeLessThanOrEqual(1);
      expect(Math.abs(b.h - 53.5)).toBeLessThanOrEqual(1);
    }
    const ms = await lifetime(page);
    console.log('DESKTOP_LIFETIME_MS', Math.round(ms));
    expect(ms).toBeGreaterThan(3600);
    expect(ms).toBeLessThan(4800);
  });

  test('desktop error toast still times out like base', async ({ page, context }) => {
    await boot(page, context);
    await fire(page, 'error', 'Desktop error');
    await waitShown(page);
    const ms = await lifetime(page);
    console.log('DESKTOP_ERROR_LIFETIME_MS', Math.round(ms));
    expect(ms).toBeLessThan(4800);
    await expect(page.locator('[data-sonner-toast] [data-close-button]')).toHaveCount(0);
  });
});

for (const width of [390, 360]) {
  test.describe(`banner ${width}`, () => {
    test.use({ permissions: ['microphone'] });
    test(`recording banner: icon, text and timer do not overlap at ${width}`, async ({ page, context }, info) => {
      test.skip(info.project.name !== 'mobile-touch', 'phone only');
      test.setTimeout(90_000);
      await page.setViewportSize({ width, height: 844 });
      await bootRig(page, context);
      await startMeetingRecording(page, 'Weekly sync');
      // Sample every frame for 2.5 s (entrance + pulse cycles); selectors work on
      // base 2f56855 too (no test ids), so the same check runs as a control.
      const frames = await page.evaluate(async () => {
        const textEl = [...document.querySelectorAll('p')].find((p) => p.textContent === 'Recording...')!;
        const row = textEl.closest('.justify-between') as HTMLElement;
        const iconWrap = row.querySelector('.relative') as HTMLElement;
        const timer = row.querySelector('p.font-mono') as HTMLElement;
        const actions = row.lastElementChild as HTMLElement;
        const union = (els: Element[]) => {
          const rs = els.map((e) => e.getBoundingClientRect()).filter((q) => q.width > 0);
          const x = Math.min(...rs.map((q) => q.left));
          const y = Math.min(...rs.map((q) => q.top));
          return { x, y, width: Math.max(...rs.map((q) => q.right)) - x, height: Math.max(...rs.map((q) => q.bottom)) - y };
        };
        const ink = (el: HTMLElement) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          return r.getBoundingClientRect().toJSON();
        };
        const out: any[] = [];
        const t0 = performance.now();
        await new Promise<void>((res) => {
          const tick = () => {
            out.push({
              icon: union([iconWrap, ...iconWrap.querySelectorAll('*')]),
              text: ink(textEl),
              timer: ink(timer),
              buttons: actions.getBoundingClientRect().toJSON(),
              vw: window.innerWidth,
            });
            if (performance.now() - t0 > 2500) res();
            else requestAnimationFrame(tick);
          };
          tick();
        });
        return out;
      });
      const hit = (a: any, b: any) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      const bad = frames.filter(
        (g) => hit(g.icon, g.text) || hit(g.icon, g.timer) || hit(g.text, g.buttons) || hit(g.timer, g.buttons) || g.icon.x < 0 || g.buttons.x + g.buttons.width > g.vw,
      );
      const maxIconRight = Math.max(...frames.map((g) => g.icon.x + g.icon.width));
      console.log('BANNER', width, 'frames', frames.length, 'bad', bad.length, 'maxIconRight', maxIconRight.toFixed(1), 'textX', frames[0].text.x.toFixed(1), JSON.stringify(frames[frames.length - 1]));
      expect(frames.length).toBeGreaterThan(30);
      expect(bad.length, 'frames with an overlap').toBe(0);
      if (SHOTS && width === 390) await page.screenshot({ path: `${SHOTS}/phone-recording-banner.png` });
    });
  });
}
