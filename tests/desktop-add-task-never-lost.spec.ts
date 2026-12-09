// Add Task never loses typed text, desktop (task A1, 2026-12-09). Runs in the desktop-mouse
// project at Igor's window size (1335x792). Hermetic: mocked backend, see the helper.
// Run: PW_PORT=8095 npx playwright test tests/desktop-add-task-never-lost.spec.ts --project=desktop-mouse
import { test } from '@playwright/test';
import { registerNeverLostCases } from './helpers/addTaskNeverLostEnv';

test.use({ viewport: { width: 1335, height: 792 } });
registerNeverLostCases();
