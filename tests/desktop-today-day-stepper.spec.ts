/**
 * Today list day stepper + "Bring N open tasks to today", desktop (1335x792, mouse).
 * Hermetic: fixed clock 2026-12-14 10:00 Asia/Dubai, mocked backend. Cases in
 * tests/helpers/todayStepperEnv.ts (task ccc01b50, 14 Dec 2026).
 */
import { test } from '@playwright/test';
import { registerStepperCases } from './helpers/todayStepperEnv';

test.use({ viewport: { width: 1335, height: 792 } });
registerStepperCases();
