import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // A fixed key for tests only. Never used outside them.
    env: { ENCRYPTION_KEY: 'dGVzdC1rZXktZm9yLXRlc3RzLW9ubHktMzItYnl0ZXM=', LOG_LEVEL: 'silent' },
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/helpers/globalSetup.ts'],
    // One in-memory mongod is shared; each test file uses its own database.
    testTimeout: 15_000,
    hookTimeout: 120_000, // the first run downloads a mongod binary
  },
});
