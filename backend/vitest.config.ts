import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/helpers/globalSetup.ts'],
    // One in-memory mongod is shared; each test file uses its own database.
    testTimeout: 15_000,
    hookTimeout: 120_000, // the first run downloads a mongod binary
  },
});
