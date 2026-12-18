import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const MONITOR_QUEUE = 'monitor-checks';

export interface CheckJobData {
  configId: string;
}

// BullMQ requires maxRetriesPerRequest: null on the connection a Worker uses.
export function createRedisConnection(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function createMonitorQueue(connection: Redis, prefix: string): Queue<CheckJobData> {
  return new Queue<CheckJobData>(MONITOR_QUEUE, { connection, prefix });
}

/** Options for each check job. Only unexpected errors (not HTTP failures) are retried. */
export const CHECK_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { count: 50 },
  removeOnFail: { count: 200 },
} as const;

/** The slot a repeating job was scheduled for, taken from its id: repeat:<scheduler>:<millis>. */
export function slotFromJobId(jobId: string | undefined): Date | undefined {
  const millis = Number(jobId?.split(':').at(-1));
  return Number.isFinite(millis) && millis > 0 ? new Date(millis) : undefined;
}
