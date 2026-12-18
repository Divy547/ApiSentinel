import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { HourlySummaryModel, RESPONSE_EDGES_MS } from '../src/models/hourlySummary.model.js';
import { ROLLUP_STATE_ID, RollupStateModel } from '../src/models/rollupState.model.js';
import {
  bucketIndex,
  emptyBuckets,
  floorHour,
  HOUR_MS,
  quantileFromBuckets,
  rollupMonitor,
  runRollup,
  summarizeHour,
} from '../src/services/rollup.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

beforeAll(() => connectTestDb('rollup'));
afterAll(disconnectTestDb);
beforeEach(clearTestDb);

const NOW = new Date(Date.UTC(2026, 5, 15, 12, 30, 0)); // mid-hour, so "the current hour" is partly over
const makeConfig = () => ApiConfigModel.create({ userId: new Types.ObjectId(), name: 'api', method: 'GET', url: 'https://example.com' });
const at = (hoursAgo: number, minute = 0) => new Date(floorHour(NOW) - hoursAgo * HOUR_MS + minute * 60_000);

const log = (configId: Types.ObjectId, when: Date, over: Partial<{ isUp: boolean; statusCode: number | null; responseTime: number }> = {}) => ({
  apiConfigId: configId,
  isUp: true,
  statusCode: 200,
  responseTime: 100,
  checkedAt: when,
  ...over,
});

