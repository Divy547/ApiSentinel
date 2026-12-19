import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_EMAIL, DEMO_USER_ID, demoUrl } from '../src/config/demo.js';
import { AlertChannelModel } from '../src/models/alertChannel.model.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { HourlySummaryModel } from '../src/models/hourlySummary.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { SessionModel } from '../src/models/session.model.js';
import { UserModel } from '../src/models/user.model.js';
import { DEMO_APIS } from '../src/services/demoApis.js';
import { maintainDemo } from '../src/services/demo.service.js';
import { rollupMonitor, floorHour, HOUR_MS } from '../src/services/rollup.service.js';
import { resolveSession } from '../src/services/session.service.js';
import { as, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const BASE = 'https://api.example.com';
const HIGH = { signupPerHour: 1000, loginPerIp: 1000, loginPerEmail: 1000, demoPerIp: 1000 };
const DAY = 24 * HOUR_MS;
let app: import('express').Application;

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  app = createApp({ authLimits: HIGH });
  await connectTestDb('demo');
});
afterAll(disconnectTestDb);
beforeEach(() => {
  vi.stubEnv('DEMO_URL', BASE);
  return () => vi.unstubAllEnvs();
});

async function openDemo(): Promise<TestUser> {
  const res = await request(app).post('/api/auth/demo');
  expect(res.status).toBe(200);
  const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('sid='))!.split(';')[0]!;
  return { id: res.body.user.id, email: res.body.user.email, cookie, csrf: res.body.csrfToken };
}

describe('the sample APIs', () => {
  it('each break or slow down as often as they are meant to, and only then', () => {
    const start = Date.UTC(2026, 0, 1);
    const share = (key: string, bad: (a: { status: number; body: { status: string }; delayMs: number }) => boolean) => {
      const api = DEMO_APIS.find((a) => a.key === key)!;
      let n = 0;
      let total = 0;
      for (let at = start; at < start + 36 * DAY; at += 60_000) {
        total++;
        if (bad(api.answer(at))) n++;
      }
      return n / total;
    };
    expect(share('payments', (a) => a.status >= 500)).toBeCloseTo(11 / (36 * 60), 3);
    expect(share('search', (a) => a.body.status === 'degraded')).toBeCloseTo(25 / (72 * 60), 3);
    expect(share('images', (a) => a.delayMs > 2000)).toBeCloseTo(50 / (8 * 60), 2);
    expect(share('login', (a) => a.status !== 200)).toBe(0);
    expect(share('sandbox', (a) => a.status >= 500)).toBeCloseTo(4 / 12, 2);
  });

  it('answer over HTTP, and the alert address accepts what it is sent', async () => {
    const res = await request(app).get('/api/demo/apis/login');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ service: 'login', status: 'ok' });
    expect((await request(app).get('/api/demo/apis/nope')).status).toBe(404);
    expect((await request(app).post('/api/demo/hook').send({ event: 'incident.opened' })).status).toBe(204);
  });
});

