import { isIP } from 'node:net';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));
// Names resolve to a public address without a real DNS lookup; literal IPs use the real guard.
vi.mock('../src/utils/urlGuards.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/utils/urlGuards.js')>();
  return {
    ...real,
    assertSafeUrl: async (url: string) => {
      const host = new URL(url).hostname;
      if (isIP(host)) return real.assertSafeUrl(url);
      if (host === 'localhost') throw new real.BlockedUrlError('Private or local addresses are not allowed');
    },
  };
});

import { AlertChannelModel } from '../src/models/alertChannel.model.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { UserModel } from '../src/models/user.model.js';
import { channelContext } from '../src/services/notification.service.js';
import { decryptValue } from '../src/services/secrets.service.js';
import { signPayload } from '../src/services/webhookSender.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let app: import('express').Application;
let alice: TestUser;
let bob: TestUser;
const fetchMock = vi.fn();
const posted: { url: string; body: string; headers: Record<string, string> }[] = [];

const DISCORD = 'https://discord.com/api/webhooks/123456/abc-DEF_ghi';
const SLACK = 'https://hooks.slack.com/services/T0/B0/xyz';

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_API_KEY', 'k');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
  const { createApp } = await import('../src/app.js');
  app = createApp();
  await connectTestDb('alertApi');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  posted.length = 0;
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  executeApiTest.mockReset().mockImplementation(async (req: any) => {
    posted.push({ url: req.url, body: req.body, headers: req.headers });
    return { success: true, statusCode: 204, responseTime: 5, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null };
  });
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
});

