// The worker's own runner (`npx vitest run --config apps/transcode/vitest.config.ts`); the root vitest.config.ts lists
// apps/transcode/test too once the lead adds it (docs/OPS.md §16).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { environment: 'node', include: ['apps/transcode/test/**/*.spec.ts'], testTimeout: 60_000 },
});
