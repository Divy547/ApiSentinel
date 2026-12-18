import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { Application } from 'express';
import { openApiSpec, monitorCreateExample } from '../src/openapi/spec.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { HourlySummaryModel } from '../src/models/hourlySummary.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

type Json = Record<string, any>;
const spec = openApiSpec as unknown as Json;
const METHODS = ['get', 'put', 'post', 'delete'] as const;

/** Every operation of the document: [path, method, operation]. */
const operations: Array<[string, string, Json]> = Object.entries(spec.paths as Json).flatMap(([path, item]) =>
  METHODS.filter((m) => item[m]).map((m) => [path, m, item[m]] as [string, string, Json])
);

// Objects that do not say otherwise get additionalProperties: false, so a field the API returns but the
// document does not describe fails the test. (The published document stays open, as is usual.)
function strictCopy(node: unknown): any {
  if (Array.isArray(node)) return node.map(strictCopy);
  if (node && typeof node === 'object') {
    const copy: Json = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, strictCopy(v)]));
    if (copy.type === 'object' && copy.properties && copy.additionalProperties === undefined) copy.additionalProperties = false;
    return copy;
  }
  return node;
}
const strictComponents = strictCopy(spec.components);
const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true });

function resolve(node: Json): Json {
  if (!node.$ref) return node;
  const [, , group, name] = (node.$ref as string).split('/');
  return strictComponents[group!][name!];
}

/** The schema the document gives for an answer, or undefined when it documents none. */
function documentedSchema(path: string, method: string, status: number) {
  const op = (spec.paths as Json)[path][method] as Json;
  const documented = op.responses[status];
  if (!documented) return undefined;
  return resolve(documented).content?.['application/json']?.schema as Json | undefined;
}

/** Fails unless the answer is one the document describes, with a body that matches its schema. */
function expectDocumented(res: request.Response, path: string, method: string) {
  const schema = documentedSchema(path, method, res.status);
  expect(schema, `${method.toUpperCase()} ${path} answered ${res.status}, which the document does not describe`).toBeDefined();
  const validate = ajv.compile({ ...strictCopy(schema), components: strictComponents });
  const valid = validate(res.body);
  expect(valid, `${method.toUpperCase()} ${path} ${res.status}: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(res.body).slice(0, 400)}`).toBe(true);
}

let app: Application;
let alice: TestUser;
let bob: TestUser;
let key: string;
let readKey: string;

beforeAll(async () => {
  app = (await import('../src/app.js')).createApp({ apiKeyLimits: { perKeyPerMinute: 10_000, failedPerIp: 10_000 } });
  await connectTestDb('openapi');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
  key = (await as(app, alice).post('/api/keys').send({ name: 'script', scope: 'write' })).body.key;
  readKey = (await as(app, alice).post('/api/keys').send({ name: 'viewer', scope: 'read' })).body.key;
});

const withKey = (k: string) => ({ Authorization: `Bearer ${k}` });

describe('the document', () => {
  it('is served without a login', async () => {
    const res = await request(app).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(res.body.openapi).toBe('3.1.0');
    expect(res.body.info.title).toBeTruthy();
    expect(Object.keys(res.body.paths).length).toBeGreaterThan(5);
  });

  it('is well formed: references resolve, operation ids are unique, path parameters are declared', () => {
    const refs: string[] = [];
    (function walk(node: unknown) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) (k === '$ref' && typeof v === 'string' ? refs.push(v) : walk(v));
      }
    })(spec);
    expect(refs.length).toBeGreaterThan(10);
    for (const r of refs) {
      const target = r.replace(/^#\//, '').split('/').reduce<any>((n, part) => n?.[part], spec);
      expect(target, `unresolved reference ${r}`).toBeDefined();
    }

    const ids = operations.map(([, , op]) => op.operationId);
    expect(new Set(ids).size).toBe(ids.length);

    for (const [path, method, op] of operations) {
      const declared = [...(spec.paths[path].parameters ?? []), ...(op.parameters ?? [])].filter((p: Json) => p.in === 'path').map((p: Json) => p.name);
      const used = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      expect(declared.sort(), `${method} ${path}`).toEqual(used.sort());
      expect(Object.keys(op.responses).some((s) => s.startsWith('2')), `${method} ${path} has no success response`).toBe(true);
      expect(op.summary, `${method} ${path}`).toBeTruthy();
    }
  });

  it('lists every field of an object schema as a property when it marks it required', () => {
    for (const [name, schema] of Object.entries<Json>(spec.components.schemas)) {
      for (const field of schema.required ?? []) {
        expect(Object.keys(schema.properties ?? {}), `${name}.${field}`).toContain(field);
      }
    }
  });
});

