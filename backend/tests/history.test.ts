import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { HourlySummaryModel } from '../src/models/hourlySummary.model.js';
import { RollupStateModel } from '../src/models/rollupState.model.js';
import { floorHour, HOUR_MS, runRollup } from '../src/services/rollup.service.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await connectTestDb('history');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
});

const now = () => Date.now();
const hoursAgo = (h: number, minute = 0) => new Date(floorHour(now()) - h * HOUR_MS + minute * 60_000);
const monitorFor = (user: TestUser, name = 'api') =>
  ApiConfigModel.create({ userId: user.id, name, method: 'GET', url: 'https://example.com' });

async function seed(configId: Types.ObjectId, rows: { h: number; minute?: number; isUp?: boolean; ms?: number; answered?: boolean }[]) {
  await ApiMonitorLogModel.insertMany(
    rows.map((r) => ({
      apiConfigId: configId,
      isUp: r.isUp ?? true,
      statusCode: r.answered === false ? null : r.isUp === false ? 503 : 200,
      responseTime: r.ms ?? 100,
      checkedAt: hoursAgo(r.h, r.minute ?? 1),
    }))
  );
  // Seeds can be older than the hours a routine run looks at, so build the summaries from scratch.
  await RollupStateModel.deleteMany({});
  await runRollup();
}

describe('GET /api/stats/monitors/:id', () => {
  it('reports uptime and response times for a monitor, hour by hour', async () => {
    const c = await monitorFor(alice);
    await seed(c._id, [
      { h: 3, minute: 1, ms: 100 },
      { h: 3, minute: 2, ms: 300 },
      { h: 2, minute: 1, ms: 200, isUp: false },
      { h: 2, minute: 2, ms: 10_000, isUp: false, answered: false },
      { h: 1, minute: 1, ms: 400 },
    ]);

    const res = await as(app, alice).get(`/api/stats/monitors/${c._id}?range=24h`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ range: '24h', resolution: 'hour' });
    // 5 checks, 2 failed. The timeout is down but its 10 s is not counted as a response time.
    expect(res.body.totals).toMatchObject({ checks: 5, failures: 2, uptimePct: 60, avgResponseMs: 250, maxResponseMs: 400 });
    expect(res.body.points.map((p: any) => [p.at, p.checks, p.failures, p.uptimePct])).toEqual([
      [hoursAgo(3).toISOString(), 2, 0, 100],
      [hoursAgo(2).toISOString(), 2, 2, 0],
      [hoursAgo(1).toISOString(), 1, 0, 100],
    ]);
    expect(res.body.points[0]).toMatchObject({ avgResponseMs: 200, p95ResponseMs: 300 });
    expect(res.body.points[1]).toMatchObject({ avgResponseMs: 200 });
  });

  it('only counts what is inside the range', async () => {
    const c = await monitorFor(alice);
    await seed(c._id, [
      { h: 1 },
      { h: 30 }, // yesterday
      { h: 24 * 10 }, // ten days ago
      { h: 24 * 40 }, // beyond a month
    ]);
    const checks = async (range: string) => (await as(app, alice).get(`/api/stats/monitors/${c._id}?range=${range}`)).body.totals.checks;
    expect(await checks('24h')).toBe(1);
    expect(await checks('7d')).toBe(2);
    expect(await checks('30d')).toBe(3);
  });

  it('shows 30 days by day, combining the hours of each day', async () => {
    const c = await monitorFor(alice);
    await seed(c._id, [
      { h: 24 * 3 + 1 }, { h: 24 * 3 + 2 }, { h: 24 * 3 + 3 }, { h: 24 * 3 + 4, isUp: false },
      { h: 24 * 10 },
    ]);
    const res = await as(app, alice).get(`/api/stats/monitors/${c._id}?range=30d`);
    expect(res.body.resolution).toBe('day');
    expect(res.body.points.every((p: any) => p.at.endsWith('T00:00:00.000Z'))).toBe(true);
    expect(res.body.points.reduce((n: number, p: any) => n + p.checks, 0)).toBe(5);
    expect(res.body.totals).toMatchObject({ checks: 5, failures: 1 });
  });

  it('works out a 7-day 95th percentile from all the checks, not from hourly percentiles', async () => {
    const c = await monitorFor(alice);
    // 19 hours with one fast check each, and one hour with a single very slow one.
    await seed(c._id, [...Array.from({ length: 19 }, (_, i) => ({ h: i + 2, ms: 100 })), { h: 1, ms: 4000 }]);
    const res = await as(app, alice).get(`/api/stats/monitors/${c._id}?range=7d`);
    // 95% of 20 checks is the 19th: still a fast one. Averaging the hourly p95s would give ~295.
    expect(res.body.totals.p95ResponseMs).toBeLessThanOrEqual(100);
    expect(res.body.totals.maxResponseMs).toBe(4000);
    expect(res.body.totals.avgResponseMs).toBe(295);
  });

  it('has nulls, not zeros, where there is nothing to report', async () => {
    const c = await monitorFor(alice);
    const empty = (await as(app, alice).get(`/api/stats/monitors/${c._id}`)).body;
    expect(empty.points).toEqual([]);
    expect(empty.totals).toEqual({ checks: 0, failures: 0, uptimePct: null, avgResponseMs: null, p95ResponseMs: null, maxResponseMs: null });

    await seed(c._id, [{ h: 1, isUp: false, answered: false, ms: 10_000 }]);
    const down = (await as(app, alice).get(`/api/stats/monitors/${c._id}`)).body.totals;
    expect(down).toMatchObject({ checks: 1, uptimePct: 0, avgResponseMs: null, p95ResponseMs: null });
  });

  it('refuses other accounts, unknown monitors and unknown ranges', async () => {
    const c = await monitorFor(alice);
    await seed(c._id, [{ h: 1 }]);
    expect((await as(app, bob).get(`/api/stats/monitors/${c._id}`)).status).toBe(404);
    expect((await as(app, alice).get(`/api/stats/monitors/${new Types.ObjectId()}`)).status).toBe(404);
    expect((await as(app, alice).get('/api/stats/monitors/nope')).status).toBe(404);
    expect((await as(app, alice).get(`/api/stats/monitors/${c._id}?range=1y`)).status).toBe(400);
    expect((await request(app).get(`/api/stats/monitors/${c._id}`)).status).toBe(401);
  });
});

