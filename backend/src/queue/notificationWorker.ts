import { Worker } from 'bullmq';
import { log } from '../utils/logger.js';
import type { Redis } from 'ioredis';
import { processDelivery } from '../services/notification.service.js';
import { NOTIFICATION_QUEUE } from './notificationQueue.js';
import type { NotificationJobData } from './notificationQueue.js';

export interface NotificationWorkerOptions {
  connection: Redis;
  prefix: string;
  concurrency?: number;
}

export function createNotificationWorker({ connection, prefix, concurrency = 5 }: NotificationWorkerOptions): Worker<NotificationJobData> {
  const worker = new Worker<NotificationJobData>(
    NOTIFICATION_QUEUE,
    async (job) => {
      // attemptsMade counts the attempts before this one.
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      return processDelivery(job.data.deliveryId, { lastAttempt });
    },
    { connection, prefix, concurrency, lockDuration: 60_000 }
  );
  worker.on('failed', (job, err) => {
    log.warn('Notification failed, will retry', { deliveryId: job?.data.deliveryId, attempt: job?.attemptsMade, err });
  });
  worker.on('error', (err) => log.warn('Notification worker error', { err }));
  return worker;
}
