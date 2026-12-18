import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import mongoose from 'mongoose';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { HourlySummaryModel } from '../models/hourlySummary.model.js';
import { ROLLUP_STATE_ID, RollupStateModel } from '../models/rollupState.model.js';
import { logRetentionDays } from '../config/retention.js';
import { floorHour } from './rollup.service.js';

export const RAW_LOG_TTL_INDEX = 'checkedAt_ttl';
const DAY_MS = 24 * 60 * 60 * 1000;

export class RetentionError extends Error {}

export interface RetentionReport {
  days: number;
  /** Logs older than this are what expiry deletes. */
  cutoff: Date;
  /** Raw logs older than the cutoff, which expiry would delete. */
  expiring: number;
  /** Monitors whose summaries are missing checks that expiry would delete: must be empty. */
  uncovered: { apiConfigId: string; logs: number; summarized: number }[];
  indexState: 'missing' | 'present' | 'different';
}

async function currentIndexSeconds(): Promise<number | null | undefined> {
  const indexes = await ApiMonitorLogModel.collection.indexes().catch(() => []);
  const found = indexes.find((i) => i.name === RAW_LOG_TTL_INDEX);
  return found ? (found.expireAfterSeconds ?? null) : undefined;
}

/**
 * Looks at whether raw log expiry could start without losing any history: the summaries
 * must have been built, and for every monitor they must account for every log that is old
 * enough to be deleted. Changes nothing.
 */
export async function checkRetention(days = logRetentionDays(), now = new Date()): Promise<RetentionReport> {
  const state = await RollupStateModel.findById(ROLLUP_STATE_ID).lean();
  if (!state?.backfilledAt) {
    throw new RetentionError('The hourly summaries have not been built yet. Start the worker once and let it finish, then try again.');
  }
  const cutoff = new Date(floorHour(now.getTime() - days * DAY_MS));

  const [logs, summaries, seconds] = await Promise.all([
    ApiMonitorLogModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { checkedAt: { $lt: cutoff } } },
      { $group: { _id: '$apiConfigId', n: { $sum: 1 } } },
    ]),
    HourlySummaryModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { hour: { $lt: cutoff } } },
      { $group: { _id: '$apiConfigId', n: { $sum: '$checks' } } },
    ]),
    currentIndexSeconds(),
  ]);

  const summarized = new Map(summaries.map((s) => [String(s._id), s.n]));
  const uncovered = logs
    .filter((l) => (summarized.get(String(l._id)) ?? 0) < l.n)
    .map((l) => ({ apiConfigId: String(l._id), logs: l.n, summarized: summarized.get(String(l._id)) ?? 0 }));

  return {
    days,
    cutoff,
    expiring: logs.reduce((a, l) => a + l.n, 0),
    uncovered,
    indexState: seconds === undefined ? 'missing' : seconds === days * 86400 ? 'present' : 'different',
  };
}

async function writeBackup(file: string, cutoff: Date): Promise<number> {
  // 'wx': an existing backup is never overwritten.
  const out = createWriteStream(file, { flags: 'wx' });
  await once(out, 'open');
  let n = 0;
  for await (const log of ApiMonitorLogModel.find({ checkedAt: { $lt: cutoff } }).lean().cursor()) {
    if (!out.write(`${JSON.stringify(log)}\n`)) await once(out, 'drain');
    n++;
  }
  out.end();
  await once(out, 'finish');
  return n;
}

async function setTtlIndex(days: number): Promise<'created' | 'updated' | 'unchanged'> {
  const seconds = days * 86400;
  const existing = await currentIndexSeconds();
  if (existing === seconds) return 'unchanged';
  if (existing !== undefined) {
    await mongoose.connection.db!.command({ collMod: ApiMonitorLogModel.collection.name, index: { name: RAW_LOG_TTL_INDEX, expireAfterSeconds: seconds } });
    return 'updated';
  }
  await ApiMonitorLogModel.collection.createIndex({ checkedAt: 1 }, { name: RAW_LOG_TTL_INDEX, expireAfterSeconds: seconds });
  return 'created';
}

export interface EnableOptions {
  days?: number;
  /** Where to save the logs that are about to expire. Required when there are any. */
  backupFile?: string;
  now?: Date;
}

/**
 * Turns on raw log expiry: logs older than `days` are deleted by MongoDB from then on. It
 * refuses unless every log that would go is already counted in the summaries, and, when
 * old logs exist, unless they were first written to a backup file. Used by the migration script.
 */
export async function enableLogRetention(options: EnableOptions = {}): Promise<RetentionReport & { backedUp: number; index: string }> {
  const days = options.days ?? logRetentionDays();
  const report = await checkRetention(days, options.now);
  if (report.uncovered.length > 0) {
    throw new RetentionError(`Some logs that would expire are not in the summaries yet (${report.uncovered.length} monitors). Let the worker run, then try again.`);
  }
  let backedUp = 0;
  if (report.expiring > 0) {
    if (!options.backupFile) throw new RetentionError(`${report.expiring} logs would be deleted at once. Give a backup file first.`);
    backedUp = await writeBackup(options.backupFile, report.cutoff);
  }
  return { ...report, backedUp, index: await setTtlIndex(days) };
}

/**
 * The server's own, cautious path (ENFORCE_LOG_RETENTION=true): makes sure the expiry index
 * exists, but only when that deletes nothing that is already there. A database with a backlog
 * of old logs must go through enableLogRetention, with a backup.
 */
export async function ensureLogRetention(days = logRetentionDays(), now = new Date()): Promise<string> {
  const report = await checkRetention(days, now);
  if (report.indexState === 'present') return 'Raw log expiry is on';
  if (report.expiring > 0) {
    return `Raw log expiry is NOT on: ${report.expiring} logs older than ${days} days exist. Run "bun run migrate:enable-retention" to back them up and turn it on.`;
  }
  return `Raw log expiry ${await setTtlIndex(days)} (${days} days)`;
}
