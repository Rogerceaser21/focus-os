// Share box LOOK (task a4d39db5, 2026-12-10). Desktop-mouse project only (desktop-*.spec.ts is
// ignored by mobile-touch). Igor's window: 1335x792. Hermetic: tests/helpers/shareManyEnv.ts.
//
// Igor's report (10 Dec): a grey 14 px pill sat inside the field ("too rounded for where the
// cursor is"), and the highlighted suggestion was hard to read. These checks measure both:
//   - text contrast >= 4.5:1 (computed colours, alpha flattened) for name and email in normal,
//     mouse-over and keyboard-selected rows, in every theme block that sets --accent;
//   - the typing input has no box of its own; the outer field matches the "Add a note" textarea;
//   - no browser AutoFill hints on the field.
import { test, expect, type Page } from '@playwright/test';
import { bootShare, openShareDialog } from './helpers/shareManyEnv';
import { THEMES, IGOR_THEME, applyTheme, contrastOf, fieldStyles, rowParts, seedPlainWallpaper } from './helpers/shareLookEnv';

test.use({ viewport: { width: 1335, height: 792 } });

const MIN = 4.5;

async function openList(page: Page) {
  await seedPlainWallpaper(page);
  await bootShare(page, page.context());
  const { dialog, field } = await openShareDialog(page);
  await page.mouse.move(5, 5);
  await field.focus();
  await field.pressSequentially('dav');
  await expect(dialog.getByRole('option')).toHaveCount(3);
  return { dialog, field };
}

test('suggestion rows read at 4.5:1 or better in every theme: normal, keyboard-selected and mouse-over', async ({ page }) => {
  const { dialog, field } = await openList(page);
  const options = dialog.getByRole('option');
  const failures: string[] = [];
  const sweep = async (state: string, idx: number) => {
    const { name, email } = rowParts(options.nth(idx));
    for (const t of THEMES) {
      await applyTheme(page, t);
      for (const [part, loc] of [['name', name], ['email', email]] as const) {
        const c = await contrastOf(loc);
        if (c.ratio < MIN) failures.push(`${state} row ${idx} ${part} in ${t.id}: ${c.ratio} (${c.fg} on ${c.bg})`);
      }
    }
    await applyTheme(page, IGOR_THEME);
  };

  await sweep('normal', 0); // nothing highlighted yet
  await field.press('ArrowDown');
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
  await sweep('keyboard', 0); // photo row
  await sweep('normal', 2); // initials row, not highlighted
  await field.press('ArrowDown');
  await sweep('keyboard', 1); // initials row

  const box = (await options.nth(2).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2 + 1);
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
  await sweep('mouse-over', 2);

  expect(failures).toEqual([]);
});

test('one highlight state: mouse-over looks exactly like keyboard selection; a list opening under a still pointer highlights nothing', async ({ page }) => {
  await seedPlainWallpaper(page);
  await bootShare(page, page.context());
  const { dialog, field } = await openShareDialog(page);
  const options = dialog.getByRole('option');

  // Learn where row 1 opens, then park the pointer there BEFORE the list opens (no move after).
  await field.focus();
  await field.pressSequentially('dav');
  await expect(options).toHaveCount(3);
  const box1 = (await options.nth(1).boundingBox())!;
  await field.press('Escape');
  await field.fill('');
  await page.mouse.move(box1.x + box1.width * 0.6, box1.y + box1.height / 2);
  await field.focus();
  await field.pressSequentially('dav');
  await expect(options).toHaveCount(3);
  await page.waitForTimeout(300);

  const look = (i: number) =>
    options.nth(i).evaluate((el) => {
      const lines = el.querySelectorAll(':scope > span:last-child > span');
      return {
        bg: getComputedStyle(el).backgroundColor,
        name: getComputedStyle(lines[0]).color,
        email: getComputedStyle(lines[1]).color,
      };
    });
  await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(0);
  const resting = await look(1);
  const plainRow = await look(2);
  expect(resting, 'row under a still pointer must look like any other row').toEqual(plainRow);

  // Keyboard selection of row 1 (pointer moved away in one step, never across the list).
  await page.mouse.move(5, 5);
  await field.press('ArrowDown');
  await field.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  const keyboard = await look(1);
  expect(keyboard.bg).not.toBe(plainRow.bg);

  // Mouse-over of row 1 after the keyboard moved on: same look, one row highlighted.
  await field.press('ArrowDown');
  await page.mouse.move(box1.x + box1.width * 0.6, box1.y + box1.height / 2);
  await page.mouse.move(box1.x + box1.width * 0.6 + 4, box1.y + box1.height / 2 + 1);
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  expect(await look(1)).toEqual(keyboard);
  await expect(dialog.locator('[role="option"][aria-selected="true"]')).toHaveCount(1);
  expect(await look(2)).toEqual(plainRow);
});