describe('setting the demo up', () => {
  beforeEach(clearTestDb);

  it('finds its address, and is off without one', async () => {
    expect(demoUrl({ RENDER_EXTERNAL_URL: 'https://x.onrender.com/' })).toBe('https://x.onrender.com');
    expect(demoUrl({ DEMO_URL: 'off', RENDER_EXTERNAL_URL: 'https://x.onrender.com' })).toBeNull();
    expect(demoUrl({})).toBeNull();

    vi.stubEnv('DEMO_URL', '');
    expect(await maintainDemo()).toBe('off');
    expect(await UserModel.countDocuments()).toBe(0);
    expect((await request(app).post('/api/auth/demo')).status).toBe(503);
  });

  it('makes a month of history that agrees with itself', async () => {
    const now = Date.now();
    expect(await maintainDemo(now)).toBe('created');
    expect(await ApiConfigModel.countDocuments({ userId: DEMO_USER_ID })).toBe(DEMO_APIS.length);

    // The summaries are what the worker would make from the raw logs of the same hours.
    const sandbox = (await ApiConfigModel.findOne({ name: /^Sandbox/ }))!;
    const range = { apiConfigId: sandbox._id, hour: { $gte: new Date(floorHour(now - 2 * DAY)), $lt: new Date(floorHour(now)) } };
    const plain = async () => (await HourlySummaryModel.find(range).sort({ hour: 1 }).lean()).map(({ _id, __v, ...s }: any) => s);
    const before = await plain();
    expect(before).toHaveLength(48);
    await rollupMonitor(sandbox._id, range.hour.$gte, range.hour.$lt);
    expect(await plain()).toEqual(before);

    const incidents = await IncidentModel.find({ apiConfigId: sandbox._id }).lean();
    expect(incidents.length).toBeGreaterThanOrEqual(58);
    for (const i of incidents) {
      expect(i.cause).toContain('500');
      expect(i.openAlertsQueuedAt).toBeTruthy(); // the sweeper must not send alerts for the past
      expect(Boolean(i.resolveAlertsQueuedAt)).toBe(i.status === 'resolved');
    }
    expect(await IncidentModel.countDocuments({ cause: /status/ })).toBeGreaterThan(0); // the JSON rule of Product search
    expect(await DeliveryModel.countDocuments({ status: { $ne: 'sent' } })).toBe(0);
    expect(await ApiMonitorLogModel.countDocuments()).toBeLessThan(10_000);
  });

  it('is made once, follows a new address, and forgets old incidents', async () => {
    const past = Date.now() - 40 * DAY;
    await maintainDemo(past);
    const logs = await ApiMonitorLogModel.countDocuments();
    vi.stubEnv('DEMO_URL', 'https://moved.example.com/');
    expect(await maintainDemo()).toBe('kept');
    expect(await ApiMonitorLogModel.countDocuments()).toBe(logs);
    expect(await ApiConfigModel.distinct('url')).toContain('https://moved.example.com/api/demo/apis/payments');
    expect(await IncidentModel.countDocuments({ status: 'resolved' })).toBe(0);
  });

  it('can be removed, without touching other accounts', async () => {
    const ada = await createTestUser('ada@example.com');
    await ApiConfigModel.create({ userId: ada.id, name: 'Hers', method: 'GET', url: 'https://example.com' });
    await maintainDemo();
    vi.stubEnv('DEMO_URL', '');
    expect(await maintainDemo()).toBe('off'); // no address: another server may be running it
    expect(await UserModel.countDocuments()).toBe(2);
    vi.stubEnv('DEMO_URL', 'off');
    expect(await maintainDemo()).toBe('removed');
    expect((await UserModel.find()).map((u) => u.email)).toEqual(['ada@example.com']);
    expect((await ApiConfigModel.find()).map((c) => c.name)).toEqual(['Hers']);
    expect(await ApiMonitorLogModel.countDocuments()).toBe(0);
    expect(await HourlySummaryModel.countDocuments()).toBe(0);
  });
});