describe('the docs page', () => {
  it('is public and loads a pinned, hash-checked script under a strict policy', async () => {
    const res = await request(app).get('/api/docs');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toMatch(/swagger-ui-dist@\d+\.\d+\.\d+\/swagger-ui-bundle\.js"\s+integrity="sha384-[A-Za-z0-9+/=]+"/);
    expect(res.text).toMatch(/swagger-ui\.css"\s+integrity="sha384-/);
    // No inline script, which is what lets the policy forbid it
    expect(res.text.match(/<script(?![^>]*\ssrc=)[^>]*>/g)).toBeNull();
    const csp = res.headers['content-security-policy']!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self' https://cdn.jsdelivr.net");
    expect(csp).not.toContain("script-src 'self' https://cdn.jsdelivr.net 'unsafe");
    expect(csp).toContain("frame-ancestors 'none'");

    const init = await request(app).get('/api/docs/init.js');
    expect(init.status).toBe(200);
    expect(init.text).toContain('/api/openapi.json');
  });
});

describe('the document matches the API', () => {
  it("every documented operation exists and answers in a way the document describes", async () => {
    const fakeId = '000000000000000000000000';
    for (const [path, method, op] of operations) {
      const url = path.replace('{id}', fakeId) + (path === '/api/monitor/logs' ? `?apiConfigId=${fakeId}` : '');
      const req = (request(app) as any)[method](url);
      if (op.security?.length !== 0) req.set(withKey(key));
      const res: request.Response = await (method === 'get' || method === 'delete' ? req : req.send({}));
      // A route that does not exist is answered by Express itself with an HTML page
      expect(res.type, `${method.toUpperCase()} ${path} is documented but not served`).toBe('application/json');
      expectDocumented(res, path, method);
    }
  });

  it('a script can create a monitor from the documented example, using only a key', async () => {
    // What the document tells a script to send
    const example = spec.paths['/api/configs'].post.requestBody.content['application/json'].example;
    expect(example).toEqual(monitorCreateExample);
    expect(spec.info.description).toContain(JSON.stringify(example));

    const res = await request(app).post('/api/configs').set(withKey(key)).send(example);
    expect(res.status).toBe(201);
    expectDocumented(res, '/api/configs', 'post');
    expect(res.body).toMatchObject({ name: 'Checkout API', intervalMin: 5, rules: { expectedStatus: [200], maxResponseTimeMs: 1500 } });
  });

  it('monitors: create, list, read, change, pause, resume, delete', async () => {
    const created = await request(app).post('/api/configs').set(withKey(key)).send({
      ...monitorCreateExample, headers: { 'X-Token': 'secret' }, queryParams: { a: '1' }, body: { x: [1, 2] }, alertChannelIds: null,
    });
    expect(created.status).toBe(201);
    expectDocumented(created, '/api/configs', 'post');
    const id = created.body._id as string;

    for (const [path, url] of [['/api/configs', '/api/configs'], ['/api/configs/{id}', `/api/configs/${id}`], ['/api/configs/with-status', '/api/configs/with-status']] as const) {
      const res = await request(app).get(url).set(withKey(readKey));
      expect(res.status).toBe(200);
      expectDocumented(res, path, 'get');
    }

    const put = await request(app).put(`/api/configs/${id}`).set(withKey(key)).send({ intervalMin: 15, rules: {} });
    expect(put.status).toBe(200);
    expectDocumented(put, '/api/configs/{id}', 'put');
    for (const action of ['pause', 'resume'] as const) {
      const res = await request(app).post(`/api/configs/${id}/${action}`).set(withKey(key));
      expect(res.status).toBe(200);
      expectDocumented(res, `/api/configs/{id}/${action}`, 'post');
    }
    const del = await request(app).delete(`/api/configs/${id}`).set(withKey(key));
    expect(del.status).toBe(200);
    expectDocumented(del, '/api/configs/{id}', 'delete');
  });

  it('checks, incidents, alerts and statistics, with data in them', async () => {
    const created = await request(app).post('/api/configs').set(withKey(key)).send(monitorCreateExample);
    const id = created.body._id as string;
    const now = Date.now();

    await ApiMonitorLogModel.create([
      { apiConfigId: id, isUp: false, statusCode: 503, responseTime: 120, error: 'HTTP 503', checkedAt: new Date(now - 60_000), slot: new Date(now - 60_000),
        failures: [{ rule: 'expectedStatus', expected: '200', actual: '503', message: 'Expected status 200, got 503' }] },
      { apiConfigId: id, isUp: false, responseTime: 10_000, error: 'timeout of 10000ms exceeded', checkedAt: new Date(now - 120_000), slot: new Date(now - 120_000) },
      { apiConfigId: id, isUp: true, statusCode: 200, responseTime: 80, checkedAt: new Date(now - 180_000), slot: new Date(now - 180_000) },
    ]);
    const withStatus = await request(app).get('/api/configs/with-status').set(withKey(key));
    expect(withStatus.body[0].latest.statusCode).toBe(503);
    expectDocumented(withStatus, '/api/configs/with-status', 'get');

    const page1 = await request(app).get(`/api/monitor/logs?apiConfigId=${id}&limit=2`).set(withKey(key));
    expect(page1.body.logs).toHaveLength(2);
    expect(typeof page1.body.nextCursor).toBe('string');
    expectDocumented(page1, '/api/monitor/logs', 'get');
    const page2 = await request(app).get(`/api/monitor/logs?apiConfigId=${id}&limit=2&before=${page1.body.nextCursor}`).set(withKey(key));
    expect(page2.body.nextCursor).toBeNull();
    expectDocumented(page2, '/api/monitor/logs', 'get');
    const down = await request(app).get(`/api/monitor/logs?apiConfigId=${id}&status=down&q=timeout`).set(withKey(key));
    expect(down.body.total).toBe(1);

    const incident = await IncidentModel.create({
      userId: alice.id, apiConfigId: id, status: 'resolved', startedAt: new Date(now - 120_000), openedAt: new Date(now - 60_000),
      resolvedAt: new Date(now - 30_000), cause: 'timeout of 10000ms exceeded',
      events: [{ type: 'first_failure', at: new Date(now - 120_000), message: 'First failed check' }, { type: 'recovered', at: new Date(now - 30_000), message: 'Back up' }],
    });
    await IncidentModel.create({ userId: alice.id, apiConfigId: id, status: 'open', startedAt: new Date(now - 5000), openedAt: new Date(now - 1000), cause: 'HTTP 503' });
    await DeliveryModel.create({ userId: alice.id, kind: 'incident_opened', channelType: 'webhook', channelName: 'Ops hook', incidentId: incident._id, status: 'failed', attempts: 3, lastError: 'HTTP 500' });

    const list = await request(app).get('/api/incidents').set(withKey(readKey));
    expect(list.body).toHaveLength(2);
    expectDocumented(list, '/api/incidents', 'get');
    const open = await request(app).get('/api/incidents?status=open').set(withKey(readKey));
    expect(open.body).toHaveLength(1);
    const detail = await request(app).get(`/api/incidents/${incident.id}`).set(withKey(readKey));
    expect(detail.status).toBe(200);
    expect(detail.body.checks.length).toBeGreaterThan(0);
    expect(detail.body.alerts).toHaveLength(1);
    expectDocumented(detail, '/api/incidents/{id}', 'get');

    const hour = new Date(Math.floor(now / 3_600_000) * 3_600_000 - 3_600_000);
    await HourlySummaryModel.create({ apiConfigId: id, hour, checks: 10, failures: 2, answered: 8, sumResponseMs: 800, maxResponseMs: 300, p95ResponseMs: 250, buckets: Array(13).fill(0) });
    for (const range of ['24h', '7d', '30d']) {
      const overview = await request(app).get(`/api/stats/overview?range=${range}`).set(withKey(readKey));
      expect(overview.body.points.length).toBeGreaterThan(0);
      expectDocumented(overview, '/api/stats/overview', 'get');
      const one = await request(app).get(`/api/stats/monitors/${id}?range=${range}`).set(withKey(readKey));
      expect(one.body.totals.uptimePct).toBe(80);
      expectDocumented(one, '/api/stats/monitors/{id}', 'get');
    }
  });

  it('import', async () => {
    const example = spec.paths['/api/configs/import'].post.requestBody.content['application/json'].example;
    const dry = await request(app).post('/api/configs/import').set(withKey(key)).send(example);
    expect(dry.status).toBe(200);
    expect(dry.body.monitors).toHaveLength(1);
    expectDocumented(dry, '/api/configs/import', 'post');

    const real = await request(app).post('/api/configs/import').set(withKey(key)).send({ ...example, dryRun: false });
    expect(real.status).toBe(201);
    expect(real.body.monitors[0].id).toMatch(/^[0-9a-f]{24}$/);
    expectDocumented(real, '/api/configs/import', 'post');

    const again = await request(app).post('/api/configs/import').set(withKey(key)).send({ ...example, dryRun: false });
    expect(again.body.skipped).toHaveLength(1);
    expectDocumented(again, '/api/configs/import', 'post');

    const tooBig = await request(app).post('/api/configs/import').set(withKey(key)).send({ source: 'x'.repeat(1_200_000) });
    expect(tooBig.status).toBe(413);
    expectDocumented(tooBig, '/api/configs/import', 'post');
  });

  it('maintenance windows', async () => {
    const monitorId = (await request(app).post('/api/configs').set(withKey(key)).send(monitorCreateExample)).body._id as string;
    const example = spec.paths['/api/maintenance'].post.requestBody.content['application/json'].example;
    // The example is for a fixed day; move it into the future so the API accepts it
    const soon = { ...example, startsAt: new Date(Date.now() + 3_600_000).toISOString(), endsAt: new Date(Date.now() + 7_200_000).toISOString(), apiConfigIds: [monitorId] };
    const created = await request(app).post('/api/maintenance').set(withKey(key)).send(soon);
    expect(created.status).toBe(201);
    expectDocumented(created, '/api/maintenance', 'post');

    const list = await request(app).get('/api/maintenance').set(withKey(readKey));
    expect(list.body).toHaveLength(1);
    expectDocumented(list, '/api/maintenance', 'get');

    const put = await request(app).put(`/api/maintenance/${created.body.id}`).set(withKey(key)).send({ endsAt: new Date(Date.now() + 10_800_000).toISOString() });
    expect(put.status).toBe(200);
    expectDocumented(put, '/api/maintenance/{id}', 'put');

    const bad = await request(app).post('/api/maintenance').set(withKey(key)).send({ name: 'x' });
    expect(bad.status).toBe(400);
    expectDocumented(bad, '/api/maintenance', 'post');

    const del = await request(app).delete(`/api/maintenance/${created.body.id}`).set(withKey(key));
    expectDocumented(del, '/api/maintenance/{id}', 'delete');
  });

  it('test alerts', async () => {
    const created = await request(app).post('/api/configs').set(withKey(key)).send(monitorCreateExample);
    const id = created.body._id as string;
    const sent = await request(app).post(`/api/configs/${id}/test-alert`).set(withKey(key));
    expect(sent.status).toBe(200);
    expect(sent.body.results.length).toBeGreaterThan(0);
    expectDocumented(sent, '/api/configs/{id}/test-alert', 'post');

    // With every channel switched off there is nowhere to send to
    const channels = (await as(app, alice).get('/api/alerts/channels')).body as Array<{ id: string }>;
    for (const c of channels) await as(app, alice).put(`/api/alerts/channels/${c.id}`).send({ enabled: false });
    const none = await request(app).post(`/api/configs/${id}/test-alert`).set(withKey(key));
    expect(none.status).toBe(400);
    expectDocumented(none, '/api/configs/{id}/test-alert', 'post');
  });

  it('the errors it describes', async () => {
    const created = await request(app).post('/api/configs').set(withKey(key)).send(monitorCreateExample);
    const id = created.body._id as string;
    const cases: Array<[request.Response, number, string, string]> = [
      [await request(app).post('/api/configs').set(withKey(key)).send({ ...monitorCreateExample, url: 'ftp://x' }), 400, '/api/configs', 'post'],
      [await request(app).post('/api/configs').set(withKey(key)).send({ ...monitorCreateExample, rules: { maxResponseTimeMs: 'fast' } }), 400, '/api/configs', 'post'],
      [await request(app).get('/api/configs').set(withKey('asn_' + 'z'.repeat(43))), 401, '/api/configs', 'get'],
      [await request(app).get('/api/configs'), 401, '/api/configs', 'get'],
      [await request(app).post('/api/configs').set(withKey(readKey)).send(monitorCreateExample), 403, '/api/configs', 'post'],
      [await request(app).delete(`/api/configs/${id}`).set(withKey(readKey)), 403, '/api/configs/{id}', 'delete'],
      [await request(app).get(`/api/configs/${id}`).set(withKey((await as(app, bob).post('/api/keys').send({ name: 'b', scope: 'read' })).body.key)), 404, '/api/configs/{id}', 'get'],
      [await request(app).get('/api/incidents?status=bogus').set(withKey(key)), 400, '/api/incidents', 'get'],
      [await request(app).get('/api/stats/overview?range=1y').set(withKey(key)), 400, '/api/stats/overview', 'get'],
    ];
    for (const [res, status, path, method] of cases) {
      expect(res.status, `${method} ${path}`).toBe(status);
      expectDocumented(res, path, method);
    }

    // The 429 body
    const limited = (await import('../src/app.js')).createApp({ apiKeyLimits: { perKeyPerMinute: 1, failedPerIp: 100 } });
    await request(limited).get('/api/configs').set(withKey(key));
    const tooMany = await request(limited).get('/api/configs').set(withKey(key));
    expect(tooMany.status).toBe(429);
    expectDocumented(tooMany, '/api/configs', 'get');
  });

  it('health', async () => {
    const res = await request(app).get('/health');
    expectDocumented(res, '/health', 'get');
  });
});

describe('browsers and API keys', () => {
  const evil = { Origin: 'https://evil.example' };

  it('a key request from the docs page (any origin) works on the key routes, because it is judged by the key', async () => {
    const res = await request(app).post('/api/configs').set({ ...withKey(key), ...evil }).send(monitorCreateExample);
    expect(res.status).toBe(201);
  });

  it('but the exemption stops there: other routes, and cookies, still get the origin check', async () => {
    const keys = await request(app).post('/api/keys').set({ ...withKey(key), ...evil }).send({ name: 'x', scope: 'read' });
    expect(keys.status).toBe(403);
    expect(keys.body.message).toBe('Origin not allowed');
    const settings = await request(app).put('/api/settings').set({ ...withKey(key), ...evil, Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf }).send({});
    expect(settings.status).toBe(403);
    const cookie = await request(app).post('/api/configs').set({ ...evil, Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf }).send(monitorCreateExample);
    expect(cookie.status).toBe(403);
    const lookalike = await request(app).post('/api/configsx').set({ ...withKey(key), ...evil }).send({});
    expect(lookalike.status).toBe(403);
  });
});
