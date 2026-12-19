import type { Server } from 'node:http';
import mongoose from 'mongoose';
import app from './app.js';
import type { Env } from './config/env.js';
import { connectMongo } from './db/mongo.js';
import { log } from './utils/logger.js';
import { reportError } from './utils/errorTracking.js';
import { createMonitorQueue, createRedisConnection } from './queue/monitorQueue.js';
import { createMonitorWorker } from './queue/worker.js';
import { createNotificationQueue } from './queue/notificationQueue.js';
import { createNotificationWorker } from './queue/notificationWorker.js';
import { pendingRollup, runRollup } from './services/rollup.service.js';
import { maintainDemo } from './services/demo.service.js';
import { ensureLogRetention } from './services/retention.service.js';
import { logRetentionDays } from './config/retention.js';
import { setActiveNotificationQueue, sweepNotifications } from './services/notification.service.js';
import { MonitorScheduler, setActiveScheduler } from './services/scheduler.service.js';
import { LiveEventBus, setActiveLiveEventBus } from './services/liveEvents.service.js';
import { SseHub, setActiveSseHub } from './services/sseHub.js';

const RECONCILE_EVERY_MS = 5 * 60 * 1000;
const NOTIFICATION_SWEEP_EVERY_MS = 60 * 1000;
const ROLLUP_EVERY_MS = 60 * 1000;
const DEMO_EVERY_MS = 24 * 60 * 60 * 1000;

export interface Runtime {
  /** Stops taking new work, lets running checks finish, then closes every connection. */
  stop(): Promise<void>;
}

/**
 * Starts what the environment asks for: the HTTP API (RUN_API), the check worker
 * (RUN_WORKER), or both in one process.
 */
