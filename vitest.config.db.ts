import { defineConfig } from 'vitest/config';

// Database isolation tests. They start a throwaway Postgres in Docker (Testcontainers),
// so Docker must be running. They never connect to Neon or any real database.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.db-spec.ts'],
    testTimeout: 60_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
