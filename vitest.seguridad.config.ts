import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/graphql/**/*seguridad*.test.ts',
      'tests/graphql/**/*falla-*.test.ts',
    ],
    setupFiles: ['tests/setup-vitest.ts'],
    fileParallelism: false,
  },
});
