import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Application } from 'express';
import { ApiKeyModel } from '../src/models/apiKey.model.js';
import { MAX_API_KEYS_PER_USER } from '../src/services/apiKey.service.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let createApp: typeof import('../src/app.js').createApp;
let app: Application;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  createApp = (await import('../src/app.js')).createApp;
  app = createApp();
  await connectTestDb('apiKeys');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
});

async function makeKey(user: TestUser, scope: 'read' | 'write' = 'write', name = 'CI') {
  const res = await as(app, user).post('/api/keys').send({ name, scope });
  expect(res.status).toBe(201);
  return res.body as { id: string; key: string; prefix: string };
}

const bearer = (key: string) => `Bearer ${key}`;
const monitor = { name: 'Shop', method: 'GET', url: 'https://example.com/health' };

describe('creating and listing keys', () => {
  it('returns the key once and stores only its hash', async () => {
    const created = await makeKey(alice, 'write', ' Deploy script ');
    expect(created.key).toMatch(/^asn_[A-Za-z0-9_-]{43}$/);
    expect(created.prefix).toBe(created.key.slice(0, 12));

    const stored = await ApiKeyModel.findById(created.id).lean();
    expect(stored?.name).toBe('Deploy script');
    expect(JSON.stringify(stored)).not.toContain(created.key);
    expect(stored?.keyHash).toMatch(/^[0-9a-f]{64}$/);

    const list = await as(app, alice).get('/api/keys');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: created.id, name: 'Deploy script', scope: 'write', prefix: created.prefix, lastUsedAt: null });
    expect(JSON.stringify(list.body)).not.toContain(created.key);
    expect(list.body[0]).not.toHaveProperty('keyHash');
  });

  it('rejects a bad name or scope', async () => {
    for (const body of [{ scope: 'read' }, { name: '  ', scope: 'read' }, { name: 'x'.repeat(61), scope: 'read' }, { name: 'ok' }, { name: 'ok', scope: 'admin' }]) {
      const res = await as(app, alice).post('/api/keys').send(body);
      expect(res.status).toBe(400);
    }
    expect(await ApiKeyModel.countDocuments()).toBe(0);
  });

  it('limits the keys per account', async () => {
    for (let i = 0; i < MAX_API_KEYS_PER_USER; i++) await makeKey(alice, 'read', `key ${i}`);
    const res = await as(app, alice).post('/api/keys').send({ name: 'one too many', scope: 'read' });
    expect(res.status).toBe(403);
    await makeKey(bob); // another account is not affected
  });

  it('needs a login and the CSRF token', async () => {
    expect((await request(app).get('/api/keys')).status).toBe(401);
    expect((await request(app).post('/api/keys').send({ name: 'x', scope: 'read' })).status).toBe(401);
    const noCsrf = await request(app).post('/api/keys').set('Cookie', alice.cookie).send({ name: 'x', scope: 'read' });
    expect(noCsrf.status).toBe(403);
  });

  it('shows each account only its own keys', async () => {
    await makeKey(alice);
    expect((await as(app, bob).get('/api/keys')).body).toEqual([]);
  });
});

describe('revoking keys', () => {
  it('stops the key working at once', async () => {
    const { id, key } = await makeKey(alice);
    const before = await request(app).get('/api/configs').set('Authorization', bearer(key));
    expect(before.status).toBe(200);

    expect((await as(app, alice).delete(`/api/keys/${id}`)).status).toBe(200);
    const after = await request(app).get('/api/configs').set('Authorization', bearer(key));
    expect(after.status).toBe(401);
    expect((await as(app, alice).get('/api/keys')).body).toEqual([]);
  });

  it("answers 404 for another account's key, an unknown one and a malformed id", async () => {
    const { id, key } = await makeKey(alice);
    expect((await as(app, bob).delete(`/api/keys/${id}`)).status).toBe(404);
    expect((await as(app, alice).delete('/api/keys/000000000000000000000000')).status).toBe(404);
    expect((await as(app, alice).delete('/api/keys/not-an-id')).status).toBe(404);
    // Bob's attempt did not revoke it.
    expect((await request(app).get('/api/configs').set('Authorization', bearer(key))).status).toBe(200);
  });
});

