// Standalone dock clearance for the wide Add panel at three more window sizes (task 35ef4b7f).
// desktop-mouse project only. Hermetic.
import { test } from '@playwright/test';
import { registerStandaloneDockCases } from './helpers/addTaskPanelSizeEnv';

for (const [width, height] of [[1180, 820], [1512, 982]]) {
  test.describe(`window ${width}x${height}`, () => {
    test.use({ viewport: { width, height } });
    registerStandaloneDockCases();
  });
}
