import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Application } from 'express';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ImportError, parseImport } from '../src/services/monitorImport.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const names = (list: { name: string }[]) => list.map((c) => c.name);
const reasonFor = (list: { name: string; reason: string }[], name: string) => list.find((s) => s.name === name)?.reason;

const postman = {
  info: { name: 'Shop', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [
    { key: 'baseUrl', value: 'https://api.shop.example.com' },
    { key: 'token', value: 'abc123' },
  ],
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
  item: [
    {
      name: 'Health',
      request: {
        method: 'GET',
        url: { raw: '{{baseUrl}}/health?verbose=1&debug=1', query: [{ key: 'verbose', value: '1' }, { key: 'debug', value: '1', disabled: true }] },
        header: [{ key: 'Accept', value: 'application/json' }, { key: 'X-Off', value: 'no', disabled: true }],
      },
    },
    {
      name: 'Orders',
      item: [
        { name: 'List orders', request: { method: 'GET', url: '{{baseUrl}}/orders?page=1&sort=new' } },
        { name: 'Create order', request: { method: 'POST', url: '{{baseUrl}}/orders', header: [{ key: 'Content-Type', value: 'application/json' }], body: { mode: 'raw', raw: '{"sku":"A1","qty":2}' } } },
        { name: 'Create with variable', request: { method: 'POST', url: '{{baseUrl}}/orders', body: { mode: 'raw', raw: '{"qty":{{qty}}}' } } },
        { name: 'Get order', request: { method: 'GET', url: '{{baseUrl}}/orders/:id' } },
        { name: 'Get order 7', request: { method: 'GET', url: { raw: '{{baseUrl}}/orders/:id', variable: [{ key: 'id', value: '7' }] } } },
        { name: 'Patch order', request: { method: 'PATCH', url: '{{baseUrl}}/orders/1' } },
        { name: 'Other host', request: { method: 'GET', url: '{{authHost}}/me' } },
        { name: 'Upload', request: { method: 'POST', url: '{{baseUrl}}/upload', body: { mode: 'formdata', formdata: [] } } },
        { name: 'Public', request: { auth: { type: 'noauth' }, method: 'GET', url: '{{baseUrl}}/public' } },
        { name: 'Oauth', request: { auth: { type: 'oauth2', oauth2: [] }, method: 'GET', url: '{{baseUrl}}/oauth' } },
        { name: 'Key in query', request: { auth: { type: 'apikey', apikey: [{ key: 'key', value: 'api_key' }, { key: 'value', value: 'k-1' }, { key: 'in', value: 'query' }] }, method: 'GET', url: '{{baseUrl}}/k' } },
        { name: 'Basic', request: { auth: { type: 'basic', basic: [{ key: 'username', value: 'ada' }, { key: 'password', value: 'pw' }] }, method: 'GET', url: '{{baseUrl}}/b' } },
        { name: 'Not http', request: { method: 'GET', url: 'ftp://files.example.com/x' } },
      ],
    },
    { name: 'Plain string', request: 'https://plain.example.com/ping' },
  ],
};

describe('Postman collections', () => {
  it('imports GET requests with their folder path, query, headers and inherited authentication', () => {
    const r = parseImport(postman, 'auto');
    expect(r.format).toBe('postman');
    expect(names(r.candidates)).toEqual([
      'Health', 'Orders / List orders', 'Orders / Get order 7', 'Orders / Public', 'Orders / Key in query', 'Orders / Basic', 'Plain string',
    ]);

    const health = r.candidates[0]!;
    expect(health).toMatchObject({ method: 'GET', url: 'https://api.shop.example.com/health', queryParams: { verbose: '1' } });
    expect(health.headers).toEqual({ Accept: 'application/json', Authorization: 'Bearer abc123' });

    expect(r.candidates[1]!.queryParams).toEqual({ page: '1', sort: 'new' });
    expect(r.candidates[2]!.url).toBe('https://api.shop.example.com/orders/7');
    expect(r.candidates[3]!.headers).toEqual({}); // noauth overrides the collection's
    expect(r.candidates[4]).toMatchObject({ queryParams: { api_key: 'k-1' }, headers: {} });
    expect(r.candidates[5]!.headers.Authorization).toBe(`Basic ${Buffer.from('ada:pw').toString('base64')}`);
    expect(r.candidates[6]).toMatchObject({ method: 'GET', url: 'https://plain.example.com/ping' });
  });

  it('says why it skipped the rest', () => {
    const r = parseImport(postman, 'auto');
    expect(reasonFor(r.skipped, 'Orders / Create order')).toContain('POST requests are not imported unless you ask');
    expect(reasonFor(r.skipped, 'Orders / Get order')).toContain('path parameter');
    expect(reasonFor(r.skipped, 'Orders / Patch order')).toContain('PATCH requests are not supported');
    expect(reasonFor(r.skipped, 'Orders / Other host')).toContain('{{authHost}}');
    expect(reasonFor(r.skipped, 'Orders / Oauth')).toContain('oauth2 authentication');
    expect(reasonFor(r.skipped, 'Orders / Not http')).toContain('not an http or https address');
  });

  it('imports POST requests with their JSON body only when asked', () => {
    const r = parseImport(postman, 'postman', { includeUnsafeMethods: true });
    const create = r.candidates.find((c) => c.name === 'Orders / Create order')!;
    expect(create).toMatchObject({ method: 'POST', body: { sku: 'A1', qty: 2 } });
    expect(create.headers['Content-Type']).toBe('application/json');
    expect(reasonFor(r.skipped, 'Orders / Create with variable')).toContain('{{qty}}');
    expect(reasonFor(r.skipped, 'Orders / Upload')).toContain('formdata body is not supported');
  });

  it('keeps a raw body that is not JSON as text', () => {
    const doc = { info: { name: 'x', schema: 'collection' }, item: [{ name: 'Ping', request: { method: 'POST', url: 'https://x.example.com/p', body: { mode: 'raw', raw: 'ping=1' } } }] };
    expect(parseImport(doc, 'auto', { includeUnsafeMethods: true }).candidates[0]!.body).toBe('ping=1');
  });

  it('reports a collection with nothing usable as an empty result, not an error', () => {
    const r = parseImport({ info: { name: 'Empty', schema: 'x/collection.json' }, item: [] }, 'auto');
    expect(r).toMatchObject({ candidates: [], skipped: [] });
  });
});

const openapi = {
  openapi: '3.0.3',
  info: { title: 'Shop', version: '1' },
  servers: [{ url: 'https://{env}.example.com/v1/', variables: { env: { default: 'api' } } }],
  security: [{ bearerAuth: [] }],
  paths: {
    '/health': { get: { summary: 'Health check', security: [] } },
    '/users/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', example: '42' } }],
      get: { operationId: 'getUser' },
      delete: { summary: 'Delete user' },
    },
    '/orders/{orderId}': { get: { summary: 'Get order', parameters: [{ name: 'orderId', in: 'path', required: true, schema: { type: 'string' } }] } },
    '/search': {
      get: {
        summary: 'Search',
        parameters: [
          { name: 'q', in: 'query', required: true, schema: { type: 'string', default: 'test' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 10 } },
          { name: 'X-Tenant', in: 'header', required: true, schema: { type: 'string', enum: ['acme', 'globex'] } },
        ],
      },
    },
    '/page': { get: { summary: 'Paged', parameters: [{ $ref: '#/components/parameters/Page' }] } },
    '/old': { get: { summary: 'Old', deprecated: true } },
    '/items': { post: { summary: 'Create item', requestBody: { required: true, content: { 'application/json': { example: { name: 'x' } } } } } },
    '/things': { post: { summary: 'Create thing', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } } } },
    '/token': { get: { summary: 'Token', parameters: [{ name: 'key', in: 'query', required: true, schema: { type: 'string' } }] } },
  },
  components: { parameters: { Page: { name: 'page', in: 'query', required: true, schema: { type: 'integer', example: 1 } } } },
};

