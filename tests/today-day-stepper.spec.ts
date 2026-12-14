/**
 * Today list day stepper + "Bring N open tasks to today", phone (390x844, touch).
 * Hermetic: fixed clock 2026-12-14 10:00 Asia/Dubai, mocked backend. Cases in
 * tests/helpers/todayStepperEnv.ts (task ccc01b50, 14 Dec 2026).
 */
import { test } from '@playwright/test';
import { registerStepperCases } from './helpers/todayStepperEnv';

test.use({ viewport: { width: 390, height: 844 } });
registerStepperCases();