describe('channels', () => {
  it('requires a login', async () => {
    expect((await request(app).get('/api/alerts/channels')).status).toBe(401);
    expect((await request(app).post('/api/alerts/channels')).status).toBe(401);
  });

  it('gives every account an email channel that goes to its own address', async () => {
    const res = await as(app, alice).get('/api/alerts/channels');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ type: 'email', enabled: true, hint: 'alice@example.com', verified: false });

    await UserModel.updateOne({ _id: alice.id }, { emailVerifiedAt: new Date() });
    expect((await as(app, alice).get('/api/alerts/channels')).body[0].verified).toBe(true);
  });

  it('creates a Discord channel and never returns its address', async () => {
    const res = await as(app, alice).post('/api/alerts/channels').send({ type: 'discord', name: 'Ops', url: DISCORD });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ type: 'discord', name: 'Ops', enabled: true, hint: 'discord.com/…' });
    expect(JSON.stringify(res.body)).not.toContain('abc-DEF');

    const list = await as(app, alice).get('/api/alerts/channels');
    expect(JSON.stringify(list.body)).not.toContain('abc-DEF');

    // In the database the address is encrypted, and bound to the channel.
    const stored = (await AlertChannelModel.findById(res.body.id).lean())!;
    expect(stored.target).not.toContain('discord');
    expect(decryptValue(stored.target!, channelContext(stored._id))).toBe(DISCORD);
  });

  it('accepts only the real Discord and Slack webhook hosts', async () => {
    const bad = [
      { type: 'discord', url: 'https://evil.example.com/api/webhooks/1/x' },
      { type: 'discord', url: 'https://discord.com.evil.example.com/api/webhooks/1/x' },
      { type: 'slack', url: 'https://hooks.slack.com.evil.example.com/services/a' },
      { type: 'slack', url: 'http://hooks.slack.com/services/a' },
    ];
    for (const body of bad) {
      const res = await as(app, alice).post('/api/alerts/channels').send({ ...body, name: 'x' });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'x', url: SLACK })).status).toBe(201);
  });

  it('refuses a custom webhook that points at a private address', async () => {
    for (const url of ['http://169.254.169.254/latest', 'http://10.0.0.5/hook', 'http://localhost:9000/hook']) {
      const res = await as(app, alice).post('/api/alerts/channels').send({ type: 'webhook', name: 'x', url });
      expect(res.status, url).toBe(400);
      expect(res.body.message).toMatch(/Private or local/);
    }
  });

  it('shows a webhook signing secret once, and can replace it', async () => {
    const created = await as(app, alice).post('/api/alerts/channels').send({ type: 'webhook', name: 'Mine', url: 'https://hooks.example.com/in' });
    expect(created.status).toBe(201);
    const secret = created.body.signingSecret;
    expect(secret).toMatch(/^whsec_/);

    const list = await as(app, alice).get('/api/alerts/channels');
    expect(JSON.stringify(list.body)).not.toContain(secret);

    const rotated = await as(app, alice).post(`/api/alerts/channels/${created.body.id}/rotate-secret`);
    expect(rotated.status).toBe(200);
    expect(rotated.body.signingSecret).not.toBe(secret);
  });

  it('validates names and types, and limits how many channels one account has', async () => {
    const post = (body: object) => as(app, alice).post('/api/alerts/channels').send(body);
    expect((await post({ type: 'sms', name: 'x', url: SLACK })).status).toBe(400);
    expect((await post({ type: 'slack', name: '', url: SLACK })).status).toBe(400);
    expect((await post({ type: 'slack', name: 'x'.repeat(61), url: SLACK })).status).toBe(400);
    expect((await post({ type: 'slack', name: 'x' })).status).toBe(400);

    for (let i = 0; i < 10; i++) await AlertChannelModel.create({ userId: alice.id, type: 'webhook', name: `c${i}`, target: 'x' });
    expect((await post({ type: 'slack', name: 'one too many', url: SLACK })).status).toBe(403);
  });

  it('updates, turns off and deletes a channel, and unlists it from monitors', async () => {
    const channel = (await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'Ops', url: SLACK })).body;
    const monitor = await ApiConfigModel.create({
      userId: alice.id, name: 'm', method: 'GET', url: 'https://example.com', alertChannelIds: [channel.id],
    });

    const off = await as(app, alice).put(`/api/alerts/channels/${channel.id}`).send({ enabled: false, name: 'Renamed' });
    expect(off.body).toMatchObject({ enabled: false, name: 'Renamed' });
    expect((await as(app, alice).put(`/api/alerts/channels/${channel.id}`).send({ enabled: 'no' })).status).toBe(400);
    expect((await as(app, alice).put(`/api/alerts/channels/${channel.id}`).send({ url: 'https://evil.example.com' })).status).toBe(400);

    expect((await as(app, alice).delete(`/api/alerts/channels/${channel.id}`)).status).toBe(200);
    expect(await AlertChannelModel.findById(channel.id)).toBeNull();
    expect((await ApiConfigModel.findById(monitor._id).lean())!.alertChannelIds).toEqual([]);
  });

  it('can turn the email channel off but not delete or rename it', async () => {
    const email = (await as(app, alice).get('/api/alerts/channels')).body[0];
    expect((await as(app, alice).delete(`/api/alerts/channels/${email.id}`)).status).toBe(400);
    expect((await as(app, alice).put(`/api/alerts/channels/${email.id}`).send({ name: 'x' })).status).toBe(400);
    expect((await as(app, alice).put(`/api/alerts/channels/${email.id}`).send({ enabled: false })).body.enabled).toBe(false);
  });

  it("keeps one account's channels away from another", async () => {
    const mine = (await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'Mine', url: SLACK })).body;

    expect((await as(app, bob).get('/api/alerts/channels')).body.map((c: any) => c.id)).not.toContain(mine.id);
    expect((await as(app, bob).put(`/api/alerts/channels/${mine.id}`).send({ enabled: false })).status).toBe(404);
    expect((await as(app, bob).delete(`/api/alerts/channels/${mine.id}`)).status).toBe(404);
    expect((await as(app, bob).post(`/api/alerts/channels/${mine.id}/test`)).status).toBe(404);
    expect((await as(app, bob).post(`/api/alerts/channels/${mine.id}/rotate-secret`)).status).toBe(404);
    expect(posted).toHaveLength(0);
    expect((await AlertChannelModel.findById(mine.id))!.enabled).toBe(true);
  });

  it('needs the CSRF token to change anything', async () => {
    const res = await request(app).post('/api/alerts/channels').set('Cookie', alice.cookie).send({ type: 'slack', name: 'x', url: SLACK });
    expect(res.status).toBe(403);
  });
});

