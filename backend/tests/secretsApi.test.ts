// What reaches the database, the API responses and the outgoing request.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { MASK } from '../src/services/configSecrets.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const SECRET = 'Bearer sk-live-4f9a-very-secret';
const OTHER = 'Bearer sk-live-other-user';

let app: import('express').Application;
let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let server: http.Server;
let base: string;
let seenHeaders: http.IncomingHttpHeaders[] = [];

beforeAll(async () => {
  process.env.ALLOW_PRIVATE_TARGETS = 'true';
  server = http.createServer((req, res) => {
    seenHeaders.push(req.headers);
    res.setHeader('content-type', 'application/json');
    res.end('{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  app = (await import('../src/app.js')).default;
  await connectTestDb('secretsApi');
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
  seenHeaders = [];
  alice = as(app, await createTestUser('alice@example.com'));
  bob = as(app, await createTestUser('bob@example.com'));
});

const create = async (headers: object = { Authorization: SECRET, 'X-Plain': 'visible?' }) => {
  const res = await alice.post('/api/configs').send({ name: 'Api', method: 'GET', url: base, headers });
  expect(res.status).toBe(201);
  return res.body as { _id: string };
};
const stored = async (id: string) => (await ApiConfigModel.collection.findOne({ _id: new mongoose.Types.ObjectId(id) }))!;

describe('what is stored', () => {
  it('keeps header names, encrypts every value, and never stores plaintext', async () => {
    const { _id } = await create();
    const doc = await stored(_id);
    expect(Object.keys(doc.headers)).toEqual(['Authorization', 'X-Plain']);
    expect(Object.values<string>(doc.headers).every((v) => v.startsWith('enc:v1:'))).toBe(true);
    expect(JSON.stringify(doc)).not.toContain('sk-live');
    expect(JSON.stringify(doc)).not.toContain('visible?');
  });
});

describe('no API response contains a saved secret', () => {
  it('masks values in create, read, list, with-status, update, pause and resume', async () => {
    const { _id } = await create();
    await ApiMonitorLogModel.create({ apiConfigId: _id, isUp: true, statusCode: 200, responseTime: 3 });

    const responses = [
      await alice.get(`/api/configs/${_id}`),
      await alice.get('/api/configs'),
      await alice.get('/api/configs/with-status'),
      await alice.put(`/api/configs/${_id}`).send({ name: 'Renamed' }),
      await alice.post(`/api/configs/${_id}/pause`),
      await alice.post(`/api/configs/${_id}/resume`),
      await alice.get(`/api/monitor/logs?apiConfigId=${_id}`),
      await alice.get('/api/settings'),
    ];
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('sk-live');
      expect(JSON.stringify(res.body)).not.toContain('enc:v1');
    }
    expect(responses[0]!.body.headers).toEqual({ Authorization: MASK, 'X-Plain': MASK });
    expect(responses[1]!.body[0].headers).toEqual({ Authorization: MASK, 'X-Plain': MASK });
    expect(responses[2]!.body[0].headers).toEqual({ Authorization: MASK, 'X-Plain': MASK });
  });

  it('does not return the secret from the create response either', async () => {
    const res = await alice.post('/api/configs').send({ name: 'Api', method: 'GET', url: base, headers: { Authorization: SECRET } });
    expect(JSON.stringify(res.body)).not.toContain('sk-live');
    expect(res.body.headers).toEqual({ Authorization: MASK });
  });

  it('does not return it from a failed update that echoes nothing', async () => {
    const { _id } = await create();
    const res = await alice.put(`/api/configs/${_id}`).send({ headers: { Authorization: SECRET, Bad: 1 } });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).not.toContain('sk-live');
  });
});

describe('editing headers', () => {
  it('keeps a secret when the mask is sent back, and the check still sends the real value', async () => {
    const { _id } = await create({ Authorization: SECRET });
    const res = await alice.put(`/api/configs/${_id}`).send({ name: 'Edited', headers: { Authorization: MASK } });
    expect(res.status).toBe(200);

    await checkMonitor(_id);
    expect(seenHeaders.at(-1)!.authorization).toBe(SECRET);
  });

  it('replaces a secret when a new value is typed', async () => {
    const { _id } = await create({ Authorization: SECRET });
    await alice.put(`/api/configs/${_id}`).send({ headers: { Authorization: 'Bearer new-one' } });
    await checkMonitor(_id);
    expect(seenHeaders.at(-1)!.authorization).toBe('Bearer new-one');
  });

  it('removes a header that is not sent, and adds a new one beside a kept one', async () => {
    const { _id } = await create({ A: 'a-secret', B: 'b-secret' });
    await alice.put(`/api/configs/${_id}`).send({ headers: { A: MASK, C: 'c-new' } });
    await checkMonitor(_id);
    const seen = seenHeaders.at(-1)!;
    expect(seen['a']).toBe('a-secret');
    expect(seen['c']).toBe('c-new');
    expect(seen['b']).toBeUndefined();
  });

  it('leaves headers alone when an edit does not mention them', async () => {
    const { _id } = await create({ Authorization: SECRET });
    await alice.put(`/api/configs/${_id}`).send({ name: 'Only a rename' });
    await checkMonitor(_id);
    expect(seenHeaders.at(-1)!.authorization).toBe(SECRET);
  });

  it('refuses a mask for a header that was never saved', async () => {
    const { _id } = await create({ A: 'x' });
    const res = await alice.put(`/api/configs/${_id}`).send({ headers: { Missing: MASK } });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/no saved value/);
  });

  it('clears all headers with an empty object', async () => {
    const { _id } = await create({ A: 'x' });
    await alice.put(`/api/configs/${_id}`).send({ headers: {} });
    expect((await stored(_id)).headers).toEqual({});
  });
});

