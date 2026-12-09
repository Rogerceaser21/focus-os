// Add Task phone panel size unchanged + growing description (task 35ef4b7f, 2026-12-09).
// Runs in the mobile-touch project (390x844, touch). Hermetic: mocked backend.
// Run: PW_PORT=8095 npx playwright test tests/add-task-panel-size.spec.ts --project=mobile-touch
import { registerPanelSizeCases } from './helpers/addTaskPanelSizeEnv';

registerPanelSizeCases('phone');