describe('OpenAPI descriptions', () => {
  it('imports GET operations on the server address, with example values for what they need', () => {
    const r = parseImport(openapi, 'auto');
    expect(r.format).toBe('openapi');
    expect(names(r.candidates)).toEqual(['Health check', 'getUser', 'Search', 'Paged']);
    expect(r.candidates[0]!.url).toBe('https://api.example.com/v1/health');
    expect(r.candidates[1]!.url).toBe('https://api.example.com/v1/users/42');
    expect(r.candidates[2]).toMatchObject({ url: 'https://api.example.com/v1/search', queryParams: { q: 'test' }, headers: { 'X-Tenant': 'acme' } });
    expect(r.candidates[3]!.queryParams).toEqual({ page: '1' }); // through a $ref
  });

  it('says why it skipped the rest', () => {
    const r = parseImport(openapi, 'auto');
    expect(reasonFor(r.skipped, 'Delete user')).toContain('DELETE requests are not imported unless you ask');
    expect(reasonFor(r.skipped, 'Get order')).toContain('{orderId}');
    expect(reasonFor(r.skipped, 'Old')).toContain('deprecated');
    expect(reasonFor(r.skipped, 'Token')).toContain('query parameter key');
    expect(reasonFor(r.skipped, 'Create item')).toContain('not imported unless you ask');
  });

  it('with unsafe methods: uses the example body, skips what has none', () => {
    const r = parseImport(openapi, 'auto', { includeUnsafeMethods: true });
    expect(r.candidates.find((c) => c.name === 'Create item')).toMatchObject({ method: 'POST', body: { name: 'x' } });
    expect(r.candidates.find((c) => c.name === 'Delete user')).toMatchObject({ method: 'DELETE', url: 'https://api.example.com/v1/users/42' });
    expect(reasonFor(r.skipped, 'Create thing')).toContain('no example');
  });

  it('warns about operations that need authentication, which the import cannot supply', () => {
    const r = parseImport(openapi, 'auto');
    // Health check opts out with security: []; getUser, Search and Paged inherit the global requirement
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/^3 of these operations need authentication/);
  });

  it('reads YAML', () => {
    const yaml = ['openapi: 3.0.0', 'info: { title: Y, version: "1" }', 'servers:', '  - url: https://y.example.com', 'paths:', '  /ping:', '    get:', '      summary: Ping'].join('\n');
    expect(parseImport(yaml, 'auto').candidates).toMatchObject([{ name: 'Ping', url: 'https://y.example.com/ping' }]);
  });

  it('reads Swagger 2', () => {
    const swagger = { swagger: '2.0', host: 'api.old.example.com', basePath: '/v2', schemes: ['https'], paths: { '/pets/{id}': { get: { summary: 'Pet', parameters: [{ name: 'id', in: 'path', required: true, type: 'integer', default: 1 }] } } } };
    expect(parseImport(swagger, 'auto').candidates).toMatchObject([{ url: 'https://api.old.example.com/v2/pets/1' }]);
  });

  it('needs an absolute server address, which can be given', () => {
    const relative = { openapi: '3.0.0', info: {}, servers: [{ url: '/v1' }], paths: { '/a': { get: { summary: 'A' } } } };
    expect(() => parseImport(relative, 'auto')).toThrow(/absolute server address/);
    expect(() => parseImport({ ...relative, servers: undefined }, 'auto')).toThrow(ImportError);
    expect(parseImport(relative, 'auto', { baseUrl: 'https://real.example.com/api/' }).candidates[0]!.url).toBe('https://real.example.com/api/a');
  });
});

