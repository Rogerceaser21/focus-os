// A2 (2026-12-10): server drafts for unsaved new tasks, phone (mobile-touch project, 390x844 touch).
// Hermetic: mocked backend, see tests/helpers/taskDraftsEnv.ts.
// Run: PW_PORT=8099 npx playwright test --project=mobile-touch tests/task-drafts.spec.ts
import { registerDraftCases } from './helpers/taskDraftsEnv';

registerDraftCases();
