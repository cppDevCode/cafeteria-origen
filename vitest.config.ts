import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/graphql/**/*.test.ts'],
    setupFiles: ['tests/setup-vitest.ts'],
    fileParallelism: false,
  },
});
