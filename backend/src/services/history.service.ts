import { Types } from 'mongoose';
import { HourlySummaryModel } from '../models/hourlySummary.model.js';
import { emptyBuckets, floorHour, HOUR_MS, quantileFromBuckets } from './rollup.service.js';

export const RANGES = {
  '24h': { ms: 24 * HOUR_MS, resolution: 'hour' },
  '7d': { ms: 7 * 24 * HOUR_MS, resolution: 'hour' },
  '30d': { ms: 30 * 24 * HOUR_MS, resolution: 'day' },
} as const;
export type RangeName = keyof typeof RANGES;
export const isRangeName = (value: unknown): value is RangeName =>
  typeof value === 'string' && Object.hasOwn(RANGES, value);

const DAY_MS = 24 * HOUR_MS;

interface SummaryLike {
  apiConfigId?: Types.ObjectId;
  hour: Date;
  checks: number;
  failures: number;
  answered: number;
  sumResponseMs: number;
  maxResponseMs: number;
  p95ResponseMs: number;
  buckets: number[];
}

export interface Stats {
  checks: number;
  failures: number;
  /** Share of checks that were up, in percent with 3 decimals; null when there were no checks. */
  uptimePct: number | null;
  /** Over the checks that got an answer; null when none did. */
  avgResponseMs: number | null;
  p95ResponseMs: number | null;
  maxResponseMs: number | null;
}

/** A running total of summaries, which can be turned into figures at any point. */
class Accumulator {
  checks = 0;
  failures = 0;
  answered = 0;
  sumResponseMs = 0;
  maxResponseMs = 0;
  buckets = emptyBuckets();
  /** Set only while exactly one summary has been added: its own exact p95 is better than the histogram's. */
  private single: number | null = null;
  private count = 0;

  add(s: SummaryLike) {
    this.checks += s.checks;
    this.failures += s.failures;
    this.answered += s.answered;
    this.sumResponseMs += s.sumResponseMs;
    this.maxResponseMs = Math.max(this.maxResponseMs, s.maxResponseMs);
    s.buckets.forEach((n, i) => (this.buckets[i] = (this.buckets[i] ?? 0) + n));
    this.count++;
    this.single = this.count === 1 ? s.p95ResponseMs : null;
  }

  stats(): Stats {
    return {
      checks: this.checks,
      failures: this.failures,
      uptimePct: this.checks ? Math.round(((this.checks - this.failures) / this.checks) * 100_000) / 1000 : null,
      avgResponseMs: this.answered ? Math.round(this.sumResponseMs / this.answered) : null,
      p95ResponseMs: this.answered ? (this.single ?? quantileFromBuckets(this.buckets, 0.95, this.maxResponseMs)) : null,
      maxResponseMs: this.answered ? this.maxResponseMs : null,
    };
  }
}

export interface HistoryPoint extends Stats {
  /** Start of the hour or day (UTC), ISO. */
  at: string;
}

function window(range: RangeName, now: Date) {
  const { ms, resolution } = RANGES[range];
  const to = now.getTime();
  // Whole hours (or days), so the first point is not a sliver and day points line up with UTC days.
  const from = resolution === 'day' ? Math.floor((to - ms) / DAY_MS) * DAY_MS : floorHour(to - ms);
  return { from: new Date(from), to: new Date(to), resolution };
}

function toPoints(summaries: SummaryLike[], resolution: 'hour' | 'day'): HistoryPoint[] {
  const size = resolution === 'day' ? DAY_MS : HOUR_MS;
  const groups = new Map<number, Accumulator>();
  for (const s of summaries) {
    const key = Math.floor(s.hour.getTime() / size) * size;
    let acc = groups.get(key);
    if (!acc) groups.set(key, (acc = new Accumulator()));
    acc.add(s);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, acc]) => ({ at: new Date(key).toISOString(), ...acc.stats() }));
}

export interface MonitorHistory {
  range: RangeName;
  from: string;
  to: string;
  resolution: 'hour' | 'day';
  totals: Stats;
  points: HistoryPoint[];
}

/** Uptime and response times of one monitor over a range, read from the hourly summaries. */
export async function monitorHistory(configId: Types.ObjectId, range: RangeName, now = new Date()): Promise<MonitorHistory> {
  const { from, to, resolution } = window(range, now);
  const summaries = await HourlySummaryModel.find({ apiConfigId: configId, hour: { $gte: from } })
    .sort({ hour: 1 })
    .lean<SummaryLike[]>();
  const total = new Accumulator();
  summaries.forEach((s) => total.add(s));
  return {
    range,
    from: from.toISOString(),
    to: to.toISOString(),
    resolution,
    totals: total.stats(),
    points: toPoints(summaries, resolution),
  };
}

export interface Overview {
  range: RangeName;
  from: string;
  to: string;
  resolution: 'hour' | 'day';
  /** All the monitors together */
  totals: Stats;
  monitors: ({ apiConfigId: string } & Stats)[];
  /** All the monitors together, over time */
  points: HistoryPoint[];
}

/** The same figures for every monitor an account has, and for all of them together. */
export async function overview(configIds: Types.ObjectId[], range: RangeName, now = new Date()): Promise<Overview> {
  const { from, to, resolution } = window(range, now);
  const summaries = configIds.length
    ? await HourlySummaryModel.find({ apiConfigId: { $in: configIds }, hour: { $gte: from } }).sort({ hour: 1 }).lean<SummaryLike[]>()
    : [];

  const total = new Accumulator();
  const perMonitor = new Map<string, Accumulator>();
  // Across monitors, one point per hour has to combine several summaries: group first.
  const byTime = new Map<number, Accumulator>();
  const size = resolution === 'day' ? DAY_MS : HOUR_MS;

  for (const s of summaries) {
    total.add(s);
    const id = String(s.apiConfigId);
    let m = perMonitor.get(id);
    if (!m) perMonitor.set(id, (m = new Accumulator()));
    m.add(s);

    const key = Math.floor(s.hour.getTime() / size) * size;
    let t = byTime.get(key);
    if (!t) byTime.set(key, (t = new Accumulator()));
    t.add(s);
  }

  return {
    range,
    from: from.toISOString(),
    to: to.toISOString(),
    resolution,
    totals: total.stats(),
    monitors: configIds.map((id) => ({ apiConfigId: String(id), ...(perMonitor.get(String(id)) ?? new Accumulator()).stats() })),
    points: [...byTime.entries()].sort(([a], [b]) => a - b).map(([key, acc]) => ({ at: new Date(key).toISOString(), ...acc.stats() })),
  };
}
