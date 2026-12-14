/**
 * Shared rig for tests/toast-read-full.spec.ts (mobile-touch, 390x844) and
 * tests/desktop-toast-read-full.spec.ts (desktop-mouse, 1335x792): the phone
 * message reader (src/components/ui/toast-reader.tsx). Not a *.spec.ts.
 *
 * HERMETIC: seeded session + intercepted Supabase (braindumpEnv). Toasts are
 * fired through the app's own sonner module instance (Vite serves
 * /src/components/ui/sonner.tsx, the same URL the app imports), exactly as
 * tests/toast-slim.spec.ts does.
 */
import { expect, type Page } from '@playwright/test';
import { createCounts, installIntercepts, seedSession } from './braindumpEnv';

export const LONG_TITLE =
  'Moved 14 tasks to today from yesterday, last week and the Inbox, and two of them now clash with a meeting';
export const LONG_DESC =
  'Open the Today view to check the order. Tasks that clash with a calendar event keep their time; the rest sit at the end of the list.';

export async function boot(page: Page, context: any, setup?: Record<string, string>) {
  await seedSession(page);
  if (setup) {
    await page.addInitScript((kv) => {
      for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
    }, setup);
  }
  await installIntercepts(context, createCounts());
  await page.goto('/home');
  await expect(page.getByRole('button', { name: 'Brain dump' })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);
}

/**
 * Fire a toast through the app's sonner instance; returns its id.
 * opts.__action = true adds an "Undo" action that sets window.__undoRan.
 */
export async function fire(page: Page, kind: string, msg: string, opts?: Record<string, unknown>) {
  return page.evaluate(
    async ([k, m, o]) => {
      const mod: any = await import('/src/components/ui/sonner.tsx');
      const t = mod.toast;
      const o2: any = o ? { ...o } : {};
      if (o2.__action) {
        delete o2.__action;
        (window as any).__undoRan = false;
        o2.action = { label: 'Undo', onClick: () => { (window as any).__undoRan = true; } };
      }
      (window as any).__t0 = performance.now();
      const fn = k === 'default' ? t : t[k as string];
      return String(fn(m, o2));
    },
    [kind, msg, opts ?? null] as const,
  );
}

export async function dismissAll(page: Page) {
  await page.evaluate(async () => ((await import('/src/components/ui/sonner.tsx')) as any).toast.dismiss());
}

export const live = (page: Page) => page.locator('[data-sonner-toast]:not([data-removed="true"])');
export const reader = (page: Page) => page.getByTestId('toast-reader');
export const card = (page: Page) => page.getByTestId('toast-reader-card');

export async function waitShown(page: Page) {
  await expect(live(page).first()).toBeVisible();
  await expect(live(page).first()).toHaveAttribute('data-mounted', 'true');
  await page.waitForTimeout(450); // enter transition settles
}

/** ms from the last fire() until no live toast is left (polls every frame). */
export async function lifetime(page: Page, capMs = 12_000) {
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

export const toastBox = (page: Page) =>
  live(page)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const title = el.querySelector('[data-title]') as HTMLElement | null;
      return {
        x: r.x, y: r.y, w: r.width, h: r.height,
        vw: window.innerWidth, vh: window.innerHeight,
        titleOverflow: title ? title.scrollWidth > title.clientWidth + 1 : false,
      };
    });

/** The reader stays closed (and not hit-testable) for `ms`, sampled every frame. */
export async function expectReaderStaysClosed(page: Page, ms = 600) {
  const seen = await page.evaluate(async (dur) => {
    const el = document.querySelector('[data-testid="toast-reader"]') as HTMLElement;
    const states = new Set<string>();
    const t0 = performance.now();
    await new Promise<void>((res) => {
      const tick = () => {
        states.add(`${el.dataset.state}|${getComputedStyle(el).opacity}|${getComputedStyle(el).pointerEvents}`);
        if (performance.now() - t0 > dur) res();
        else requestAnimationFrame(tick);
      };
      tick();
    });
    return [...states];
  }, ms);
  expect(seen).toEqual(['closed|0|none']);
}

/** Geometry and readability of the open panel. */
export async function panelGeometry(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="toast-reader"]') as HTMLElement;
    const c = document.querySelector('[data-testid="toast-reader-card"]') as HTMLElement;
    const r = c.getBoundingClientRect();
    const clipped = (sel: string) => {
      const e = document.querySelector(sel) as HTMLElement | null;
      if (!e) return null;
      return { sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight };
    };
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    const top = document.elementFromPoint(cx, cy);
    return {
      state: root.dataset.state,
      opacity: getComputedStyle(root).opacity,
      card: { x: r.x, y: r.y, w: r.width, h: r.height },
      vw: window.innerWidth,
      vh: window.innerHeight,
      centreHitsCard: !!top && c.contains(top),
      cardScroll: { sh: c.scrollHeight, ch: c.clientHeight, sw: c.scrollWidth, cw: c.clientWidth },
      title: clipped('[data-testid="toast-reader-title"]'),
      desc: clipped('[data-testid="toast-reader-description"]'),
      titleText: document.querySelector('[data-testid="toast-reader-title"]')?.textContent ?? null,
      descText: document.querySelector('[data-testid="toast-reader-description"]')?.textContent ?? null,
    };
  });
}

/** WCAG contrast of the panel's title and description against its fill
 *  (worst case: any see-through part of the fill over white and over black). */
export async function panelContrast(page: Page) {
  return page.evaluate(() => {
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
    const c = document.querySelector('[data-testid="toast-reader-card"]') as HTMLElement;
    const cs = getComputedStyle(c);
    const fill = parse(cs.backgroundColor)!;
    const res: Record<string, number> = {};
    for (const [name, sel] of [
      ['title', '[data-testid="toast-reader-title"]'],
      ['desc', '[data-testid="toast-reader-description"]'],
    ] as const) {
      const el = document.querySelector(sel) as HTMLElement;
      const st = getComputedStyle(el);
      const text = parse(st.color)!;
      const op = Number(st.opacity);
      const out: number[] = [];
      for (const back of [{ r: 255, g: 255, b: 255 }, { r: 0, g: 0, b: 0 }]) {
        const f = over(fill, back);
        const t = over({ ...text, a: text.a * op }, f);
        out.push(ratio(t, f));
      }
      res[name] = Math.min(...out);
    }
    return { fill: cs.backgroundColor, bgImage: cs.backgroundImage, title: res.title, desc: res.desc };
  });
}
