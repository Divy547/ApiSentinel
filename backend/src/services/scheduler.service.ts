import type { Queue } from 'bullmq';
import { DEFAULT_INTERVAL_MIN, ApiConfigModel } from '../models/apiConfig.models.js';
import { CHECK_JOB_OPTIONS } from '../queue/monitorQueue.js';
import type { CheckJobData } from '../queue/monitorQueue.js';

const SCHEDULER_PREFIX = 'monitor:';
const MINUTE_MS = 60_000;
const REDIS_CALL_TIMEOUT_MS = 3000;

export const schedulerId = (configId: string) => `${SCHEDULER_PREFIX}${configId}`;

interface ScheduleSource {
  _id: unknown;
  intervalMin?: number | null;
  paused?: boolean | null;
}

/**
 * Keeps one repeating BullMQ job per active monitor. MongoDB is the source of truth:
 * everything here can be rebuilt from it, so losing Redis loses no monitors.
 */
export class MonitorScheduler {
  /** minuteMs is only changed in tests, to make a "minute" short. */
  constructor(
    private readonly queue: Queue<CheckJobData>,
    private readonly minuteMs = MINUTE_MS
  ) {}

  private everyMs(config: ScheduleSource) {
    return (config.intervalMin || DEFAULT_INTERVAL_MIN) * this.minuteMs;
  }

  async upsert(config: ScheduleSource): Promise<void> {
    const configId = String(config._id);
    if (config.paused) return this.remove(configId);
    await this.queue.upsertJobScheduler(
      schedulerId(configId),
      { every: this.everyMs(config) },
      { name: 'check', data: { configId }, opts: { ...CHECK_JOB_OPTIONS } }
    );
  }

  async remove(configId: string): Promise<void> {
    await this.queue.removeJobScheduler(schedulerId(configId));
  }

  /**
   * Makes Redis match MongoDB: adds missing schedules, fixes changed intervals, and
   * removes schedules for monitors that are gone or paused. Existing correct schedules
   * are left alone, so running this often does not shift check times.
   */
  async reconcile(): Promise<{ added: number; removed: number }> {
    const active = await ApiConfigModel.find({ paused: { $ne: true } }).select('_id intervalMin').lean();
    const existing = new Map(
      (await this.queue.getJobSchedulers(0, -1)).map((s) => [s.key, s.every ?? null])
    );

    let added = 0;
    const wanted = new Set<string>();
    for (const config of active) {
      const key = schedulerId(String(config._id));
      wanted.add(key);
      if (existing.get(key) !== this.everyMs(config)) {
        await this.upsert(config);
        added++;
      }
    }

    let removed = 0;
    for (const key of existing.keys()) {
      if (key.startsWith(SCHEDULER_PREFIX) && !wanted.has(key)) {
        await this.queue.removeJobScheduler(key);
        removed++;
      }
    }
    return { added, removed };
  }
}

// The scheduler the controllers use. It is unset when no queue is configured (for
// example in tests that do not need Redis), and then syncing does nothing.
let active: MonitorScheduler | null = null;

export function setActiveScheduler(scheduler: MonitorScheduler | null) {
  active = scheduler;
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REDIS_CALL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Applies a monitor change to the schedule. A Redis problem must not fail the request: the
 * change is already saved in MongoDB, and the worker's periodic reconcile repairs the schedule.
 */
export async function syncMonitorSchedule(config: ScheduleSource): Promise<void> {
  if (!active) return;
  try {
    await withTimeout(active.upsert(config));
  } catch (err) {
    console.warn('Could not update the check schedule; the worker will repair it:', err instanceof Error ? err.message : err);
  }
}

export async function removeMonitorSchedule(configId: string): Promise<void> {
  if (!active) return;
  try {
    await withTimeout(active.remove(configId));
  } catch (err) {
    console.warn('Could not remove the check schedule; the worker will repair it:', err instanceof Error ? err.message : err);
  }
}
