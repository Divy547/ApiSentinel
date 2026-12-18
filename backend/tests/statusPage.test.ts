import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { HourlySummaryModel } from '../src/models/hourlySummary.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { StatusPageModel } from '../src/models/statusPage.model.js';
import { clearStatusCache } from '../src/services/statusPage.service.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await connectTestDb('statusPage');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  clearStatusCache();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
});

const HOUR = 3_600_000;
const SECRET_URL = 'https://internal-db.corp.example/health?token=hunter2';

async function monitorFor(user: TestUser, name: string, extra: object = {}) {
  return ApiConfigModel.create({
    userId: user.id,
    name,
    method: 'GET',
    url: SECRET_URL,
    headers: { Authorization: 'Bearer very-secret' },
    intervalMin: 5,
    ...extra,
  });
}
const check = (id: Types.ObjectId, isUp: boolean, minutesAgo = 1) =>
  ApiMonitorLogModel.create({
    apiConfigId: id,
    isUp,
    statusCode: isUp ? 200 : 503,
    responseTime: 90,
    error: isUp ? null : 'connect ECONNREFUSED 10.0.0.5:5432',
    checkedAt: new Date(Date.now() - minutesAgo * 60_000),
  });
const publish = (user: TestUser, body: object) => as(app, user).put('/api/status-page').send(body);
const page = (monitors: Array<{ id: string; displayName?: string }>, extra: object = {}) => ({
  slug: 'acme',
  title: 'Acme status',
  monitors,
  ...extra,
});

describe('managing the page', () => {
  it('needs a login', async () => {
    expect((await request(app).get('/api/status-page')).status).toBe(401);
    expect((await request(app).put('/api/status-page').send({})).status).toBe(401);
    expect((await request(app).delete('/api/status-page')).status).toBe(401);
  });

  it('answers null before one exists, then creates, reads, updates and deletes it', async () => {
    const m = await monitorFor(alice, 'API');
    expect((await as(app, alice).get('/api/status-page')).body).toBeNull();

    const created = await publish(alice, page([{ id: String(m._id), displayName: 'Public API' }]));
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({
      slug: 'acme',
      title: 'Acme status',
      enabled: true,
      monitors: [{ id: String(m._id), displayName: 'Public API' }],
    });
    expect((await as(app, alice).get('/api/status-page')).body.slug).toBe('acme');

    const updated = await publish(alice, page([{ id: String(m._id) }], { slug: 'acme-2', title: 'New' }));
    expect(updated.body).toMatchObject({ slug: 'acme-2', title: 'New', monitors: [{ displayName: null }] });
    expect(await StatusPageModel.countDocuments({})).toBe(1);

    expect((await as(app, alice).delete('/api/status-page')).status).toBe(200);
    expect((await as(app, alice).get('/api/status-page')).body).toBeNull();
    expect((await as(app, alice).delete('/api/status-page')).status).toBe(404);
  });

  it('validates the address, title and monitors', async () => {
    const m = await monitorFor(alice, 'API');
    const ok = [{ id: String(m._id) }];
    for (const slug of ['ab', 'Has Space', '-lead', 'trail-', 'a'.repeat(41), 'under_score', '../x', '']) {
      expect((await publish(alice, page(ok, { slug }))).status, slug).toBe(400);
    }
    expect((await publish(alice, page(ok, { title: '' }))).status).toBe(400);
    expect((await publish(alice, page(ok, { title: 'x'.repeat(81) }))).status).toBe(400);
    expect((await publish(alice, page([]))).status).toBe(400); // published with nothing to show
    expect((await publish(alice, page([{ id: 'nope' }]))).status).toBe(400);
    expect((await publish(alice, page([...ok, ...ok]))).status).toBe(400);
    expect((await publish(alice, page([{ id: String(m._id), displayName: 'x'.repeat(61) }]))).status).toBe(400);
    expect((await publish(alice, page([{ id: String(new Types.ObjectId()) }]))).status).toBe(400);
    // an uppercase address is normalised, not refused
    expect((await publish(alice, page(ok, { slug: 'MyApp' }))).body.slug).toBe('myapp');
    // an unpublished page may have no monitors yet
    expect((await publish(alice, page([], { enabled: false }))).status).toBe(200);
  });

  it('allows at most 10 monitors', async () => {
    const ids = [];
    for (let i = 0; i < 11; i++) ids.push({ id: String((await monitorFor(alice, `m${i}`))._id) });
    expect((await publish(alice, page(ids))).status).toBe(400);
    expect((await publish(alice, page(ids.slice(0, 10)))).status).toBe(200);
  });

  it("refuses another account's monitor, and keeps pages private to their owner", async () => {
    const bobs = await monitorFor(bob, 'Bobs');
    expect((await publish(alice, page([{ id: String(bobs._id) }]))).status).toBe(400);

    const mine = await monitorFor(alice, 'Mine');
    await publish(alice, page([{ id: String(mine._id) }]));
    // Bob sees no page of his own and cannot delete Alice's
    expect((await as(app, bob).get('/api/status-page')).body).toBeNull();
    expect((await as(app, bob).delete('/api/status-page')).status).toBe(404);
    expect(await StatusPageModel.countDocuments({})).toBe(1);
  });

  it('refuses an address that is taken', async () => {
    const a = await monitorFor(alice, 'A');
    const b = await monitorFor(bob, 'B');
    expect((await publish(alice, page([{ id: String(a._id) }]))).status).toBe(200);
    const clash = await publish(bob, page([{ id: String(b._id) }]));
    expect(clash.status).toBe(409);
    // Alice can keep saving her own address
    expect((await publish(alice, page([{ id: String(a._id) }], { title: 'Again' }))).status).toBe(200);
  });

  it('drops a deleted monitor from the page', async () => {
    const a = await monitorFor(alice, 'A');
    const b = await monitorFor(alice, 'B');
    await publish(alice, page([{ id: String(a._id) }, { id: String(b._id) }]));
    expect((await as(app, alice).delete(`/api/configs/${a._id}`)).status).toBe(200);
    const body = (await as(app, alice).get('/api/status-page')).body;
    expect(body.monitors.map((m: { id: string }) => m.id)).toEqual([String(b._id)]);
  });
});

