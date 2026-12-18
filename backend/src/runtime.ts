import type { Server } from 'node:http';
import mongoose from 'mongoose';
import app from './app.js';
import type { Env } from './config/env.js';
import { connectMongo } from './db/mongo.js';
import { createMonitorQueue, createRedisConnection } from './queue/monitorQueue.js';
import { createMonitorWorker } from './queue/worker.js';
import { createNotificationQueue } from './queue/notificationQueue.js';
import { createNotificationWorker } from './queue/notificationWorker.js';
import { setActiveNotificationQueue, sweepNotifications } from './services/notification.service.js';
import { MonitorScheduler, setActiveScheduler } from './services/scheduler.service.js';

const RECONCILE_EVERY_MS = 5 * 60 * 1000;
const NOTIFICATION_SWEEP_EVERY_MS = 60 * 1000;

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
  queueConnection.on('error', (err) => console.error('Redis error:', err.message));
  const queue = createMonitorQueue(queueConnection, env.QUEUE_PREFIX);
  const scheduler = new MonitorScheduler(queue);
  setActiveScheduler(scheduler);
  // Alerts have a queue of their own, so a slow email provider never delays a check.
  const notificationQueue = createNotificationQueue(queueConnection, env.QUEUE_PREFIX);
  setActiveNotificationQueue(notificationQueue);

  let server: Server | undefined;
  let worker: ReturnType<typeof createMonitorWorker> | undefined;
  let workerConnection: ReturnType<typeof createRedisConnection> | undefined;
  let notificationWorker: ReturnType<typeof createNotificationWorker> | undefined;
  let reconcileTimer: NodeJS.Timeout | undefined;
  let sweepTimer: NodeJS.Timeout | undefined;

  if (env.RUN_WORKER) {
    workerConnection = createRedisConnection(env.REDIS_URL);
    workerConnection.on('error', (err) => console.error('Redis error:', err.message));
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
        if (added || removed) console.log(`Schedules reconciled: ${added} added or fixed, ${removed} removed`);
      } catch (err) {
        console.error('Schedule reconcile failed:', err instanceof Error ? err.message : err);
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
          console.log(`Notifications swept: ${dispatched} incidents, ${requeued} re-queued, ${gaveUp} given up`);
        }
      } catch (err) {
        console.error('Notification sweep failed:', err instanceof Error ? err.message : err);
      }
    };
    await sweep();
    sweepTimer = setInterval(sweep, NOTIFICATION_SWEEP_EVERY_MS);
    sweepTimer.unref();
    console.log(`Worker started (concurrency ${env.WORKER_CONCURRENCY})`);
  }

  if (env.RUN_API) {
    app.set('trust proxy', env.TRUST_PROXY);
    await new Promise<void>((resolve) => {
      server = app.listen(env.PORT, () => {
        console.log(`Server running at http://localhost:${env.PORT}`);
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
        if (server) {
          server.closeIdleConnections();
          await new Promise<void>((resolve) => server!.close(() => resolve()));
        }
        // close() waits for checks that are running right now to finish.
        await worker?.close();
        await notificationWorker?.close();
        await queue.close();
        await notificationQueue.close();
        setActiveScheduler(null);
        setActiveNotificationQueue(null);
        queueConnection.disconnect();
        workerConnection?.disconnect();
        await mongoose.disconnect();
      })();
      return stopping;
    },
  };
}
