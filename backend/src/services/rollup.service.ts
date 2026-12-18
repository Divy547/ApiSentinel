import { Types } from 'mongoose';
import { logRetentionDays } from '../config/retention.js';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { HourlySummaryModel, RESPONSE_EDGES_MS } from '../models/hourlySummary.model.js';
import { ROLLUP_STATE_ID, RollupStateModel } from '../models/rollupState.model.js';

export const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BULK_SIZE = 500;

export const floorHour = (date: Date | number) => Math.floor(new Date(date).getTime() / HOUR_MS) * HOUR_MS;

export interface LogSample {
  isUp: boolean;
  statusCode?: number | null;
  responseTime: number;
}

export interface SummaryFields {
  checks: number;
  failures: number;
  answered: number;
  sumResponseMs: number;
  maxResponseMs: number;
  p95ResponseMs: number;
  buckets: number[];
}

export const emptyBuckets = () => new Array<number>(RESPONSE_EDGES_MS.length + 1).fill(0);

export function bucketIndex(ms: number): number {
  const i = RESPONSE_EDGES_MS.findIndex((edge) => ms <= edge);
  return i === -1 ? RESPONSE_EDGES_MS.length : i;
}

/**
 * A value of the histogram at quantile `q`, found by interpolating inside the bucket it falls in.
 * Accurate to the width of a bucket, which is plenty for a chart. `maxMs` bounds the open last bucket.
 */
export function quantileFromBuckets(buckets: number[], q: number, maxMs: number): number | null {
  const total = buckets.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  const target = q * total;
  let seen = 0;
  for (let i = 0; i < buckets.length; i++) {
    const count = buckets[i]!;
    if (count > 0 && seen + count >= target) {
      const lower = i === 0 ? 0 : RESPONSE_EDGES_MS[i - 1]!;
      const upper = i < RESPONSE_EDGES_MS.length ? RESPONSE_EDGES_MS[i]! : Math.max(maxMs, lower);
      return Math.min(Math.round(lower + ((target - seen) / count) * (upper - lower)), Math.max(maxMs, 0));
    }
    seen += count;
  }
  return Math.round(maxMs);
}

/** The summary of one hour's checks. */
export function summarizeHour(samples: LogSample[]): SummaryFields {
  const times = samples.filter((s) => s.statusCode != null).map((s) => s.responseTime).sort((a, b) => a - b);
  const buckets = emptyBuckets();
  for (const t of times) buckets[bucketIndex(t)]!++;
  return {
    checks: samples.length,
    failures: samples.filter((s) => !s.isUp).length,
    answered: times.length,
    sumResponseMs: times.reduce((a, b) => a + b, 0),
    maxResponseMs: times.at(-1) ?? 0,
    // nearest-rank 95th percentile
    p95ResponseMs: times.length ? times[Math.ceil(0.95 * times.length) - 1]! : 0,
    buckets,
  };
}

async function writeSummaries(docs: { apiConfigId: Types.ObjectId; hour: Date; fields: SummaryFields }[]) {
  for (let i = 0; i < docs.length; i += BULK_SIZE) {
    const ops = docs.slice(i, i + BULK_SIZE).map((d) => ({
      replaceOne: {
        filter: { apiConfigId: d.apiConfigId, hour: d.hour },
        replacement: { apiConfigId: d.apiConfigId, hour: d.hour, ...d.fields },
        upsert: true,
      },
    }));
    try {
      await HourlySummaryModel.bulkWrite(ops, { ordered: false });
    } catch (err: any) {
      // Two workers upserting the same new hour: the other one wrote the same numbers.
      const errors: { code?: number }[] = err?.writeErrors?.map((e: any) => e.err ?? e) ?? [];
      if (!(errors.length > 0 && errors.every((e) => e.code === 11000))) throw err;
    }
  }
}

/** Works out the summaries of one monitor for every hour in [from, to) from its raw logs, replacing any that exist. */
export async function rollupMonitor(configId: Types.ObjectId, from: Date, to: Date): Promise<number> {
  const cursor = ApiMonitorLogModel.find({ apiConfigId: configId, checkedAt: { $gte: from, $lt: to } })
    .select('isUp statusCode responseTime checkedAt')
    .sort({ checkedAt: 1 })
    .lean()
    .cursor();

  const pending: { apiConfigId: Types.ObjectId; hour: Date; fields: SummaryFields }[] = [];
  let currentHour = -1;
  let samples: LogSample[] = [];
  let written = 0;
  const flush = async (force = false) => {
    if (samples.length > 0) {
      pending.push({ apiConfigId: configId, hour: new Date(currentHour), fields: summarizeHour(samples) });
      samples = [];
    }
    if (pending.length >= BULK_SIZE || (force && pending.length > 0)) {
      written += pending.length;
      await writeSummaries(pending.splice(0));
    }
  };

  for await (const log of cursor) {
    const hour = floorHour(log.checkedAt);
    if (hour !== currentHour) {
      await flush();
      currentHour = hour;
    }
    samples.push(log);
  }
  await flush(true);
  return written;
}

export interface RollupResult {
  monitors: number;
  hours: number;
  backfill: boolean;
}

let running: Promise<RollupResult> | null = null;

/** The rollup in progress, if any. Shutdown waits for it. */
export const pendingRollup = () => running;

/**
 * Brings the summaries up to date. The first run summarises every log there is (the
 * backfill); after that it recomputes the current hour and the one before it, plus any hours
 * missed while no worker ran. Every hour is recomputed from the logs, never incremented, so
 * running it twice, or on two workers at once, gives the same numbers.
 */
export function runRollup(now = new Date()): Promise<RollupResult> {
  // One at a time in this process: a slow backfill must not be started again by the timer.
  running ??= doRollup(now).finally(() => {
    running = null;
  });
  return running;
}

async function doRollup(now: Date): Promise<RollupResult> {
  const currentHour = floorHour(now);
  const state = await RollupStateModel.findById(ROLLUP_STATE_ID).lean();

  let from: number;
  if (!state) {
    // Backfill: everything, starting with the oldest log.
    const oldest = await ApiMonitorLogModel.findOne({}).sort({ checkedAt: 1 }).select('checkedAt').lean();
    from = oldest ? floorHour(oldest.checkedAt) : currentHour;
  } else {
    // After downtime, catch up from where we stopped, but never reach into hours whose raw
    // logs may already have expired: recomputing those would overwrite a good summary with a partial one.
    const oldestSafe = floorHour(now.getTime() - (logRetentionDays() - 1) * DAY_MS);
    from = Math.max(Math.min(state.completedThrough.getTime(), currentHour - HOUR_MS), oldestSafe);
  }

  const monitors = await ApiConfigModel.find({}).select('_id').lean();
  let hours = 0;
  for (const monitor of monitors) {
    hours += await rollupMonitor(monitor._id, new Date(from), new Date(currentHour + HOUR_MS));
  }

  await RollupStateModel.updateOne(
    { _id: ROLLUP_STATE_ID },
    {
      $set: { completedThrough: new Date(currentHour), updatedAt: new Date() },
      // The first pass has covered every existing log, which is what raw log expiry waits for.
      ...(state?.backfilledAt ? {} : { $currentDate: { backfilledAt: true } }),
    },
    { upsert: true }
  );
  return { monitors: monitors.length, hours, backfill: !state };
}
