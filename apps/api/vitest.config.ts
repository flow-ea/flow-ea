import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'], testTimeout: 30000, hookTimeout: 60000, pool: 'forks',
    // Each file has its own embedded database, so on PGlite files run side by side. On a real
    // Postgres server they share one server, and run one at a time.
    fileParallelism: process.env.TEST_DB === 'embedded',
  },
});