describe('using the demo', () => {
  beforeAll(async () => {
    await clearTestDb();
    vi.stubEnv('DEMO_URL', BASE);
    await maintainDemo();
    vi.unstubAllEnvs();
  });

  it('shows everything a visitor can look at', async () => {
    const demo = await openDemo();
    expect((await as(app, demo).get('/api/auth/me')).body.user).toMatchObject({ demo: true, name: 'Demo visitor' });
    for (const path of [
      '/api/configs/with-status', '/api/incidents', '/api/stats/overview?range=30d', '/api/settings', '/api/alerts/channels',
      '/api/alerts/deliveries', '/api/maintenance', '/api/keys', '/api/status-page',
    ]) expect((await as(app, demo).get(path)).status, path).toBe(200);
    expect((await request(app).get('/api/public/status/sample-shop')).body.monitors).toHaveLength(3);
  });

  it('refuses every change', async () => {
    const demo = await openDemo();
    const id = String((await ApiConfigModel.findOne({ userId: DEMO_USER_ID }))!._id);
    const channel = String((await AlertChannelModel.findOne({ userId: DEMO_USER_ID, type: 'webhook' }))!._id);
    const tries: ['post' | 'put' | 'patch' | 'delete', string][] = [
      ['post', '/api/configs'], ['put', `/api/configs/${id}`], ['delete', `/api/configs/${id}`], ['post', `/api/configs/${id}/pause`],
      ['post', `/api/configs/${id}/resume`], ['post', `/api/configs/${id}/test-alert`], ['post', '/api/configs/import'], ['post', '/api/test'],
      ['put', '/api/settings'], ['patch', '/api/auth/me'], ['post', '/api/auth/resend-verification'], ['post', '/api/keys'], ['delete', `/api/keys/${id}`],
      ['post', '/api/alerts/channels'], ['put', `/api/alerts/channels/${channel}`], ['delete', `/api/alerts/channels/${channel}`],
      ['post', `/api/alerts/channels/${channel}/test`], ['post', `/api/alerts/channels/${channel}/rotate-secret`], ['post', '/api/maintenance'],
      ['put', `/api/maintenance/${id}`], ['delete', `/api/maintenance/${id}`], ['put', '/api/status-page'], ['delete', '/api/status-page'],
      ['delete', `/API/Configs/${id}/`],
    ];
    for (const [method, path] of tries) {
      const res = await as(app, demo)[method](path).send({ name: 'x', url: 'https://example.com', method: 'GET' });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.message, `${method} ${path}`).toMatch(/read-only/);
    }
    expect(await ApiConfigModel.countDocuments({ userId: DEMO_USER_ID })).toBe(DEMO_APIS.length);
  });

  it('cannot be logged in to, taken over by a reset, or mailed', async () => {
    expect((await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: 'demo' })).status).toBe(401);
    const before = await DeliveryModel.countDocuments({ kind: 'password_reset' });
    expect((await request(app).post('/api/auth/forgot-password').send({ email: DEMO_EMAIL })).status).toBe(200);
    expect(await DeliveryModel.countDocuments({ kind: 'password_reset' })).toBe(before);
    expect(await AlertChannelModel.countDocuments({ userId: DEMO_USER_ID, type: 'email', enabled: true })).toBe(0);
  });

  it('has short sessions that are not renewed, and can be left', async () => {
    const demo = await openDemo();
    const token = demo.cookie.slice('sid='.length);
    const ends = () => SessionModel.findOne({ csrfToken: demo.csrf }).then((s) => s?.expiresAt.getTime());
    const first = (await ends())!;
    expect(first).toBeLessThanOrEqual(Date.now() + 12 * HOUR_MS);
    await resolveSession(token);
    expect(await ends()).toBe(first);
    expect((await as(app, demo).post('/api/auth/logout')).status).toBe(200);
    expect(await resolveSession(token)).toBeNull();
  });

  it('keeps out of other accounts, and other accounts can still make changes', async () => {
    const ada = await createTestUser('ada@example.com');
    const hers = await as(app, ada).post('/api/configs').send({ name: 'Hers', method: 'GET', url: 'https://example.com' });
    expect(hers.status).toBe(201);
    const demo = await openDemo();
    expect((await as(app, demo).get(`/api/configs/${hers.body._id}`)).status).toBe(404);
    expect((await as(app, ada).get('/api/auth/me')).body.user.demo).toBe(false);
  });

  it('limits how many sessions one address can open', async () => {
    const { createApp } = await import('../src/app.js');
    const strict = createApp({ authLimits: { ...HIGH, demoPerIp: 2 } });
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await request(strict).post('/api/auth/demo')).status);
    expect(codes).toEqual([200, 200, 429]);
  });
});
