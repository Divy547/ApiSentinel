// Must be the first import: ES modules evaluate imports before the rest of this
// file, so a later dotenv.config() call would run after app.ts had read process.env.
import 'dotenv/config';

import { loadEnv } from './config/env.js';
import { startRuntime } from './runtime.js';

const SHUTDOWN_GRACE_MS = 30_000;

async function main() {
  try {
    const runtime = await startRuntime(loadEnv());

    let shuttingDown = false;
    const shutdown = (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      console.log(`${signal} received: finishing running checks, then exiting`);
      // If something hangs, do not keep the host waiting.
      setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
      runtime.stop().then(
        () => process.exit(0),
        (err) => {
          console.error('Shutdown failed:', err);
          process.exit(1);
        }
      );
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    console.error('Failed to start server:', error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

main();