describe('a secret cannot be moved or borrowed', () => {
  it('another user cannot read or reuse it through the API', async () => {
    const { _id } = await create({ Authorization: SECRET });
    expect((await bob.get(`/api/configs/${_id}`)).status).toBe(404);
    const test = await bob.post('/api/test').send({ method: 'GET', url: base, headers: { Authorization: MASK }, configId: _id });
    expect(test.status).toBe(400);
    expect(seenHeaders).toHaveLength(0);
  });

  it('a ciphertext copied onto another monitor does not decrypt there', async () => {
    const { _id } = await create({ Authorization: SECRET });
    const victim = await stored(_id);
    const bobConfig = (await bob.post('/api/configs').send({ name: 'Mine', method: 'GET', url: base })).body;
    await ApiConfigModel.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(bobConfig._id) },
      { $set: { headers: victim.headers } }
    );
    // No request is made. The check is recorded as down, with the reason.
    expect(await checkMonitor(bobConfig._id)).toMatchObject({ status: 'recorded', isUp: false });
    expect(await ApiMonitorLogModel.findOne({ apiConfigId: bobConfig._id })).toMatchObject({
      error: expect.stringMatching(/Could not decrypt/),
    });
    expect(seenHeaders).toHaveLength(0);
  });
});

describe('Test now with a saved monitor', () => {
  it('uses the saved value for a masked header and a typed value for a changed one', async () => {
    const { _id } = await create({ Authorization: SECRET, 'X-Key': 'old' });
    const res = await alice.post('/api/test').send({
      method: 'GET', url: base, configId: _id, headers: { Authorization: MASK, 'X-Key': 'typed-now' },
    });
    expect(res.status).toBe(200);
    expect(res.body.statusCode).toBe(200);
    expect(seenHeaders.at(-1)!.authorization).toBe(SECRET);
    expect(seenHeaders.at(-1)!['x-key']).toBe('typed-now');
    expect(JSON.stringify(res.body)).not.toContain('sk-live');
  });

  it('refuses a masked header without a monitor to take it from', async () => {
    const res = await alice.post('/api/test').send({ method: 'GET', url: base, headers: { Authorization: MASK } });
    expect(res.status).toBe(400);
    expect(seenHeaders).toHaveLength(0);
  });

  it('refuses a masked header that the monitor does not have', async () => {
    const { _id } = await create({ A: 'x' });
    const res = await alice.post('/api/test').send({ method: 'GET', url: base, configId: _id, headers: { Other: MASK } });
    expect(res.status).toBe(400);
  });
});

describe('values saved before encryption existed', () => {
  it('still work in checks, are masked in responses, and become encrypted on the next edit', async () => {
    const { _id } = await create({});
    await ApiConfigModel.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(_id) },
      { $set: { headers: { Authorization: OTHER } } }
    );

    await checkMonitor(_id);
    expect(seenHeaders.at(-1)!.authorization).toBe(OTHER);
    expect(JSON.stringify((await alice.get(`/api/configs/${_id}`)).body)).not.toContain('sk-live');

    await alice.put(`/api/configs/${_id}`).send({ headers: { Authorization: MASK } });
    expect(JSON.stringify(await stored(_id))).not.toContain('sk-live');
    await checkMonitor(_id);
    expect(seenHeaders.at(-1)!.authorization).toBe(OTHER);
  });
});
