import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      // Mismo piso que Back_FVL_Login y AppMobile_FVL_CPN.
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
