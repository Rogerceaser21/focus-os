// A3 (2026-12-09), phone (mobile-touch 390x844): the phone has no inline edit box (one tap opens
// the read view, Edit opens the Edit pane), so this checks that path stays as it was: no inline
// box, no autosave from the Edit pane, Cancel still discards.
// Run: PW_PORT=8095 npx playwright test --project=mobile-touch tests/task-autosave.spec.ts
import { registerPhoneAutosaveCases } from './helpers/taskAutosaveEnv';

registerPhoneAutosaveCases();