describe('what is not importable', () => {
  it.each([
    ['empty text', ''],
    ['not a document', '{{{{'],
    ['a plain word', 'hello'],
    ['an array', '[1,2]'],
    ['an unknown object', '{"a":1}'],
    ['null', null],
    ['a number', 7],
  ])('refuses %s', (_name, source) => {
    expect(() => parseImport(source, 'auto')).toThrow(ImportError);
  });

  it('refuses a format that does not match the file', () => {
    expect(() => parseImport(postman, 'openapi')).toThrow(/Postman collection, not an OpenAPI/);
    expect(() => parseImport(openapi, 'postman')).toThrow(/OpenAPI description, not a Postman/);
  });

  it('survives a YAML bomb', () => {
    const bomb = ['a: &a [x,x,x,x,x,x,x,x,x]', ...'bcdefghij'.split('').map((k, i) => `${k}: &${k} [${Array(9).fill(`*${i === 0 ? 'a' : 'bcdefghij'[i - 1]}`).join(',')}]`)].join('\n');
    expect(() => parseImport(bomb, 'auto')).toThrow(ImportError);
  });
});

// ------------------------------------------------------------------ the endpoint

let app: Application;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  app = (await import('../src/app.js')).createApp({ apiKeyLimits: { perKeyPerMinute: 10_000, failedPerIp: 10_000 } });
  await connectTestDb('import');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
});

