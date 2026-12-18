import request from 'supertest';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: ReturnType<typeof as>;

beforeAll(async () => {
  vi.stubEnv('CLIENT_ORIGIN', 'https://app.example.com/, http://localhost:3000');
  delete process.env.ALLOW_PRIVATE_TARGETS;
  app = (await import('../src/app.js')).default; // after the env is set: app.ts reads it at import
  await connectTestDb('api');
});
beforeEach(async () => {
  await clearTestDb();
  alice = as(app, await createTestUser('alice@example.com'));
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
});

const validConfig = { name: 'Example', method: 'GET', url: 'https://example.com/health' };

async function createConfig(overrides: object = {}) {
  const res = await alice.post('/api/configs').send({ ...validConfig, ...overrides });
  expect(res.status).toBe(201);
  return res.body as { _id: string };
}

describe('GET /health', () => {
  it('reports ok and the database state', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
    expect(typeof res.body.uptimeSec).toBe('number');
  });
});

describe('CORS', () => {
  it('strips trailing slashes from CLIENT_ORIGIN so browsers match', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://app.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://app.example.com');
  });

  it('does not allow other origins', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('/api/configs', () => {
  it('creates, reads, updates and lists configs', async () => {
    const created = await createConfig({ headers: { 'X-Key': 'v' }, queryParams: { a: '1' }, timeOutMs: 5000 });

    const one = await alice.get(`/api/configs/${created._id}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ name: 'Example', method: 'GET', headers: { 'X-Key': '********' }, timeOutMs: 5000 });

    const updated = await alice.put(`/api/configs/${created._id}`).send({ name: 'Renamed' });
    expect(updated.status).toBe(200);
    expect(updated.body.name).toBe('Renamed');

    const list = await alice.get('/api/configs');
    expect(list.body).toHaveLength(1);
  });

  it('defaults timeOutMs to 10000', async () => {
    const created = await createConfig();
    const res = await alice.get(`/api/configs/${created._id}`);
    expect(res.body.timeOutMs).toBe(10000);
  });

  it.each([
    ['a non-http URL', { url: 'ftp://example.com' }],
    ['an unknown method', { method: 'PATCH' }],
    ['a missing name', { name: '' }],
  ])('rejects %s with 400 and a message', async (_label, bad) => {
    const res = await alice.post('/api/configs').send({ ...validConfig, ...bad });
    expect(res.status).toBe(400);
    expect(res.body.message).toBeTruthy();
  });

  it('validates on update too', async () => {
    const created = await createConfig();
    const res = await alice.put(`/api/configs/${created._id}`).send({ url: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
  });

  it('returns 400 for a malformed id and 404 for an unknown one', async () => {
    expect((await alice.get('/api/configs/not-an-id')).status).toBe(400);
    expect((await alice.get('/api/configs/64b7f0f0f0f0f0f0f0f0f0f0')).status).toBe(404);
    expect((await alice.put('/api/configs/64b7f0f0f0f0f0f0f0f0f0f0').send({ name: 'x' })).status).toBe(404);
    expect((await alice.delete('/api/configs/64b7f0f0f0f0f0f0f0f0f0f0')).status).toBe(404);
  });

  it('returns 400 for malformed JSON and 413 for a body over 100kb', async () => {
    const malformed = await alice.post('/api/configs').set('Content-Type', 'application/json').send('{oops');
    expect(malformed.status).toBe(400);
    const big = await alice.post('/api/configs').send({ ...validConfig, body: 'x'.repeat(200_000) });
    expect(big.status).toBe(413);
  });

  it('deletes a config together with its logs, and leaves other logs alone', async () => {
    const a = await createConfig({ name: 'A' });
    const b = await createConfig({ name: 'B' });
    await ApiMonitorLogModel.create([
      { apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: 10 },
      { apiConfigId: b._id, isUp: true, statusCode: 200, responseTime: 10 },
    ]);

    const res = await alice.delete(`/api/configs/${a._id}`);
    expect(res.status).toBe(200);
    expect(await ApiMonitorLogModel.countDocuments({ apiConfigId: a._id })).toBe(0);
    expect(await ApiMonitorLogModel.countDocuments({ apiConfigId: b._id })).toBe(1);
  });

  it('with-status returns each config with only its latest log, and none for an unchecked one', async () => {
    const checked = await createConfig({ name: 'Checked' });
    const unchecked = await createConfig({ name: 'Unchecked' });
    await ApiMonitorLogModel.create([
      { apiConfigId: checked._id, isUp: false, statusCode: 500, responseTime: 5, checkedAt: new Date('2026-01-01T00:00:00Z') },
      { apiConfigId: checked._id, isUp: true, statusCode: 200, responseTime: 7, checkedAt: new Date('2026-01-01T00:01:00Z') },
    ]);

    const res = await alice.get('/api/configs/with-status');
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.map((c: any) => [c.name, c]));
    expect(byName.Checked.latest).toMatchObject({ isUp: true, statusCode: 200, responseTime: 7 });
    expect(byName.Unchecked._id).toBe(unchecked._id);
    expect(byName.Unchecked.latest).toBeUndefined();
  });
});

describe('GET /api/monitor/logs', () => {
  it('requires apiConfigId', async () => {
    const res = await alice.get('/api/monitor/logs');
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/apiConfigId/);
  });

  it('returns newest first, scoped to the config', async () => {
    const a = await createConfig({ name: 'A' });
    const b = await createConfig({ name: 'B' });
    await ApiMonitorLogModel.create([
      { apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: 1, checkedAt: new Date('2026-01-01T00:00:00Z') },
      { apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: 2, checkedAt: new Date('2026-01-01T00:02:00Z') },
      { apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: 3, checkedAt: new Date('2026-01-01T00:01:00Z') },
      { apiConfigId: b._id, isUp: true, statusCode: 200, responseTime: 99 },
    ]);

    const res = await alice.get('/api/monitor/logs').query({ apiConfigId: a._id });
    expect(res.body.logs.map((l: any) => l.responseTime)).toEqual([2, 3, 1]);
    expect(res.body.total).toBe(3);
    expect(res.body.nextCursor).toBeNull();
  });

  it('applies the limit, falls back to 50 for junk, and caps at 200', async () => {
    const a = await createConfig();
    await ApiMonitorLogModel.insertMany(
      Array.from({ length: 60 }, (_, i) => ({ apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: i }))
    );
    const get = (limit: string) => alice.get('/api/monitor/logs').query({ apiConfigId: a._id, limit });

    expect((await get('5')).body.logs).toHaveLength(5);
    expect((await get('abc')).body.logs).toHaveLength(50);
    expect((await get('-3')).body.logs).toHaveLength(50);
    expect((await get('5000')).body.logs).toHaveLength(60); // capped at 200, only 60 exist
  });

  it('returns 400 for a malformed apiConfigId', async () => {
    const res = await alice.get('/api/monitor/logs').query({ apiConfigId: 'nope' });
    expect(res.status).toBe(400);
  });
});

describe('/api/settings', () => {
  it('creates the singleton with defaults on first read and reuses it', async () => {
    const first = await alice.get('/api/settings');
    expect(first.body).toMatchObject({ slowThresholdMs: 2000, uiRefreshSec: 30 });
    const second = await alice.get('/api/settings');
    expect(second.body._id).toBe(first.body._id);
  });

  it('updates one field without touching the other', async () => {
    const res = await alice.put('/api/settings').send({ slowThresholdMs: 500 });
    expect(res.body).toMatchObject({ slowThresholdMs: 500, uiRefreshSec: 30 });
    expect((await alice.get('/api/settings')).body.slowThresholdMs).toBe(500);
  });

  it.each([
    ['below the minimum', { uiRefreshSec: 1 }],
    ['not a number', { slowThresholdMs: 'fast' }],
  ])('rejects a value %s with 400', async (_label, body) => {
    const res = await alice.put('/api/settings').send(body);
    expect(res.status).toBe(400);
  });
});

describe('POST /api/test', () => {
  const post = (body: object) => alice.post('/api/test').send(body);

  it('requires method and url', async () => {
    const res = await post({ url: 'https://example.com' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false });
  });

  it('rejects an unsupported method and an invalid URL', async () => {
    expect((await post({ method: 'PATCH', url: 'https://example.com' })).status).toBe(400);
    expect((await post({ method: 'GET', url: 'file:///etc/passwd' })).status).toBe(400);
    expect((await post({ method: 'GET', url: 'nonsense' })).status).toBe(400);
  });

  it('refuses private targets with 400 instead of making the request', async () => {
    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/']) {
      const res = await post({ method: 'GET', url });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ success: false, error: 'Private or local addresses are not allowed' });
    }
  });
});
