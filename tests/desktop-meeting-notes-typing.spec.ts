/**
 * Meeting notes sheet: smooth typing (Focus OS task a51335b0), desktop 1335x792 mouse
 * (REAL page.mouse clicks at coordinates). Scenarios in tests/helpers/notesTypingScenario.ts.
 */
import { test } from '@playwright/test';
import { mouseClick } from './helpers/pillScenario';
import { notesTypingSuite } from './helpers/notesTypingScenario';

test.use({ timezoneId: 'Asia/Dubai', viewport: { width: 1335, height: 792 } });

notesTypingSuite(test, mouseClick);