const simpleOpenApi = (count: number) => ({
  openapi: '3.0.0', info: {}, servers: [{ url: 'https://many.example.com' }],
  paths: Object.fromEntries(Array.from({ length: count }, (_, i) => [`/p${i}`, { get: { summary: `Path ${i}` } }])),
});

describe('POST /api/configs/import', () => {
  it('previews with dryRun and creates nothing', async () => {
    const res = await as(app, alice).post('/api/configs/import').send({ source: postman, dryRun: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ format: 'postman', dryRun: true });
    expect(res.body.monitors).toHaveLength(7);
    expect(res.body.monitors[0]).toEqual({ name: 'Health', method: 'GET', url: 'https://api.shop.example.com/health' });
    expect(res.body.skipped.length).toBeGreaterThan(5);
    expect(await ApiConfigModel.countDocuments()).toBe(0);
  });

  it('creates the monitors, with secrets encrypted and the chosen interval', async () => {
    const res = await as(app, alice).post('/api/configs/import').send({ source: JSON.stringify(postman), intervalMin: 15 });
    expect(res.status).toBe(201);
    expect(res.body.monitors).toHaveLength(7);
    expect(res.body.monitors.every((m: { id: string }) => /^[0-9a-f]{24}$/.test(m.id))).toBe(true);

    const stored = await ApiConfigModel.find({ userId: alice.id }).sort({ createdAt: 1 }).lean();
    expect(stored).toHaveLength(7);
    expect(stored[0]).toMatchObject({ name: 'Health', method: 'GET', url: 'https://api.shop.example.com/health', intervalMin: 15, paused: false });
    const auth = (stored[0]!.headers as unknown as Record<string, string>).Authorization!;
    expect(auth.startsWith('enc:v1:')).toBe(true);
    expect(JSON.stringify(stored)).not.toContain('abc123'); // the token is not stored in the clear

    // and they come back masked, like any monitor
    const list = (await as(app, alice).get('/api/configs')).body as Array<{ name: string; headers: Record<string, string> }>;
    expect(list.find((m) => m.name === 'Health')!.headers.Authorization).toBe('********');
  });

  it('imports unsafe methods only when asked, with their body', async () => {
    const res = await as(app, alice).post('/api/configs/import').send({ source: postman, includeUnsafeMethods: true });
    expect(res.status).toBe(201);
    const created = await ApiConfigModel.findOne({ name: 'Orders / Create order' }).lean();
    expect(created).toMatchObject({ method: 'POST', body: { sku: 'A1', qty: 2 } });
  });

  it('does not create the same monitor twice', async () => {
    await as(app, alice).post('/api/configs/import').send({ source: postman });
    const again = await as(app, alice).post('/api/configs/import').send({ source: postman });
    expect(again.body.monitors).toHaveLength(0);
    expect(again.body.skipped.filter((s: { reason: string }) => s.reason.includes('already have')).length).toBe(7);
    expect(await ApiConfigModel.countDocuments({ userId: alice.id })).toBe(7);
    // another account has its own monitors
    const other = await as(app, bob).post('/api/configs/import').send({ source: postman });
    expect(other.body.monitors).toHaveLength(7);
  });

  it('stops at the monitor limit and says which were left out', async () => {
    const res = await as(app, alice).post('/api/configs/import').send({ source: simpleOpenApi(13) });
    expect(res.status).toBe(201);
    expect(res.body.monitors).toHaveLength(10);
    expect(res.body.skipped).toHaveLength(3);
    expect(res.body.skipped[0].reason).toContain('limit of 10 monitors');
    expect(await ApiConfigModel.countDocuments({ userId: alice.id })).toBe(10);
  });

  it('uses the base URL that was given', async () => {
    const relative = { openapi: '3.0.0', info: {}, servers: [{ url: '/v1' }], paths: { '/a': { get: { summary: 'A' } } } };
    const without = await as(app, alice).post('/api/configs/import').send({ source: relative });
    expect(without.status).toBe(400);
    expect(without.body.message).toContain('base URL');
    const withBase = await as(app, alice).post('/api/configs/import').send({ source: relative, baseUrl: 'https://real.example.com' });
    expect(withBase.status).toBe(201);
    expect(withBase.body.monitors[0].url).toBe('https://real.example.com/a');
  });

  it('refuses bad requests', async () => {
    const bad: object[] = [
      {},
      { source: '' },
      { source: 'nonsense nonsense' },
      { source: postman, format: 'openapi' },
      { source: postman, format: 'xml' },
      { source: postman, intervalMin: 2 },
      { source: postman, intervalMin: '5' },
      { source: postman, dryRun: 'yes' },
      { source: postman, includeUnsafeMethods: 1 },
      { source: openapi, baseUrl: 'ftp://x' },
    ];
    for (const body of bad) {
      const res = await as(app, alice).post('/api/configs/import').send(body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(typeof res.body.message).toBe('string');
    }
    expect(await ApiConfigModel.countDocuments()).toBe(0);
  });

  it('accepts a file larger than other requests may be, up to 1 MB', async () => {
    const big = { ...postman, info: { ...postman.info, description: 'x'.repeat(300_000) } };
    expect((await as(app, alice).post('/api/configs/import').send({ source: big, dryRun: true })).status).toBe(200);
    const tooBig = { ...postman, info: { ...postman.info, description: 'x'.repeat(1_100_000) } };
    expect((await as(app, alice).post('/api/configs/import').send({ source: tooBig, dryRun: true })).status).toBe(413);
    // the general limit still applies elsewhere
    expect((await as(app, alice).post('/api/configs').send({ name: 'x', method: 'GET', url: 'https://x.example.com', body: 'y'.repeat(300_000) })).status).toBe(413);
  });

  it('needs a login, checked before the file is read', async () => {
    const res = await request(app).post('/api/configs/import').send({ source: postman });
    expect(res.status).toBe(401);
    const noCsrf = await request(app).post('/api/configs/import').set('Cookie', alice.cookie).send({ source: postman });
    expect(noCsrf.status).toBe(403);
  });

  it('works with a write key, from any origin like the other key routes, and not with a read key', async () => {
    const write = (await as(app, alice).post('/api/keys').send({ name: 'ci', scope: 'write' })).body.key as string;
    const read = (await as(app, alice).post('/api/keys').send({ name: 'ro', scope: 'read' })).body.key as string;
    expect((await request(app).post('/api/configs/import').set('Authorization', `Bearer ${read}`).send({ source: postman })).status).toBe(403);
    const res = await request(app).post('/api/configs/import').set({ Authorization: `Bearer ${write}`, Origin: 'https://docs.example.com' }).send({ source: postman, dryRun: true });
    expect(res.status).toBe(200);
    // a cookie request from another site is still refused
    const forged = await request(app).post('/api/configs/import').set({ Cookie: alice.cookie, 'X-CSRF-Token': alice.csrf, Origin: 'https://evil.example' }).send({ source: postman });
    expect(forged.status).toBe(403);
  });
});