describe('using a key', () => {
  it('a write key manages monitors with no cookie and no CSRF token', async () => {
    const { key } = await makeKey(alice, 'write');
    const auth = { Authorization: bearer(key) };

    const created = await request(app).post('/api/configs').set(auth).send(monitor);
    expect(created.status).toBe(201);
    expect(created.body.userId).toBe(alice.id);
    const id = created.body._id as string;

    expect((await request(app).get(`/api/configs/${id}`).set(auth)).body.name).toBe('Shop');
    const edited = await request(app).put(`/api/configs/${id}`).set(auth).send({ name: 'Shop API' });
    expect(edited.body.name).toBe('Shop API');
    expect((await request(app).post(`/api/configs/${id}/pause`).set(auth)).body.paused).toBe(true);
    expect((await request(app).get('/api/configs/with-status').set(auth)).status).toBe(200);
    expect((await request(app).get(`/api/monitor/logs?apiConfigId=${id}`).set(auth)).status).toBe(200);
    expect((await request(app).get('/api/incidents').set(auth)).status).toBe(200);
    expect((await request(app).get('/api/stats/overview?range=24h').set(auth)).status).toBe(200);
    expect((await request(app).delete(`/api/configs/${id}`).set(auth)).status).toBe(200);
  });

  it('a read key can look but not change anything', async () => {
    const writer = await makeKey(alice, 'write');
    const reader = await makeKey(alice, 'read');
    const made = await request(app).post('/api/configs').set('Authorization', bearer(writer.key)).send(monitor);
    const id = made.body._id as string;
    const auth = { Authorization: bearer(reader.key) };

    expect((await request(app).get('/api/configs').set(auth)).body).toHaveLength(1);
    expect((await request(app).get(`/api/configs/${id}`).set(auth)).status).toBe(200);

    expect((await request(app).post('/api/configs').set(auth).send(monitor)).status).toBe(403);
    expect((await request(app).put(`/api/configs/${id}`).set(auth).send({ name: 'x' })).status).toBe(403);
    expect((await request(app).post(`/api/configs/${id}/pause`).set(auth)).status).toBe(403);
    expect((await request(app).delete(`/api/configs/${id}`).set(auth)).status).toBe(403);
    expect((await request(app).get(`/api/configs/${id}`).set(auth)).body.name).toBe('Shop');
  });

  it('a key only reaches its own account', async () => {
    const aliceKey = await makeKey(alice);
    const bobKey = await makeKey(bob);
    const made = await request(app).post('/api/configs').set('Authorization', bearer(aliceKey.key)).send(monitor);
    const id = made.body._id as string;

    const asBob = { Authorization: bearer(bobKey.key) };
    expect((await request(app).get('/api/configs').set(asBob)).body).toEqual([]);
    expect((await request(app).get(`/api/configs/${id}`).set(asBob)).status).toBe(404);
    expect((await request(app).delete(`/api/configs/${id}`).set(asBob)).status).toBe(404);
  });

  it('cannot reach account, key, alert or settings routes', async () => {
    const { key } = await makeKey(alice, 'write');
    const auth = { Authorization: bearer(key) };
    const blocked: Array<[string, string]> = [
      ['get', '/api/auth/me'],
      ['get', '/api/keys'],
      ['post', '/api/keys'],
      ['get', '/api/settings'],
      ['put', '/api/settings'],
      ['get', '/api/alerts/channels'],
      ['post', '/api/alerts/channels'],
      ['get', '/api/status-page'],
      ['put', '/api/status-page'],
      ['post', '/api/test'],
      ['post', '/api/events/ticket'],
    ];
    for (const [method, url] of blocked) {
      const res = await (request(app) as any)[method](url).set(auth).send({});
      expect(res.status, `${method} ${url}`).toBe(401);
    }
    expect(await ApiKeyModel.countDocuments()).toBe(1);
  });

  it('rejects unknown and malformed keys with 401', async () => {
    const { key } = await makeKey(alice);
    const tampered = key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A');
    for (const header of [bearer(tampered), bearer('asn_short'), 'Bearer ', 'Bearer', `Bearer ${key} extra`]) {
      const res = await request(app).get('/api/configs').set('Authorization', header);
      expect(res.status, header).toBe(401);
    }
    const res = await request(app).get('/api/configs').set('Authorization', bearer(tampered));
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it('judges a request with a Bearer header by the key alone', async () => {
    const res = await request(app).get('/api/configs').set('Cookie', alice.cookie).set('Authorization', bearer('asn_' + 'x'.repeat(43)));
    expect(res.status).toBe(401);
    // A header that is not Bearer is ignored, and the session works as usual.
    const basic = await request(app).get('/api/configs').set('Cookie', alice.cookie).set('Authorization', 'Basic abc');
    expect(basic.status).toBe(200);
  });

  it('records when a key was last used', async () => {
    const { id, key } = await makeKey(alice);
    expect((await ApiKeyModel.findById(id))?.lastUsedAt).toBeUndefined();
    await request(app).get('/api/configs').set('Authorization', bearer(key));
    await new Promise((r) => setTimeout(r, 50)); // the write is not awaited by the request
    expect((await ApiKeyModel.findById(id))?.lastUsedAt).toBeInstanceOf(Date);
  });

  it('the cookie session still works for the same routes', async () => {
    expect((await as(app, alice).post('/api/configs').send(monitor)).status).toBe(201);
  });
});

describe('rate limits', () => {
  it('limits each key on its own, and not sessions', async () => {
    const limited = createApp({ apiKeyLimits: { perKeyPerMinute: 3, failedPerIp: 100 } });
    const a = await makeKey(alice);
    const b = await makeKey(bob);
    const get = (key: string) => request(limited).get('/api/configs').set('Authorization', bearer(key));

    for (let i = 0; i < 3; i++) expect((await get(a.key)).status).toBe(200);
    const blocked = await get(a.key);
    expect(blocked.status).toBe(429);
    expect(blocked.headers['ratelimit-limit']).toBeDefined();
    expect((await get(b.key)).status).toBe(200);
    expect((await as(limited, alice).get('/api/configs')).status).toBe(200);
  });

  it('blocks an address that keeps sending wrong keys, but only counts the wrong ones', async () => {
    const limited = createApp({ apiKeyLimits: { perKeyPerMinute: 100, failedPerIp: 3 } });
    const { key } = await makeKey(alice);
    const fake = 'asn_' + 'y'.repeat(43);

    for (let i = 0; i < 10; i++) expect((await request(limited).get('/api/configs').set('Authorization', bearer(key))).status).toBe(200);
    for (let i = 0; i < 3; i++) expect((await request(limited).get('/api/configs').set('Authorization', bearer(fake))).status).toBe(401);
    expect((await request(limited).get('/api/configs').set('Authorization', bearer(fake))).status).toBe(429);
    // Sessions from the same address are not affected.
    expect((await as(limited, alice).get('/api/configs')).status).toBe(200);
  });

  it('does not count requests with a valid key that end in an error', async () => {
    const limited = createApp({ apiKeyLimits: { perKeyPerMinute: 100, failedPerIp: 2 } });
    const { key } = await makeKey(alice);
    for (let i = 0; i < 5; i++) {
      const res = await request(limited).get('/api/configs/000000000000000000000000').set('Authorization', bearer(key));
      expect(res.status).toBe(404);
    }
  });
});