describe('test alerts', () => {
  it('sends a test message to a channel and says how it went', async () => {
    const channel = (await as(app, alice).post('/api/alerts/channels').send({ type: 'webhook', name: 'Mine', url: 'https://hooks.example.com/in' })).body;
    const res = await as(app, alice).post(`/api/alerts/channels/${channel.id}/test`);
    expect(res.status).toBe(200);
    expect(res.body.results).toEqual([expect.objectContaining({ channelName: 'Mine', status: 'sent' })]);

    const { body, headers } = posted[0]!;
    expect(JSON.parse(body).event).toBe('test');
    const stored = (await AlertChannelModel.findById(channel.id).lean())!;
    const secret = decryptValue(stored.signingSecret!, channelContext(stored._id));
    expect(headers['x-sentinel-signature']).toBe(`sha256=${signPayload(secret, headers['x-sentinel-timestamp']!, body)}`);
  });

  it('reports a receiver that rejects the test instead of hiding it', async () => {
    const channel = (await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'Ops', url: SLACK })).body;
    executeApiTest.mockResolvedValueOnce({ success: true, statusCode: 404, responseTime: 5, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null });
    const res = await as(app, alice).post(`/api/alerts/channels/${channel.id}/test`);
    expect(res.body.results[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/404/) });
  });

  it('tests a monitor against the channels it uses, and not against ones it does not', async () => {
    await UserModel.updateOne({ _id: alice.id }, { emailVerifiedAt: new Date() });
    const used = (await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'Used', url: SLACK })).body;
    await as(app, alice).post('/api/alerts/channels').send({ type: 'discord', name: 'Unused', url: DISCORD });
    const monitor = (await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com', alertChannelIds: [used.id] })).body;

    const res = await as(app, alice).post(`/api/configs/${monitor._id}/test-alert`);
    expect(res.status).toBe(200);
    expect(res.body.results.map((r: any) => r.channelName)).toEqual(['Used']);
    expect(posted.map((p) => p.url)).toEqual([SLACK]);
    expect(fetchMock).not.toHaveBeenCalled(); // the email channel is not listed for this monitor
  });

  it("will not test another account's monitor", async () => {
    const monitor = (await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com' })).body;
    expect((await as(app, bob).post(`/api/configs/${monitor._id}/test-alert`)).status).toBe(404);
    expect(posted).toHaveLength(0);
  });

  it('says so when a monitor has nowhere to send alerts', async () => {
    const monitor = (await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com', alertChannelIds: [] })).body;
    expect((await as(app, alice).post(`/api/configs/${monitor._id}/test-alert`)).status).toBe(400);
  });

  it('holds back an email test for an unverified address, and says why', async () => {
    const email = (await as(app, alice).get('/api/alerts/channels')).body[0];
    const res = await as(app, alice).post(`/api/alerts/channels/${email.id}/test`);
    expect(res.body.results[0]).toMatchObject({ status: 'skipped', error: expect.stringMatching(/not verified/) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('monitor alert settings', () => {
  it('saves alertsEnabled and the channel list, and lets null mean "all channels" again', async () => {
    const channel = (await as(app, alice).post('/api/alerts/channels').send({ type: 'slack', name: 'Ops', url: SLACK })).body;
    const created = await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com' });
    expect(created.body.alertsEnabled).toBe(true);
    expect(created.body.alertChannelIds).toBeUndefined();

    const picked = await as(app, alice).put(`/api/configs/${created.body._id}`).send({ alertsEnabled: false, alertChannelIds: [channel.id] });
    expect(picked.status).toBe(200);
    expect(picked.body).toMatchObject({ alertsEnabled: false, alertChannelIds: [channel.id] });

    const reset = await as(app, alice).put(`/api/configs/${created.body._id}`).send({ alertChannelIds: null });
    expect(reset.body.alertChannelIds).toBeUndefined();
    expect(reset.body.alertsEnabled).toBe(false);
  });

  it("refuses channels that are invalid or belong to someone else", async () => {
    const theirs = (await as(app, bob).post('/api/alerts/channels').send({ type: 'slack', name: 'Bob', url: SLACK })).body;
    const created = (await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com' })).body;
    const put = (alertChannelIds: unknown) => as(app, alice).put(`/api/configs/${created._id}`).send({ alertChannelIds });

    expect((await put([theirs.id])).status).toBe(400);
    expect((await put([String(new Types.ObjectId())])).status).toBe(400);
    expect((await put(['nope'])).status).toBe(400);
    expect((await put('all')).status).toBe(400);
    expect((await as(app, alice).post('/api/configs').send({ name: 'API', method: 'GET', url: 'https://example.com', alertChannelIds: [theirs.id] })).status).toBe(400);
    expect((await ApiConfigModel.findById(created._id).lean())!.alertChannelIds).toBeUndefined();
  });
});

describe('delivery history', () => {
  it('lists alert deliveries for the account only, without verification emails', async () => {
    await DeliveryModel.create({ userId: alice.id, kind: 'test_alert', channelType: 'email', channelName: 'Email', status: 'sent', attempts: 1 });
    await DeliveryModel.create({ userId: alice.id, kind: 'verify_email', channelType: 'email', channelName: 'Account email', payload: 'secret' });
    await DeliveryModel.create({ userId: bob.id, kind: 'test_alert', channelType: 'email', channelName: 'Email' });

    const res = await as(app, alice).get('/api/alerts/deliveries');
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ kind: 'test_alert', status: 'sent', attempts: 1 });
    expect(JSON.stringify(res.body)).not.toContain('secret');
    expect((await as(app, alice).get('/api/alerts/deliveries?incidentId=nope')).status).toBe(400);
  });
});
