// Add Task panel width + growing description, desktop (task 35ef4b7f, 2026-12-09).
// Runs in the desktop-mouse project at 1335x792 and 1120x792. Hermetic: mocked backend.
// Run: PW_PORT=8095 npx playwright test tests/desktop-add-task-panel-size.spec.ts --project=desktop-mouse
import { test } from '@playwright/test';
import { registerPanelSizeCases } from './helpers/addTaskPanelSizeEnv';

for (const width of [1335, 1120]) {
  test.describe(`window ${width}x792`, () => {
    test.use({ viewport: { width, height: 792 } });
    registerPanelSizeCases('desktop');
  });
}
