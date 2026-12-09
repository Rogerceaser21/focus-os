// Multi-recipient Share box, phone 390x844 with touch (mobile-touch project only).
// Hermetic: see tests/helpers/shareManyEnv.ts. The desktop twin is tests/desktop-share-many.spec.ts.
import { test } from '@playwright/test';
import { shareManyCases } from './helpers/shareManyEnv';

shareManyCases(test, { touch: true });
