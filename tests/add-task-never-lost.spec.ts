// Add Task never loses typed text, phone (task A1, 2026-12-09). Runs in the mobile-touch
// project (390 wide, touch). Hermetic: mocked backend, see the helper.
// Run: PW_PORT=8095 npx playwright test tests/add-task-never-lost.spec.ts --project=mobile-touch
import { registerNeverLostCases } from './helpers/addTaskNeverLostEnv';

registerNeverLostCases();
