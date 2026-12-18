import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { checkMonitor } from '../services/apiMonitor.service.js';
import { MONITOR_QUEUE, slotFromJobId } from './monitorQueue.js';
import type { CheckJobData } from './monitorQueue.js';

export interface WorkerOptions {
  connection: Redis;
  prefix: string;
  concurrency: number;
}

export function createMonitorWorker({ connection, prefix, concurrency }: WorkerOptions): Worker<CheckJobData> {
  const worker = new Worker<CheckJobData>(
    MONITOR_QUEUE,
    async (job) => {
      const outcome = await checkMonitor(job.data.configId, slotFromJobId(job.id));
      return outcome;
    },
    {
      connection,
      prefix,
      concurrency,
      // A check lasts at most about 30 seconds. If a worker dies, its job is retaken after this.
      lockDuration: 60_000,
    }
  );

  worker.on('failed', (job, err) => {
    console.error(`Check job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
  });
  worker.on('error', (err) => console.error('Worker error:', err.message));
  return worker;
}
