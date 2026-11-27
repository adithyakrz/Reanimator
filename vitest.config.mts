import { defineConfig } from 'vitest/config';

// Default group: fast tests. Slow tests (real child processes) use the `.slow.test.ts` suffix
// and run through `npm run test:slow` (vitest.slow.config.mts).
export default defineConfig({
  test: {
    testTimeout: 60_000,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.slow.test.ts', 'test/fixtures/**'],
  },
});
