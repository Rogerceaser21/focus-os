// A2 (2026-12-10): server drafts for unsaved new tasks (src/lib/taskDrafts.ts). Typing in Add Task
// saves a draft row about 1 s after typing stops; a panel that closes without Create Task leaves an
// "Unsaved draft (n)" button beside + Add Task. desktop-mouse project only, at Igor's window size.
// Hermetic: mocked backend, see tests/helpers/taskDraftsEnv.ts.
// Run: PW_PORT=8099 npx playwright test --project=desktop-mouse tests/desktop-task-drafts.spec.ts
import { test } from '@playwright/test';
import { registerDraftCases } from './helpers/taskDraftsEnv';

test.use({ viewport: { width: 1335, height: 792 } });
registerDraftCases();
