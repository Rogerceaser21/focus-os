/**
 * Meeting notes sheet: smooth typing (Focus OS task a51335b0), phone 390x844 touch.
 * Scenarios in tests/helpers/notesTypingScenario.ts (shared with the desktop spec).
 * Taps by touch; a project without touch (desktop-mouse, when run there) clicks by mouse.
 * Cannot prove: iOS Safari's own caret drawing or real iPhone typing speed (headless engines).
 */
import { test, type Locator, type Page } from '@playwright/test';
import { mouseClick, touchTap } from './helpers/pillScenario';
import { notesTypingSuite } from './helpers/notesTypingScenario';

test.use({ timezoneId: 'Asia/Dubai', viewport: { width: 390, height: 844 } });

const click = (page: Page, target: Locator) =>
  test.info().project.use.hasTouch === false ? mouseClick(page, target) : touchTap(page, target);

notesTypingSuite(test, click);
