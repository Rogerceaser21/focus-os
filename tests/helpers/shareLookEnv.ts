/**
 * Look checks for the Share box (RecipientPicker inside SendMeetingSummaryDialog): text contrast
 * of the suggestion rows in every wallpaper theme, and computed-style proof that the field is ONE
 * plain box like the "Add a note" textarea. Not a *.spec.ts, so Playwright never collects it.
 * Used by tests/desktop-share-look.spec.ts (task a4d39db5, 2026-12-10).
 *
 * Contrast is measured from COMPUTED colours with alpha flattened: the element's text colour is
 * composited over the stack of ancestor backgrounds (background-color, plus the average of any
 * gradient's colour stops) down to the first opaque layer; when nothing is opaque the bottom is the
 * theme's page colour (--plain-color on Plain, else hsl(--background)), standing in for the
 * wallpaper picture behind the glass.
 */
import type { Locator, Page } from '@playwright/test';

export interface ThemeCase {
  id: string;
  /** false = no .liquid-glass class at all (the :root token set). */
  glass?: boolean;
  wp?: 'lilies' | 'wave' | 'starry' | 'custom' | 'plain';
  customTone?: 'light' | 'dark';
  /** A photo-sampled accent, as WallpaperController would set it inline on <html>. */
  customAccent?: string;
  customAccentFg?: string;
  plainTone?: 'light' | 'dark';
  plainColor?: string;
}

/** Every token block in src/index.css that sets --accent, plus two sampled photo accents
 *  (the worst hues for their foreground: yellow under white text, blue under dark text). */
export const THEMES: ThemeCase[] = [
  { id: 'root', glass: false },
  { id: 'lilies', wp: 'lilies' },
  { id: 'wave', wp: 'wave' },
  { id: 'starry', wp: 'starry' },
  { id: 'custom-dark', wp: 'custom', customTone: 'dark' },
  { id: 'custom-dark-photo', wp: 'custom', customTone: 'dark', customAccent: '230 85% 72%', customAccentFg: '220 40% 10%' },
  { id: 'custom-light', wp: 'custom', customTone: 'light' },
  { id: 'custom-light-photo', wp: 'custom', customTone: 'light', customAccent: '55 85% 34%', customAccentFg: '0 0% 100%' },
  { id: 'plain-light', wp: 'plain', plainTone: 'light', plainColor: '#eef1f5' },
  { id: 'plain-dark', wp: 'plain', plainTone: 'dark', plainColor: '#1d2025' },
];

/** Igor's own theme: Plain, light colour (near-black accent). */
export const IGOR_THEME = THEMES.find((t) => t.id === 'plain-light')!;

/** Before any app code runs: pick the Plain wallpaper with the default light colour. */
export async function seedPlainWallpaper(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('focusos-wallpaper', 'plain');
    localStorage.setItem('focusos-plain-color', '#eef1f5');
  });
}

/** Switch <html> to a theme in place (the same attributes and vars WallpaperController writes). */
export async function applyTheme(page: Page, t: ThemeCase) {
  await page.evaluate((t) => {
    const el = document.documentElement;
    el.classList.toggle('liquid-glass', t.glass !== false);
    if (t.wp) el.dataset.wallpaper = t.wp;
    else delete el.dataset.wallpaper;
    if (t.customTone) el.dataset.customTone = t.customTone;
    else delete el.dataset.customTone;
    if (t.plainTone) el.dataset.plainTone = t.plainTone;
    else delete el.dataset.plainTone;
    if (t.plainColor) el.style.setProperty('--plain-color', t.plainColor);
    else el.style.removeProperty('--plain-color');
    if (t.customAccent) {
      el.style.setProperty('--custom-accent', t.customAccent);
      el.style.setProperty('--custom-accent-fg', t.customAccentFg ?? '0 0% 100%');
    } else {
      el.style.removeProperty('--custom-accent');
      el.style.removeProperty('--custom-accent-fg');
    }
  }, t);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
}

export interface ContrastReading {
  fg: string;
  bg: string;
  ratio: number;
}