describe('GET /api/stats/overview', () => {
  it('combines all of an account\'s monitors, and breaks the figures down per monitor', async () => {
    const a = await monitorFor(alice, 'A');
    const b = await monitorFor(alice, 'B');
    await seed(a._id, [{ h: 1, ms: 100 }, { h: 1, minute: 2, ms: 100 }, { h: 1, minute: 3, ms: 100 }, { h: 1, minute: 4, ms: 100, isUp: false }]);
    await seed(b._id, [{ h: 1, ms: 300 }, { h: 2, ms: 300 }]);

    const res = await as(app, alice).get('/api/stats/overview');
    expect(res.status).toBe(200);
    // 6 checks, 1 failed
    expect(res.body.totals).toMatchObject({ checks: 6, failures: 1, uptimePct: 83.333 });
    expect(res.body.monitors).toHaveLength(2);
    const byId = Object.fromEntries(res.body.monitors.map((m: any) => [m.apiConfigId, m]));
    expect(byId[String(a._id)]).toMatchObject({ checks: 4, failures: 1, uptimePct: 75, avgResponseMs: 100 });
    expect(byId[String(b._id)]).toMatchObject({ checks: 2, failures: 0, uptimePct: 100, avgResponseMs: 300 });
    // Over time, one point per hour across both monitors
    expect(res.body.points.map((p: any) => [p.at, p.checks])).toEqual([[hoursAgo(2).toISOString(), 1], [hoursAgo(1).toISOString(), 5]]);
  });

  it('lists a monitor with no history, so the dashboard can call it unknown', async () => {
    const c = await monitorFor(alice);
    const res = await as(app, alice).get('/api/stats/overview');
    expect(res.body.monitors).toEqual([{ apiConfigId: String(c._id), checks: 0, failures: 0, uptimePct: null, avgResponseMs: null, p95ResponseMs: null, maxResponseMs: null }]);
    expect(res.body.totals.uptimePct).toBeNull();
  });

  it('never includes another account\'s monitors', async () => {
    const mine = await monitorFor(alice);
    const theirs = await monitorFor(bob);
    await seed(mine._id, [{ h: 1 }]);
    await seed(theirs._id, [{ h: 1 }, { h: 1, minute: 2, isUp: false }]);

    const res = await as(app, alice).get('/api/stats/overview?range=7d');
    expect(res.body.totals.checks).toBe(1);
    expect(res.body.monitors.map((m: any) => m.apiConfigId)).toEqual([String(mine._id)]);
    expect((await as(app, alice).get('/api/stats/overview?range=forever')).status).toBe(400);
  });
});

describe('summaries expire after 90 days', () => {
  it('declares the expiry on the summary hour', async () => {
    await HourlySummaryModel.init();
    const indexes = await HourlySummaryModel.collection.indexes();
    expect(indexes.find((i) => Object.keys(i.key).join() === 'hour')?.expireAfterSeconds).toBe(90 * 24 * 60 * 60);
  });
});