test('one plain field: the typing input has no box of its own; the outer box matches the note textarea in every theme', async ({ page }) => {
  await seedPlainWallpaper(page);
  await bootShare(page, page.context());
  const { dialog, field } = await openShareDialog(page);
  const note = dialog.locator('textarea');
  const problems: string[] = [];
  for (const t of THEMES) {
    await applyTheme(page, t);
    await note.focus();
    const noteFocused = (await fieldStyles(page)).note;
    await field.focus();
    const focused = await fieldStyles(page);
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    const rest = await fieldStyles(page);
    for (const [when, s] of [['rest', rest.input], ['focused', focused.input]] as const) {
      if (s.background !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none') problems.push(`${t.id} input ${when} background ${s.background} ${s.backgroundImage}`);
      if (s.borderTopWidth !== '0px') problems.push(`${t.id} input ${when} border ${s.borderTopWidth}`);
      if (s.borderRadius !== '0px') problems.push(`${t.id} input ${when} radius ${s.borderRadius}`);
      if (s.boxShadow !== 'none') problems.push(`${t.id} input ${when} shadow ${s.boxShadow}`);
    }
    for (const k of ['background', 'backgroundImage', 'borderTopWidth', 'borderTopColor', 'borderRadius', 'boxShadow'] as const) {
      if (rest.box[k] !== rest.note[k]) problems.push(`${t.id} rest ${k}: box ${rest.box[k]} vs note ${rest.note[k]}`);
    }
    for (const k of ['borderTopColor', 'boxShadow', 'borderRadius', 'background'] as const) {
      if (focused.box[k] !== noteFocused[k]) problems.push(`${t.id} focused ${k}: box ${focused.box[k]} vs note ${noteFocused[k]}`);
    }
    // Caret area: even top/bottom padding, text starts where the note's text starts.
    const c = rest.caret;
    if (Math.abs(c.top - c.bottom) > 1) problems.push(`${t.id} caret padding top ${c.top} vs bottom ${c.bottom}`);
    if (Math.abs(c.left - c.noteTextLeft) > 1) problems.push(`${t.id} caret left ${c.left} vs note text ${c.noteTextLeft}`);
  }
  expect(problems).toEqual([]);

  // Error state: the box border turns destructive.
  await applyTheme(page, IGOR_THEME);
  await field.focus();
  await field.pressSequentially('not-an-address');
  await note.focus();
  await expect(dialog.getByRole('alert')).toBeVisible();
  const destructive = await page.evaluate(() => {
    const d = document.createElement('div');
    d.style.color = 'hsl(var(--destructive))';
    document.body.appendChild(d);
    const c = getComputedStyle(d).color;
    d.remove();
    return c;
  });
  expect((await fieldStyles(page)).box.borderTopColor).toBe(destructive);
});

test('no browser AutoFill hints on the recipients field', async ({ page }) => {
  await bootShare(page, page.context());
  const { field } = await openShareDialog(page);
  await expect(field).toHaveAttribute('type', 'text');
  await expect(field).toHaveAttribute('inputmode', 'email');
  await expect(field).toHaveAttribute('autocomplete', 'off');
  await expect(field).toHaveAttribute('autocapitalize', 'none');
  await expect(field).toHaveAttribute('autocorrect', 'off');
  await expect(field).toHaveAttribute('spellcheck', 'false');
  await expect(field).toHaveAttribute('enterkeyhint', 'done');
  for (const attr of ['id', 'name', 'placeholder']) {
    const v = ((await field.getAttribute(attr)) ?? '').toLowerCase();
    expect(v, `${attr}="${v}"`).not.toMatch(/mail/);
  }
  // Placeholder is plain words: no "@", no "mail", no domain (AutoFill keys on those).
  await expect(field).toHaveAttribute('placeholder', 'Type a name');
  expect((await field.getAttribute('placeholder')) ?? '').not.toMatch(/@|ais\.ae/i);
});
