import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: TestUser;
let bob: TestUser;
let configId: Types.ObjectId;

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await connectTestDb('logsApi');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
  configId = (await ApiConfigModel.create({ userId: alice.id, name: 'api', method: 'GET', url: 'https://example.com' }))._id;
});

type Row = { m: number; isUp?: boolean; ms?: number; error?: string; statusCode?: number | null };
const seed = (rows: Row[]) =>
  ApiMonitorLogModel.insertMany(
    rows.map((r) => ({
      apiConfigId: configId,
      isUp: r.isUp ?? true,
      statusCode: r.statusCode === undefined ? (r.isUp === false ? 503 : 200) : r.statusCode,
      responseTime: r.ms ?? 100,
      error: r.error,
      checkedAt: new Date(T0 + r.m * 60_000),
    }))
  );
const get = (query: Record<string, string | number> = {}) =>
  as(app, alice).get('/api/monitor/logs').query({ apiConfigId: String(configId), ...query });

describe('paging', () => {
  it('walks the whole list page by page without repeating or skipping a log', async () => {
    await seed(Array.from({ length: 25 }, (_, i) => ({ m: i })));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const res: any = await get({ limit: 10, ...(cursor ? { before: cursor } : {}) });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(25);
      seen.push(...res.body.logs.map((l: any) => l._id));
      cursor = res.body.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(25);
    // Newest first all the way down
    const times = (await ApiMonitorLogModel.find({ _id: { $in: seen } }).lean()).sort((a, b) => seen.indexOf(String(a._id)) - seen.indexOf(String(b._id))).map((l) => l.checkedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it('does not lose logs that share the same time at a page boundary', async () => {
    await seed(Array.from({ length: 9 }, () => ({ m: 5 })));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: any = await get({ limit: 4, ...(cursor ? { before: cursor } : {}) });
      seen.push(...res.body.logs.map((l: any) => l._id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(9);
  });

  it('says there is no next page when the last one is exactly full', async () => {
    await seed(Array.from({ length: 10 }, (_, i) => ({ m: i })));
    const res = await get({ limit: 10 });
    expect(res.body.logs).toHaveLength(10);
    expect(res.body.nextCursor).toBeNull();
  });

  it('rejects a cursor it did not make', async () => {
    expect((await get({ before: 'garbage' })).status).toBe(400);
    expect((await get({ before: Buffer.from('{"t":"x"}').toString('base64url') })).status).toBe(400);
  });
});

describe('filters', () => {
  it('filters by up or down, and counts only what matches', async () => {
    await seed([{ m: 1 }, { m: 2, isUp: false }, { m: 3 }, { m: 4, isUp: false }, { m: 5, isUp: false }]);
    const down = await get({ status: 'down' });
    expect(down.body.total).toBe(3);
    expect(down.body.logs.every((l: any) => l.isUp === false)).toBe(true);
    expect((await get({ status: 'up' })).body.total).toBe(2);
    expect((await get({ status: 'maybe' })).status).toBe(400);
  });

  it('filters by time, and by slower than a number of milliseconds', async () => {
    await seed([{ m: 1, ms: 50 }, { m: 2, ms: 500 }, { m: 3, ms: 3000 }, { m: 4, ms: 4000 }]);
    const range = await get({ from: new Date(T0 + 2 * 60_000).toISOString(), to: new Date(T0 + 3 * 60_000).toISOString() });
    expect(range.body.logs.map((l: any) => l.responseTime)).toEqual([3000, 500]);
    expect((await get({ minResponseMs: 2000 })).body.logs.map((l: any) => l.responseTime)).toEqual([4000, 3000]);
    // Healthy is up and no slower than the limit; slow is up and slower
    expect((await get({ maxResponseMs: 500 })).body.logs.map((l: any) => l.responseTime)).toEqual([500, 50]);
    expect((await get({ minResponseMs: 100, maxResponseMs: 3000 })).body.logs.map((l: any) => l.responseTime)).toEqual([3000, 500]);
    expect((await get({ maxResponseMs: 'slow' })).status).toBe(400);
    expect((await get({ from: 'yesterday-ish' })).status).toBe(400);
    expect((await get({ minResponseMs: 'fast' })).status).toBe(400);
  });

  it('searches the error text, as plain text rather than a pattern', async () => {
    await seed([
      { m: 1, isUp: false, statusCode: null, error: 'connect ECONNREFUSED 10.0.0.1:443' },
      { m: 2, isUp: false, error: 'Status 503 counts as down' },
      { m: 3, isUp: false, error: 'Request timed out (after 10s)' },
      { m: 4 },
    ]);
    expect((await get({ q: 'econnrefused' })).body.total).toBe(1);
    expect((await get({ q: 'timed out (after' })).body.total).toBe(1);
    // ".*" must mean those two characters, not "everything"
    expect((await get({ q: '.*' })).body.total).toBe(0);
    expect((await get({ q: 'x'.repeat(101) })).status).toBe(400);
  });

  it('combines filters with paging', async () => {
    await seed(Array.from({ length: 30 }, (_, i) => ({ m: i, isUp: i % 3 !== 0 })));
    const first = await get({ status: 'down', limit: 4 });
    expect(first.body.total).toBe(10);
    expect(first.body.logs).toHaveLength(4);
    const second = await get({ status: 'down', limit: 4, before: first.body.nextCursor });
    expect(second.body.total).toBe(10);
    expect(second.body.logs.every((l: any) => l.isUp === false)).toBe(true);
    expect(second.body.logs[0]._id).not.toBe(first.body.logs[3]._id);
  });
});

describe('access', () => {
  it('still hides one account\'s logs from another, with filters or without', async () => {
    await seed([{ m: 1 }]);
    const res = await as(app, bob).get('/api/monitor/logs').query({ apiConfigId: String(configId), status: 'up' });
    expect(res.status).toBe(404);
  });
});
