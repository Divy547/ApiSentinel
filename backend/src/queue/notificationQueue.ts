import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const NOTIFICATION_QUEUE = 'notifications';

export interface NotificationJobData {
  deliveryId: string;
}

/** Sends alerts and account emails. Kept apart from the check queue, so a slow provider never delays a check. */
// Six tries over about 8 minutes (15 s, 30 s, 60 s, 2 min, 4 min between them).
export const DELIVERY_ATTEMPTS = 6;
export const DELIVERY_BACKOFF_MS = 15_000;

/** `backoffMs` is only changed in tests, to make the waits between tries short. */
export function createNotificationQueue(
  connection: Redis,
  prefix: string,
  backoffMs = DELIVERY_BACKOFF_MS
): Queue<NotificationJobData> {
  return new Queue<NotificationJobData>(NOTIFICATION_QUEUE, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: DELIVERY_ATTEMPTS,
      backoff: { type: 'exponential', delay: backoffMs },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 200 },
    },
  });
}