/** Runs IN the page. Contrast of an element's own text colour against what is behind it. */
function contrastInPage(el: Element): ContrastReading {
  const cv = document.createElement('canvas');
  cv.width = 1;
  cv.height = 1;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  type RGBA = [number, number, number, number];
  const parse = (c: string): RGBA => {
    if (!c || c === 'transparent' || c === 'none') return [0, 0, 0, 0];
    ctx.globalCompositeOperation = 'copy';
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const colourRe = /(rgba?\([^)]*\)|hsla?\([^)]*\)|#[0-9a-fA-F]{3,8}\b|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\))/g;
  const gradientAverage = (img: string): RGBA | null => {
    if (!img || img === 'none' || !/gradient/.test(img)) return null;
    const stops = (img.match(colourRe) ?? []).map(parse);
    if (!stops.length) return null;
    const n = stops.length;
    return stops.reduce((a, s) => [a[0] + s[0] / n, a[1] + s[1] / n, a[2] + s[2] / n, a[3] + s[3] / n], [0, 0, 0, 0] as RGBA);
  };
  const layers: RGBA[] = []; // top first
  let opaque = false;
  for (let n: Element | null = el; n && !opaque; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const g = gradientAverage(cs.backgroundImage);
    if (g && g[3] > 0) {
      layers.push(g);
      if (g[3] >= 0.999) opaque = true;
    }
    if (opaque) break;
    const c = parse(cs.backgroundColor);
    if (c[3] > 0) {
      layers.push(c);
      if (c[3] >= 0.999) opaque = true;
    }
  }
  let base: RGBA;
  if (opaque) base = layers.pop()!;
  else {
    const root = getComputedStyle(document.documentElement);
    const plain = document.documentElement.dataset.wallpaper === 'plain' && document.documentElement.classList.contains('liquid-glass');
    const pc = root.getPropertyValue('--plain-color').trim();
    base = plain && pc ? parse(pc) : parse(`hsl(${root.getPropertyValue('--background').trim()})`);
    base[3] = 1;
  }
  let [r, g, b] = base;
  for (let i = layers.length - 1; i >= 0; i--) {
    const [lr, lg, lb, la] = layers[i];
    r = lr * la + r * (1 - la);
    g = lg * la + g * (1 - la);
    b = lb * la + b * (1 - la);
  }
  const fgc = parse(getComputedStyle(el).color);
  const fr = fgc[0] * fgc[3] + r * (1 - fgc[3]);
  const fg2 = fgc[1] * fgc[3] + g * (1 - fgc[3]);
  const fb = fgc[2] * fgc[3] + b * (1 - fgc[3]);
  const lum = (R: number, G: number, B: number) => {
    const ch = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(R) + 0.7152 * ch(G) + 0.0722 * ch(B);
  };
  const L1 = lum(fr, fg2, fb);
  const L2 = lum(r, g, b);
  const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  const hex = (R: number, G: number, B: number) => `rgb(${Math.round(R)},${Math.round(G)},${Math.round(B)})`;
  return { fg: hex(fr, fg2, fb), bg: hex(r, g, b), ratio: Math.round(ratio * 100) / 100 };
}

export const contrastOf = (loc: Locator) => loc.evaluate(contrastInPage);

/** The name line, the email line and (when there is no photo) the initials of one option row. */
export function rowParts(option: Locator) {
  const lines = option.locator(':scope > span:last-child > span');
  return {
    name: lines.nth(0),
    email: lines.nth(1),
    initials: option.locator(':scope > span[aria-hidden="true"]'),
  };
}

/** Computed look of the typing input, the outer field box and the note textarea. */
export async function fieldStyles(page: Page) {
  return page.evaluate(() => {
    const input = document.querySelector('[role="dialog"] [role="combobox"]') as HTMLElement;
    const dialog = input.closest('[role="dialog"]')!;
    const box = input.parentElement as HTMLElement;
    const note = dialog.querySelector('textarea') as HTMLElement;
    const pick = (el: HTMLElement) => {
      const cs = getComputedStyle(el);
      return {
        background: cs.backgroundColor,
        backgroundImage: cs.backgroundImage,
        borderTopWidth: cs.borderTopWidth,
        borderTopColor: cs.borderTopColor,
        borderRadius: cs.borderTopLeftRadius,
        boxShadow: cs.boxShadow,
        paddingLeft: cs.paddingLeft,
        height: el.getBoundingClientRect().height,
      };
    };
    const b = box.getBoundingClientRect();
    const i = input.getBoundingClientRect();
    const n = note.getBoundingClientRect();
    const ncs = getComputedStyle(note);
    return {
      input: pick(input),
      box: pick(box),
      note: pick(note),
      /** Where the caret area sits inside the field box, against where the note's text starts. */
      caret: {
        top: i.top - b.top,
        bottom: b.bottom - i.bottom,
        left: i.left - b.left,
        noteTextLeft: n.left + parseFloat(ncs.borderLeftWidth) + parseFloat(ncs.paddingLeft) - n.left,
      },
    };
  });
}
