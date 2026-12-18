// Rules end to end: saved on a monitor, applied by the worker's check, and by "Test now".
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let aliceId: string;
let server: http.Server;
let base: string;
let reply = { status: 200, type: 'application/json', body: '{"status":"ok","version":2}', delayMs: 0 };

beforeAll(async () => {
  process.env.ALLOW_PRIVATE_TARGETS = 'true';
  server = http.createServer((_req, res) => {
    setTimeout(() => {
      res.statusCode = reply.status;
      res.setHeader('content-type', reply.type);
      res.end(reply.body);
    }, reply.delayMs);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  app = (await import('../src/app.js')).default;
  await connectTestDb('responseChecks');
});
afterAll(async () => {
  delete process.env.ALLOW_PRIVATE_TARGETS;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  reply = { status: 200, type: 'application/json', body: '{"status":"ok","version":2}', delayMs: 0 };
  const a = await createTestUser('alice@example.com');
  alice = as(app, a);
  aliceId = a.id;
  bob = as(app, await createTestUser('bob@example.com'));
});

const monitor = (rules?: object) =>
  ApiConfigModel.create({ userId: aliceId, name: 'm', method: 'GET', url: base, ...(rules ? { rules } : {}) });

describe('worker check with rules', () => {
  it('a 200 with the wrong body is down, and the log says which rule failed', async () => {
    const m = await monitor({ bodyContains: 'healthy' });
    expect(await checkMonitor(String(m._id))).toMatchObject({ status: 'recorded', isUp: false, statusCode: 200 });

    const log = await ApiMonitorLogModel.findOne({ apiConfigId: m._id }).lean();
    expect(log).toMatchObject({ isUp: false, statusCode: 200, error: 'Body does not contain "healthy"' });
    expect(log!.failures).toEqual([
      { rule: 'bodyContains', expected: 'healthy', actual: 'not found', message: 'Body does not contain "healthy"' },
    ]);
  });

  it('the same 200 with the right body is up and has no failures', async () => {
    const m = await monitor({ bodyContains: 'ok', json: [{ path: 'version', mode: 'equals', value: 2 }] });
    expect(await checkMonitor(String(m._id))).toMatchObject({ isUp: true });
    const log = await ApiMonitorLogModel.findOne().lean();
    expect(log!.failures ?? []).toEqual([]);
    expect(log!.error).toBeFalsy();
  });

  it('applies a status expectation and a response-time limit', async () => {
    reply = { ...reply, status: 404, delayMs: 60 };
    const m = await monitor({ expectedStatus: [404], maxResponseTimeMs: 30 });
    await checkMonitor(String(m._id));
    const log = await ApiMonitorLogModel.findOne().lean();
    expect(log!.isUp).toBe(false);
    expect(log!.failures!.map((f) => f.rule)).toEqual(['responseTime']);
  });

  it('a monitor without rules keeps the old behaviour', async () => {
    reply = { ...reply, status: 404 };
    const m = await monitor();
    expect(await checkMonitor(String(m._id))).toMatchObject({ isUp: true });
    reply = { ...reply, status: 503 };
    expect(await checkMonitor(String(m._id))).toMatchObject({ isUp: false });
  });

  it('never stores the response body, only short failure values', async () => {
    reply = { ...reply, body: JSON.stringify({ status: 'x'.repeat(10_000), secret: 'hunter2-token' }) };
    const m = await monitor({ json: [{ path: 'status', mode: 'equals', value: 'ok' }] });
    await checkMonitor(String(m._id));
    const stored = JSON.stringify(await ApiMonitorLogModel.findOne().lean());
    expect(stored).not.toContain('hunter2-token');
    expect(stored.length).toBeLessThan(1500);
  });

  it('a request that gets no answer is down with its error, and rules are not applied', async () => {
    const m = await ApiConfigModel.create({
      userId: aliceId, name: 'dead', method: 'GET', url: 'http://127.0.0.1:1/', rules: { bodyContains: 'x' },
    });
    expect(await checkMonitor(String(m._id))).toMatchObject({ isUp: false, statusCode: null });
    const log = await ApiMonitorLogModel.findOne().lean();
    expect(log!.error).toMatch(/Network error/);
    expect(log!.failures ?? []).toEqual([]);
  });
});

describe('rules on /api/configs', () => {
  const body = { name: 'Api', method: 'GET', url: 'https://example.com' };

  it('saves cleaned rules and returns them', async () => {
    const res = await alice.post('/api/configs').send({
      ...body,
      rules: { expectedStatus: [200, 200], maxResponseTimeMs: 800, bodyContains: 'ok', json: [{ path: 'a.b', mode: 'exists' }] },
    });
    expect(res.status).toBe(201);
    expect(res.body.rules).toMatchObject({
      expectedStatus: [200], maxResponseTimeMs: 800, bodyContains: 'ok', json: [{ path: 'a.b', mode: 'exists' }],
    });
  });

  it('rejects bad rules with 400 and does not create the monitor', async () => {
    const res = await alice.post('/api/configs').send({ ...body, rules: { expectedStatus: [42] } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/rules\.expectedStatus/);
    expect(await ApiConfigModel.countDocuments()).toBe(0);
  });

  it('updates rules, leaves them alone when not sent, and clears them with an empty object', async () => {
    const { body: created } = await alice.post('/api/configs').send({ ...body, rules: { bodyContains: 'ok' } });
    const renamed = await alice.put(`/api/configs/${created._id}`).send({ name: 'Renamed' });
    expect(renamed.body.rules.bodyContains).toBe('ok');

    const changed = await alice.put(`/api/configs/${created._id}`).send({ rules: { maxResponseTimeMs: 500 } });
    expect(changed.body.rules).toEqual({ maxResponseTimeMs: 500 });

    const cleared = await alice.put(`/api/configs/${created._id}`).send({ rules: {} });
    expect(cleared.status).toBe(200);
    expect(cleared.body.rules ?? {}).toEqual({});

    expect((await alice.put(`/api/configs/${created._id}`).send({ rules: { json: [{ path: '..', mode: 'exists' }] } })).status).toBe(400);
  });

  it('another user cannot change the rules', async () => {
    const { body: created } = await alice.post('/api/configs').send({ ...body, rules: { bodyContains: 'ok' } });
    expect((await bob.put(`/api/configs/${created._id}`).send({ rules: {} })).status).toBe(404);
  });
});

describe('POST /api/test with rules ("Test now")', () => {
  const test = (extra: object) => alice.post('/api/test').send({ method: 'GET', url: base, ...extra });

  it('reports what a monitor would conclude, and which rule failed', async () => {
    const pass = await test({ rules: { bodyContains: 'ok' } });
    expect(pass.status).toBe(200);
    expect(pass.body).toMatchObject({ success: true, statusCode: 200, isUp: true, failures: [] });
    expect(pass.body.data).toEqual({ status: 'ok', version: 2 });
    expect(pass.body).not.toHaveProperty('rawBody');

    const fail = await test({ rules: { json: [{ path: 'status', mode: 'equals', value: 'healthy' }] } });
    expect(fail.body).toMatchObject({ success: true, statusCode: 200, isUp: false });
    expect(fail.body.failures[0]).toMatchObject({ rule: 'json', expected: 'status = healthy', actual: 'ok' });
  });

  it('works without rules, using the default status rule', async () => {
    reply = { ...reply, status: 500 };
    expect((await test({})).body).toMatchObject({ statusCode: 500, isUp: false });
  });

  it('rejects invalid rules with 400', async () => {
    const res = await test({ rules: { maxResponseTimeMs: -1 } });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ success: false });
  });
});
