import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { SettingsModel } from '../src/models/settings.models.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let aliceId: string;
let bobId: string;

beforeAll(async () => {
  vi.stubEnv('MAX_MONITORS_PER_USER', '3');
  app = (await import('../src/app.js')).default;
  await connectTestDb('isolation');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  const a = await createTestUser('alice@example.com');
  const b = await createTestUser('bob@example.com');
  alice = as(app, a);
  bob = as(app, b);
  aliceId = a.id;
  bobId = b.id;
});

const config = { name: 'Private API', method: 'GET', url: 'https://example.com/secret' };

async function aliceConfig(overrides: object = {}) {
  const res = await alice.post('/api/configs').send({ ...config, headers: { Authorization: 'Bearer secret' }, ...overrides });
  expect(res.status).toBe(201);
  return res.body as { _id: string };
}

describe('logged-out requests', () => {
  const routes: [string, string][] = [
    ['get', '/api/configs'],
    ['post', '/api/configs'],
    ['get', '/api/configs/with-status'],
    ['get', '/api/configs/64b7f0f0f0f0f0f0f0f0f0f0'],
    ['put', '/api/configs/64b7f0f0f0f0f0f0f0f0f0f0'],
    ['delete', '/api/configs/64b7f0f0f0f0f0f0f0f0f0f0'],
    ['get', '/api/monitor/logs?apiConfigId=64b7f0f0f0f0f0f0f0f0f0f0'],
    ['get', '/api/incidents'],
    ['get', '/api/incidents/64b7f0f0f0f0f0f0f0f0f0f0'],
    ['get', '/api/settings'],
    ['put', '/api/settings'],
    ['post', '/api/test'],
    ['get', '/api/auth/me'],
  ];
  it.each(routes)('%s %s returns 401', async (method, url) => {
    const res = await (request(app) as any)[method](url).send({});
    expect(res.status).toBe(401);
  });
});

describe('user A cannot reach user B\'s data', () => {
  it('does not list B\'s monitors, in either list endpoint', async () => {
    await aliceConfig();
    expect((await bob.get('/api/configs')).body).toEqual([]);
    expect((await bob.get('/api/configs/with-status')).body).toEqual([]);
    expect((await alice.get('/api/configs')).body).toHaveLength(1);
    expect((await alice.get('/api/configs/with-status')).body).toHaveLength(1);
  });

  it('returns 404, not the monitor, when B reads it by id', async () => {
    const created = await aliceConfig();
    const res = await bob.get(`/api/configs/${created._id}`);
    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('cannot update B\'s monitor', async () => {
    const created = await aliceConfig();
    const res = await bob.put(`/api/configs/${created._id}`).send({ name: 'Hijacked' });
    expect(res.status).toBe(404);
    expect((await ApiConfigModel.findById(created._id))!.name).toBe('Private API');
  });

  it('cannot delete B\'s monitor or its logs', async () => {
    const created = await aliceConfig();
    await ApiMonitorLogModel.create({ apiConfigId: created._id, isUp: true, statusCode: 200, responseTime: 5 });

    const res = await bob.delete(`/api/configs/${created._id}`);
    expect(res.status).toBe(404);
    expect(await ApiConfigModel.countDocuments()).toBe(1);
    expect(await ApiMonitorLogModel.countDocuments()).toBe(1);
  });

  it('cannot read B\'s logs', async () => {
    const created = await aliceConfig();
    await ApiMonitorLogModel.create({ apiConfigId: created._id, isUp: true, statusCode: 200, responseTime: 5 });

    const res = await bob.get(`/api/monitor/logs?apiConfigId=${created._id}`);
    expect(res.status).toBe(404);
    expect((await alice.get(`/api/monitor/logs?apiConfigId=${created._id}`)).body.logs).toHaveLength(1);
  });

  it('keeps each user\'s latest log separate in with-status', async () => {
    const a = await aliceConfig();
    const b = (await bob.post('/api/configs').send(config)).body;
    await ApiMonitorLogModel.create([
      { apiConfigId: a._id, isUp: true, statusCode: 200, responseTime: 1 },
      { apiConfigId: b._id, isUp: false, statusCode: 500, responseTime: 2 },
    ]);
    expect((await alice.get('/api/configs/with-status')).body[0].latest.statusCode).toBe(200);
    expect((await bob.get('/api/configs/with-status')).body[0].latest.statusCode).toBe(500);
  });

  it('gives each user their own settings', async () => {
    await alice.put('/api/settings').send({ slowThresholdMs: 500 });
    expect((await bob.get('/api/settings')).body.slowThresholdMs).toBe(2000);
    expect((await alice.get('/api/settings')).body.slowThresholdMs).toBe(500);
    expect(await SettingsModel.countDocuments()).toBe(2);
  });
});

describe('ownership cannot be reassigned', () => {
  it('ignores a userId sent on create', async () => {
    const res = await alice.post('/api/configs').send({ ...config, userId: bobId });
    expect(res.status).toBe(201);
    expect((await ApiConfigModel.findById(res.body._id))!.userId.toString()).toBe(aliceId);
    expect((await bob.get('/api/configs')).body).toEqual([]);
  });

  it('ignores a userId sent on update', async () => {
    const created = await aliceConfig();
    await alice.put(`/api/configs/${created._id}`).send({ userId: bobId, name: 'Renamed' });
    const stored = await ApiConfigModel.findById(created._id);
    expect(stored!.userId.toString()).toBe(aliceId);
    expect(stored!.name).toBe('Renamed');
  });

  it('ignores a userId sent to settings', async () => {
    await alice.put('/api/settings').send({ userId: bobId, uiRefreshSec: 60 });
    expect((await SettingsModel.findOne({ userId: aliceId }))!.uiRefreshSec).toBe(60);
    expect(await SettingsModel.countDocuments({ userId: bobId })).toBe(0);
  });
});

describe('monitor limit', () => {
  it('stops an account at the limit, counts per user, and frees a slot after a delete', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await aliceConfig({ name: `M${i}` }))._id);

    const over = await alice.post('/api/configs').send(config);
    expect(over.status).toBe(403);
    expect(over.body.message).toMatch(/at most 3/);

    expect((await bob.post('/api/configs').send(config)).status).toBe(201);

    await alice.delete(`/api/configs/${ids[0]}`);
    expect((await alice.post('/api/configs').send(config)).status).toBe(201);
  });
});

describe('POST /api/test', () => {
  it('works for a logged-in user (private targets are still refused)', async () => {
    const res = await alice.post('/api/test').send({ method: 'GET', url: 'http://127.0.0.1/' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Private/);
  });
});