describe('summarizeHour', () => {
  it('counts checks and failures, and averages only checks that got an answer', () => {
    const s = summarizeHour([
      { isUp: true, statusCode: 200, responseTime: 100 },
      { isUp: true, statusCode: 200, responseTime: 300 },
      { isUp: false, statusCode: 503, responseTime: 200 },
      // A timeout: down, and its 10 seconds say nothing about how fast the API answers
      { isUp: false, statusCode: null, responseTime: 10_000 },
    ]);
    expect(s).toMatchObject({ checks: 4, failures: 2, answered: 3, sumResponseMs: 600, maxResponseMs: 300 });
    expect(s.buckets.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('takes the nearest-rank 95th percentile', () => {
    const samples = Array.from({ length: 100 }, (_, i) => ({ isUp: true, statusCode: 200, responseTime: i + 1 }));
    expect(summarizeHour(samples).p95ResponseMs).toBe(95);
    expect(summarizeHour([{ isUp: true, statusCode: 200, responseTime: 42 }]).p95ResponseMs).toBe(42);
  });

  it('copes with an hour in which nothing answered', () => {
    const s = summarizeHour([{ isUp: false, statusCode: null, responseTime: 10_000 }]);
    expect(s).toMatchObject({ checks: 1, failures: 1, answered: 0, maxResponseMs: 0, p95ResponseMs: 0 });
  });
});

describe('response time histogram', () => {
  it('puts a time in the bucket whose upper edge it does not pass', () => {
    expect(bucketIndex(0)).toBe(0);
    expect(bucketIndex(50)).toBe(0);
    expect(bucketIndex(51)).toBe(1);
    expect(bucketIndex(10_000)).toBe(RESPONSE_EDGES_MS.length - 1);
    expect(bucketIndex(10_001)).toBe(RESPONSE_EDGES_MS.length);
  });

  it('finds a percentile to within the width of a bucket', () => {
    const times = Array.from({ length: 1000 }, (_, i) => 20 + ((i * 37) % 1500)); // spread over 20-1520 ms
    const buckets = emptyBuckets();
    times.forEach((t) => buckets[bucketIndex(t)]!++);
    const exact = [...times].sort((a, b) => a - b)[Math.ceil(0.95 * times.length) - 1]!;
    const estimate = quantileFromBuckets(buckets, 0.95, Math.max(...times))!;
    expect(Math.abs(estimate - exact)).toBeLessThan(250); // the 1000-1500 bucket is 500 wide
  });

  it('never reports more than the slowest check, and nothing for an empty histogram', () => {
    const buckets = emptyBuckets();
    buckets[bucketIndex(12_000)]!++;
    expect(quantileFromBuckets(buckets, 0.95, 12_000)).toBeLessThanOrEqual(12_000);
    expect(quantileFromBuckets(emptyBuckets(), 0.95, 0)).toBeNull();
  });
});

describe('runRollup', () => {
  it('builds a summary for every hour of existing logs on the first run', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.insertMany([
      log(c._id, at(50, 5), { responseTime: 100 }),
      log(c._id, at(50, 35), { responseTime: 300 }),
      log(c._id, at(3, 10), { isUp: false, statusCode: 503, responseTime: 200 }),
      log(c._id, at(0, 5)),
    ]);

    const result = await runRollup(NOW);
    expect(result).toMatchObject({ monitors: 1, hours: 3, backfill: true });

    const summaries = await HourlySummaryModel.find({ apiConfigId: c._id }).sort({ hour: 1 }).lean();
    expect(summaries.map((s) => [s.hour.toISOString(), s.checks, s.failures])).toEqual([
      [at(50).toISOString(), 2, 0],
      [at(3).toISOString(), 1, 1],
      [at(0).toISOString(), 1, 0],
    ]);
    expect(summaries[0]).toMatchObject({ sumResponseMs: 400, maxResponseMs: 300, answered: 2 });

    const state = await RollupStateModel.findById(ROLLUP_STATE_ID).lean();
    expect(state!.backfilledAt).toBeInstanceOf(Date);
    expect(state!.completedThrough.toISOString()).toBe(at(0).toISOString());
  });

  it('gives the same numbers when run again, however many times', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.insertMany([log(c._id, at(2, 5)), log(c._id, at(1, 5)), log(c._id, at(0, 5))]);
    await runRollup(NOW);
    const first = await HourlySummaryModel.find({}).sort({ hour: 1 }).lean();
    await runRollup(NOW);
    await runRollup(NOW);
    const again = await HourlySummaryModel.find({}).sort({ hour: 1 }).lean();
    expect(again).toEqual(first);
  });

  it('is not thrown off by two workers summarising the same hours at once', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.insertMany(Array.from({ length: 30 }, (_, i) => log(c._id, at(i % 5, i))));
    // Separate processes do not share the in-process guard, so call the per-monitor step directly.
    const span = [at(5), new Date(floorHour(NOW) + HOUR_MS)] as const;
    await Promise.all([rollupMonitor(c._id, ...span), rollupMonitor(c._id, ...span), rollupMonitor(c._id, ...span)]);
    const total = (await HourlySummaryModel.find({}).lean()).reduce((n, s) => n + s.checks, 0);
    expect(total).toBe(30);
    expect(await HourlySummaryModel.countDocuments({})).toBe(5);
  });

  it('updates the current hour as more checks arrive, replacing rather than adding', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.create(log(c._id, at(0, 1)));
    await runRollup(NOW);
    await ApiMonitorLogModel.create(log(c._id, at(0, 2), { isUp: false, statusCode: 500 }));
    await runRollup(new Date(NOW.getTime() + 60_000));

    const [s] = await HourlySummaryModel.find({ apiConfigId: c._id }).lean();
    expect(s).toMatchObject({ checks: 2, failures: 1 });
  });

  it('picks up a check that was saved just after its hour ended', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.create(log(c._id, at(1, 59)));
    await runRollup(new Date(at(0).getTime() + 10_000));
    await ApiMonitorLogModel.create(log(c._id, at(1, 59)));
    await runRollup(new Date(at(0).getTime() + 120_000));
    expect((await HourlySummaryModel.findOne({ apiConfigId: c._id, hour: at(1) }).lean())!.checks).toBe(2);
  });

  it('catches up on hours missed while no worker was running', async () => {
    const c = await makeConfig();
    await ApiMonitorLogModel.insertMany([log(c._id, at(5, 1)), log(c._id, at(4, 1)), log(c._id, at(0, 1))]);
    await RollupStateModel.create({ _id: ROLLUP_STATE_ID, completedThrough: at(6), backfilledAt: at(100) });

    await runRollup(NOW);
    expect((await HourlySummaryModel.find({}).sort({ hour: 1 }).lean()).map((s) => s.hour.toISOString())).toEqual([
      at(5).toISOString(),
      at(4).toISOString(),
      at(0).toISOString(),
    ]);
  });

  it('never overwrites a summary with a partial one once the raw logs have started to expire', async () => {
    const c = await makeConfig();
    const old = at(24 * 20);
    await HourlySummaryModel.create({
      apiConfigId: c._id, hour: old, checks: 60, failures: 1, answered: 59, sumResponseMs: 5900,
      maxResponseMs: 400, p95ResponseMs: 150, buckets: emptyBuckets(),
    });
    // Down for three weeks: the worker would want to start from there, but those logs are gone.
    await RollupStateModel.create({ _id: ROLLUP_STATE_ID, completedThrough: old, backfilledAt: old });
    await ApiMonitorLogModel.create(log(c._id, at(0, 1)));

    await runRollup(NOW);
    expect((await HourlySummaryModel.findOne({ apiConfigId: c._id, hour: old }).lean())!.checks).toBe(60);
  });

  it('does nothing, and does not fail, with no monitors or no logs', async () => {
    expect(await runRollup(NOW)).toMatchObject({ monitors: 0, hours: 0 });
    await makeConfig();
    expect(await runRollup(NOW)).toMatchObject({ monitors: 1, hours: 0 });
  });

  it('keeps monitors apart', async () => {
    const a = await makeConfig();
    const b = await makeConfig();
    await ApiMonitorLogModel.insertMany([log(a._id, at(1, 1)), log(a._id, at(1, 2)), log(b._id, at(1, 3), { isUp: false, statusCode: 500 })]);
    await runRollup(NOW);
    expect(await HourlySummaryModel.findOne({ apiConfigId: a._id }).lean()).toMatchObject({ checks: 2, failures: 0 });
    expect(await HourlySummaryModel.findOne({ apiConfigId: b._id }).lean()).toMatchObject({ checks: 1, failures: 1 });
  });
});