export async function startRuntime(env: Env): Promise<Runtime> {
  await connectMongo(env.MONGO_URI);

  const queueConnection = createRedisConnection(env.REDIS_URL);
  // Redis reconnects by itself and says so on every attempt, so these are warnings.
  queueConnection.on('error', (err) => log.warn('Redis error', { err }));
  const queue = createMonitorQueue(queueConnection, env.QUEUE_PREFIX);
  const scheduler = new MonitorScheduler(queue);
  setActiveScheduler(scheduler);
  // Alerts have a queue of their own, so a slow email provider never delays a check.
  const notificationQueue = createNotificationQueue(queueConnection, env.QUEUE_PREFIX);
  setActiveNotificationQueue(notificationQueue);

  // Live updates: the worker publishes through this, and the API forwards them to browsers.
  const liveBus = new LiveEventBus(env.REDIS_URL, env.QUEUE_PREFIX);
  setActiveLiveEventBus(liveBus);
  let hub: SseHub | undefined;

  let server: Server | undefined;
  let worker: ReturnType<typeof createMonitorWorker> | undefined;
  let workerConnection: ReturnType<typeof createRedisConnection> | undefined;
  let notificationWorker: ReturnType<typeof createNotificationWorker> | undefined;
  let reconcileTimer: NodeJS.Timeout | undefined;
  let sweepTimer: NodeJS.Timeout | undefined;
  let rollupTimer: NodeJS.Timeout | undefined;
  let demoTimer: NodeJS.Timeout | undefined;
  let demoRun: Promise<void> | undefined;

  if (env.RUN_WORKER) {
    workerConnection = createRedisConnection(env.REDIS_URL);
    workerConnection.on('error', (err) => log.warn('Redis error', { err }));
    worker = createMonitorWorker({
      connection: workerConnection,
      prefix: env.QUEUE_PREFIX,
      concurrency: env.WORKER_CONCURRENCY,
    });

    // Redis can lose its data (the free Render Key Value instance does on every restart),
    // so rebuild the schedules from MongoDB now and keep checking that they are all there.
    const reconcile = async () => {
      try {
        const { added, removed } = await scheduler.reconcile();
        if (added || removed) log.info('Schedules reconciled', { added, removed });
      } catch (err) {
        reportError('Schedule reconcile failed', err);
      }
    };
    await reconcile();
    reconcileTimer = setInterval(reconcile, RECONCILE_EVERY_MS);
    reconcileTimer.unref();

    notificationWorker = createNotificationWorker({ connection: workerConnection, prefix: env.QUEUE_PREFIX });
    // Creates alerts a crash left missing and queues deliveries Redis lost.
    const sweep = async () => {
      try {
        const { dispatched, requeued, gaveUp } = await sweepNotifications();
        if (dispatched || requeued || gaveUp) {
          log.info('Notifications swept', { dispatched, requeued, gaveUp });
        }
      } catch (err) {
        reportError('Notification sweep failed', err);
      }
    };
    await sweep();
    sweepTimer = setInterval(sweep, NOTIFICATION_SWEEP_EVERY_MS);
    sweepTimer.unref();

    // Hourly summaries for the charts. The first pass over an old database can take a while,
    // so it runs in the background instead of delaying startup.
    const rollup = async () => {
      try {
        const result = await runRollup();
        if (result.backfill) log.info('Hourly summaries built', { hours: result.hours, monitors: result.monitors });
      } catch (err) {
        reportError('Rollup failed', err);
      }
    };
    void rollup().then(async () => {
      if (!env.ENFORCE_LOG_RETENTION) return;
      try {
        log.info(await ensureLogRetention(logRetentionDays()));
      } catch (err) {
        reportError('Log retention not applied', err);
      }
    });
    rollupTimer = setInterval(rollup, ROLLUP_EVERY_MS);
    rollupTimer.unref();

    // The demo account, in the background: making its sample history takes a few seconds.
    const demo = async () => {
      try {
        const result = await maintainDemo();
        if (result === 'created' || result === 'removed') {
          log.info('Demo account changed', { result });
          await reconcile();
        }
      } catch (err) {
        reportError('Demo account not maintained', err);
      }
    };
    demoRun = demo();
    demoTimer = setInterval(() => (demoRun = demo()), DEMO_EVERY_MS);
    demoTimer.unref();
    log.info('Worker started', { concurrency: env.WORKER_CONCURRENCY });
  }

  if (env.RUN_API) {
    hub = new SseHub();
    setActiveSseHub(hub);
    const activeHub = hub;
    // A Redis problem must not stop the API: without the subscription the pages simply poll.
    liveBus
      .subscribe(
        (event) => activeHub.publish(event),
        () => activeHub.resyncAll()
      )
      .catch((err) => log.warn('Live updates unavailable', { err }));
    app.set('trust proxy', env.TRUST_PROXY);
    await new Promise<void>((resolve) => {
      server = app.listen(env.PORT, () => {
        log.info('Server running', { port: env.PORT });
        resolve();
      });
    });
  }

  let stopping: Promise<void> | undefined;
  return {
    stop() {
      stopping ??= (async () => {
        if (reconcileTimer) clearInterval(reconcileTimer);
        if (sweepTimer) clearInterval(sweepTimer);
        if (rollupTimer) clearInterval(rollupTimer);
        if (demoTimer) clearInterval(demoTimer);
        // Event streams stay open for as long as the browser likes, so they would hold up close().
        hub?.closeAll();
        if (server) {
          server.closeIdleConnections();
          await new Promise<void>((resolve) => server!.close(() => resolve()));
        }
        // close() waits for checks that are running right now to finish.
        await worker?.close();
        await pendingRollup()?.catch(() => {});
        await demoRun;
        await notificationWorker?.close();
        await queue.close();
        await notificationQueue.close();
        setActiveScheduler(null);
        setActiveNotificationQueue(null);
        setActiveLiveEventBus(null);
        setActiveSseHub(null);
        await liveBus.close();
        queueConnection.disconnect();
        workerConnection?.disconnect();
        await mongoose.disconnect();
      })();
      return stopping;
    },
  };
}
