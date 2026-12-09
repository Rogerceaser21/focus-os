// Multi-recipient Share box, desktop mouse (desktop-mouse project only; Igor's window 1335x792).
// Hermetic: see tests/helpers/shareManyEnv.ts. The phone twin is tests/share-many.spec.ts.
import { test } from '@playwright/test';
import { shareManyCases } from './helpers/shareManyEnv';

test.use({ viewport: { width: 1335, height: 792 } });

shareManyCases(test, { touch: false });
