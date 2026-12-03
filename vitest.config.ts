import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Solver tests have time budgets: run files one at a time so a busy CPU cannot change their results (Q21).
    fileParallelism: false,
  },
});
