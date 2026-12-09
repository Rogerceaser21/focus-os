// A3 (2026-12-09): an open task's inline title/description saves by itself about 1 s after
// typing stops, on an in-app page change and on a reload (src/lib/taskTextAutosave.ts).
// desktop-mouse project only, at Igor's window size.
// Run: PW_PORT=8095 npx playwright test --project=desktop-mouse tests/desktop-task-autosave.spec.ts
import { test } from '@playwright/test';
import { registerDesktopAutosaveCases } from './helpers/taskAutosaveEnv';

test.use({ viewport: { width: 1335, height: 792 } });
registerDesktopAutosaveCases();