describe('the public page', () => {
  it('answers 404 for an unknown, malformed or unpublished address, without a login', async () => {
    expect((await request(app).get('/api/public/status/nothing-here')).status).toBe(404);
    expect((await request(app).get('/api/public/status/A')).status).toBe(404);
    expect((await request(app).get('/api/public/status/..%2Fetc')).status).toBe(404);

    const m = await monitorFor(alice, 'API');
    await publish(alice, page([{ id: String(m._id) }], { enabled: false }));
    expect((await request(app).get('/api/public/status/acme')).status).toBe(404);
    await publish(alice, page([{ id: String(m._id) }], { enabled: true }));
    expect((await request(app).get('/api/public/status/acme')).status).toBe(200);
  });

  it('shows status, 90 daily bars, uptime and incidents', async () => {
    const m = await monitorFor(alice, 'Orders API');
    await check(m._id, true);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const day = (back: number) => new Date(today.getTime() - back * 24 * HOUR);
    await HourlySummaryModel.insertMany([
      { apiConfigId: m._id, hour: new Date(day(2).getTime() + 3 * HOUR), checks: 60, failures: 6, answered: 54, sumResponseMs: 1, maxResponseMs: 1, p95ResponseMs: 1, buckets: [0] },
      { apiConfigId: m._id, hour: new Date(day(2).getTime() + 4 * HOUR), checks: 40, failures: 4, answered: 36, sumResponseMs: 1, maxResponseMs: 1, p95ResponseMs: 1, buckets: [0] },
      { apiConfigId: m._id, hour: new Date(day(0).getTime()), checks: 10, failures: 0, answered: 10, sumResponseMs: 1, maxResponseMs: 1, p95ResponseMs: 1, buckets: [0] },
    ]);
    await IncidentModel.create({
      userId: alice.id,
      apiConfigId: m._id,
      status: 'resolved',
      startedAt: new Date(day(2).getTime() + 3 * HOUR),
      openedAt: new Date(day(2).getTime() + 3 * HOUR + 600_000),
      resolvedAt: new Date(day(2).getTime() + 4 * HOUR),
      cause: 'connect ECONNREFUSED 10.0.0.5:5432',
    });
    await publish(alice, page([{ id: String(m._id) }]));

    const res = await request(app).get('/api/public/status/acme');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toMatch(/public, max-age=30/);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.body.title).toBe('Acme status');
    expect(res.body.overall).toBe('operational');
    const [mon] = res.body.monitors;
    expect(mon).toMatchObject({ name: 'Orders API', state: 'operational' });
    expect(mon.days).toHaveLength(90);
    expect(mon.days.at(-1)).toEqual({ date: today.toISOString().slice(0, 10), uptimePct: 100 });
    expect(mon.days.at(-3).uptimePct).toBe(90); // 10 failures in 100 checks
    expect(mon.days[0].uptimePct).toBeNull();
    expect(mon.uptimePct).toBe(90.91); // 10 failures in 110 checks
    expect(res.body.incidents).toEqual([
      {
        monitor: 'Orders API',
        status: 'resolved',
        startedAt: new Date(day(2).getTime() + 3 * HOUR).toISOString(),
        resolvedAt: new Date(day(2).getTime() + 4 * HOUR).toISOString(),
      },
    ]);
  });

  it('reports an outage while an incident is open, and unknown when checks are stale, paused or absent', async () => {
    const down = await monitorFor(alice, 'Down');
    await check(down._id, false);
    await IncidentModel.create({ userId: alice.id, apiConfigId: down._id, status: 'open', startedAt: new Date(), openedAt: new Date(), cause: 'x' });
    const fine = await monitorFor(alice, 'Fine');
    await check(fine._id, true);
    const stale = await monitorFor(alice, 'Stale');
    await check(stale._id, true, 120);
    const paused = await monitorFor(alice, 'Paused', { paused: true });
    await check(paused._id, true);
    const fresh = await monitorFor(alice, 'Never checked');
    await publish(alice, page([down, fine, stale, paused, fresh].map((c) => ({ id: String(c._id) }))));

    const res = await request(app).get('/api/public/status/acme');
    const states = Object.fromEntries(res.body.monitors.map((m: { name: string; state: string }) => [m.name, m.state]));
    expect(states).toEqual({ Down: 'outage', Fine: 'operational', Stale: 'unknown', Paused: 'unknown', 'Never checked': 'unknown' });
    expect(res.body.overall).toBe('partial_outage');
  });

  it('is an outage when every known monitor is down, and unknown with no data', async () => {
    const m = await monitorFor(alice, 'Only');
    await publish(alice, page([{ id: String(m._id) }]));
    expect((await request(app).get('/api/public/status/acme')).body.overall).toBe('unknown');
    clearStatusCache();
    await check(m._id, false);
    await IncidentModel.create({ userId: alice.id, apiConfigId: m._id, status: 'open', startedAt: new Date(), openedAt: new Date(), cause: 'x' });
    expect((await request(app).get('/api/public/status/acme')).body.overall).toBe('outage');
  });

  it('shows the display name instead of the monitor name', async () => {
    const m = await monitorFor(alice, 'prod-db-eu-internal');
    await publish(alice, page([{ id: String(m._id), displayName: 'Database' }]));
    const text = (await request(app).get('/api/public/status/acme')).text;
    expect(text).toContain('Database');
    expect(text).not.toContain('prod-db-eu-internal');
  });

  it('never leaks anything private', async () => {
    const m = await monitorFor(alice, 'API', { queryParams: { key: 'qp-secret' }, body: { password: 'body-secret' } });
    await check(m._id, false);
    await IncidentModel.create({
      userId: alice.id,
      apiConfigId: m._id,
      status: 'open',
      startedAt: new Date(),
      openedAt: new Date(),
      cause: 'connect ECONNREFUSED 10.0.0.5:5432',
      events: [{ type: 'alert_sent', at: new Date(), message: 'Email sent to alice@example.com' }],
    });
    await publish(alice, page([{ id: String(m._id) }]));

    const res = await request(app).get('/api/public/status/acme');
    expect(res.status).toBe(200);
    const everything = res.text + JSON.stringify(res.headers);
    for (const secret of [
      'internal-db',
      'hunter2',
      'very-secret',
      'Authorization',
      'qp-secret',
      'body-secret',
      'ECONNREFUSED',
      '10.0.0.5',
      'alice@example.com',
      String(m._id),
      alice.id,
      'apiConfigId',
      'userId',
    ]) {
      expect(everything, secret).not.toContain(secret);
    }
    // and the exact set of fields is the documented one
    expect(Object.keys(res.body).sort()).toEqual(['generatedAt', 'incidents', 'monitors', 'overall', 'title']);
    expect(Object.keys(res.body.monitors[0]).sort()).toEqual(['days', 'name', 'state', 'uptimePct']);
    expect(Object.keys(res.body.incidents[0]).sort()).toEqual(['monitor', 'resolvedAt', 'startedAt', 'status']);
  });

  it("never shows another account's monitor, even if a page document lists it", async () => {
    const mine = await monitorFor(alice, 'Mine');
    const bobs = await monitorFor(bob, 'Bobs private service');
    await check(bobs._id, true);
    await StatusPageModel.create({
      userId: alice.id,
      slug: 'sneaky',
      title: 'Sneaky',
      monitors: [{ apiConfigId: mine._id }, { apiConfigId: bobs._id }],
    });
    const res = await request(app).get('/api/public/status/sneaky');
    expect(res.text).not.toContain('Bobs private service');
    expect(res.body.monitors.map((m: { name: string }) => m.name)).toEqual(['Mine']);
  });

  it('is cached briefly, and the cache is cleared when the owner saves', async () => {
    const m = await monitorFor(alice, 'API');
    await check(m._id, true);
    await publish(alice, page([{ id: String(m._id) }]));
    expect((await request(app).get('/api/public/status/acme')).body.monitors[0].state).toBe('operational');

    // The database changes, but visitors get the cached page for now
    await IncidentModel.create({ userId: alice.id, apiConfigId: m._id, status: 'open', startedAt: new Date(), openedAt: new Date(), cause: 'x' });
    expect((await request(app).get('/api/public/status/acme')).body.monitors[0].state).toBe('operational');

    // Saving the page shows the change at once
    await publish(alice, page([{ id: String(m._id) }], { title: 'Renamed' }));
    const after = (await request(app).get('/api/public/status/acme')).body;
    expect(after.title).toBe('Renamed');
    expect(after.monitors[0].state).toBe('outage');
  });

  it('caches a missing page too, so guessing addresses does not hit the database', async () => {
    expect((await request(app).get('/api/public/status/ghost-page')).status).toBe(404);
    const m = await monitorFor(alice, 'API');
    // created behind the cache's back
    await StatusPageModel.create({ userId: alice.id, slug: 'ghost-page', title: 'T', monitors: [{ apiConfigId: m._id }] });
    expect((await request(app).get('/api/public/status/ghost-page')).status).toBe(404);
    clearStatusCache('ghost-page');
    expect((await request(app).get('/api/public/status/ghost-page')).status).toBe(200);
  });

  it('serves a badge', async () => {
    const m = await monitorFor(alice, 'API');
    await check(m._id, true);
    await publish(alice, page([{ id: String(m._id) }]));
    const res = await request(app)
      .get('/api/public/status/acme/badge.svg')
      .buffer(true)
      .parse((r, done) => {
        let data = '';
        r.setEncoding('utf8');
        r.on('data', (chunk: string) => (data += chunk));
        r.on('end', () => done(null, data));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(res.body).toContain('operational');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect((await request(app).get('/api/public/status/nope-nope/badge.svg')).status).toBe(404);
  });
});

describe('rate limit', () => {
  it('limits public requests per address', async () => {
    const { createApp } = await import('../src/app.js');
    const limited = createApp({ publicStatusLimit: 3 });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await request(limited).get('/api/public/status/whatever')).status);
    expect(codes).toEqual([404, 404, 404, 429, 429]);
    // the management routes are not affected
    expect((await as(limited, alice).get('/api/status-page')).status).toBe(200);
  });
});
