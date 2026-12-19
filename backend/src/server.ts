// Must be the first import: ES modules evaluate imports before the rest of this
// file, so a later dotenv.config() call would run after app.ts had read process.env.
import 'dotenv/config';

import { log } from './utils/logger.js';
import { flushErrors, initErrorTracking, reportError } from './utils/errorTracking.js';
import { EnvError, loadEnv } from './config/env.js';
import { startRuntime } from './runtime.js';

const SHUTDOWN_GRACE_MS = 30_000;

// The process cannot be trusted after either of these, so it still ends, as Node would do by itself.
for (const kind of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(kind, (err) => {
    reportError(kind === 'uncaughtException' ? 'Uncaught exception' : 'Unhandled rejection', err);
    void flushErrors().then(() => process.exit(1));
  });
}

async function main() {
  try {
    const env = loadEnv();
    await initErrorTracking(env.SENTRY_DSN);
    const runtime = await startRuntime(env);

    let shuttingDown = false;
    const shutdown = (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      log.info('Shutting down: finishing running checks first', { signal });
      // If something hangs, do not keep the host waiting.
      setTimeout(() => process.exit(1), SHUTDOWN_GRACE_MS).unref();
      runtime.stop().then(
        () => flushErrors().then(() => process.exit(0)),
        (err) => {
          reportError('Shutdown failed', err);
          void flushErrors().then(() => process.exit(1));
        }
      );
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  } catch (error) {
    // A list of bad settings reads better as it is than inside one JSON line.
    if (error instanceof EnvError) console.error('Failed to start server:', error.message);
    else reportError('Failed to start server', error);
    await flushErrors();
    process.exit(1);
  }
}

main();
