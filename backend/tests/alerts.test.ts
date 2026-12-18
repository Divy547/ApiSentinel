import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { AlertChannelModel } from '../src/models/alertChannel.model.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { UserModel } from '../src/models/user.model.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import {
  channelContext,
  dispatchIncidentAlerts,
  ensureEmailChannel,
  processDelivery,
  sweepNotifications,
} from '../src/services/notification.service.js';
import { decryptValue, encryptValue } from '../src/services/secrets.service.js';
import { signPayload } from '../src/services/webhookSender.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const UP = 200;
const DOWN = 503;
const WEBHOOK_URL = 'https://hooks.example.com/sentinel';
const DISCORD_URL = 'https://discord.com/api/webhooks/123456/abc-DEF_ghi';

const fetchMock = vi.fn();
/** What the monitored API answers (consumed in order), and what each webhook URL answers. */
let monitorCodes: number[] = [];
let webhookStatus: Record<string, number> = {};
const posted: { url: string; body: string; headers: Record<string, string> }[] = [];

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_API_KEY', 'test-key');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
  vi.stubEnv('CLIENT_ORIGIN', 'https://app.sentinel.test');
  await connectTestDb('alerts');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await clearTestDb();
  vi.stubEnv('MAX_ALERT_EMAILS_PER_USER_PER_DAY', '20');
  monitorCodes = [];
  webhookStatus = {};
  posted.length = 0;
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  executeApiTest.mockReset().mockImplementation(async (req: any) => {
    if (req.method === 'POST') {
      posted.push({ url: req.url, body: req.body, headers: req.headers });
      const status = webhookStatus[req.url] ?? 204;
      return { success: true, statusCode: status, responseTime: 5, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null };
    }
    const code = monitorCodes.shift() ?? UP;
    return { success: true, statusCode: code, responseTime: 20, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null };
  });
});

async function makeUser(verified = true) {
  return UserModel.create({
    email: 'ada@example.com',
    passwordHash: 'x',
    ...(verified ? { emailVerifiedAt: new Date() } : {}),
  });
}

const makeConfig = (userId: Types.ObjectId, extra: object = {}) =>
  ApiConfigModel.create({ userId, name: 'Orders API', method: 'GET', url: 'https://example.com', ...extra });

async function addChannel(userId: Types.ObjectId, type: 'discord' | 'slack' | 'webhook', url: string, extra: object = {}) {
  const _id = new Types.ObjectId();
  return AlertChannelModel.create({
    _id,
    userId,
    type,
    name: `${type} channel`,
    target: encryptValue(url, channelContext(_id)),
    signingSecret: type === 'webhook' ? encryptValue('whsec_test', channelContext(_id)) : undefined,
    hint: 'hint',
    ...extra,
  });
}

/** Runs one scheduled check per code, one minute apart, as the worker would. */
async function runChecks(configId: string, codes: number[], startAt = 0) {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (const [i, code] of codes.entries()) {
      const at = T0 + (startAt + i) * MINUTE;
      vi.setSystemTime(at);
      monitorCodes.push(code);
      await checkMonitor(configId, new Date(at));
    }
  } finally {
    vi.useRealTimers();
  }
}

/** Delivers everything that is pending, the way the notification worker would. */
async function deliverAll() {
  const pending = await DeliveryModel.find({ status: 'pending' }).sort({ createdAt: 1 });
  for (const d of pending) await processDelivery(String(d._id), { lastAttempt: false });
}

const deliveries = () => DeliveryModel.find({}).sort({ createdAt: 1, _id: 1 }).lean();
const brevoCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('brevo'));

describe('alerts for an outage', () => {
  it('sends one "down" and one "recovered" email for a whole outage', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);

    // A long outage: many failed checks after the third must not alert again.
    await runChecks(String(config._id), [UP, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN]);
    await deliverAll();
    expect(brevoCalls()).toHaveLength(1);
    const down = JSON.parse(brevoCalls()[0]![1].body);
    expect(down.subject).toBe('Orders API is down');
    expect(down.to).toEqual([{ email: 'ada@example.com' }]);
    expect(down.textContent).toContain('https://app.sentinel.test/dashboard/incidents/');

    await runChecks(String(config._id), [UP, UP, UP, UP], 7);
    await deliverAll();
    expect(brevoCalls()).toHaveLength(2);
    expect(JSON.parse(brevoCalls()[1]![1].body).subject).toBe('Orders API has recovered');

    const all = await deliveries();
    expect(all.map((d) => [d.kind, d.status])).toEqual([
      ['incident_opened', 'sent'],
      ['incident_resolved', 'sent'],
    ]);
    const incident = await IncidentModel.findOne({ apiConfigId: config._id }).lean();
    expect(incident!.events.map((e) => e.type)).toEqual(['first_failure', 'opened', 'alert_sent', 'recovered', 'alert_sent']);
  });

  it('sends nothing for a blip that never opens an incident', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [UP, DOWN, DOWN, UP, UP]);
    expect(await deliveries()).toHaveLength(0);
  });

  it('keeps the email in "skipped" until the address is verified, and says why', async () => {
    const user = await makeUser(false);
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await deliverAll();
    const [d] = await deliveries();
    expect(d!.status).toBe('skipped');
    expect(d!.lastError).toMatch(/not verified/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips email, without failing, when the server has no email provider', async () => {
    vi.stubEnv('EMAIL_PROVIDER', 'none');
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await deliverAll();
    expect((await deliveries())[0]!.status).toBe('skipped');
    vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  });
});

describe('retries and delivery status', () => {
  async function pendingDown() {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const [d] = await deliveries();
    return { user, config, id: String(d!._id) };
  }

  it('retries a failed delivery and still sends the alert once', async () => {
    const { id, config } = await pendingDown();
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));

    await expect(processDelivery(id, { lastAttempt: false })).rejects.toThrow(/Brevo answered HTTP 503/);
    let d = await DeliveryModel.findById(id);
    expect(d!.status).toBe('pending');
    expect(d!.attempts).toBe(1);
    expect(d!.lastError).toMatch(/503/);

    expect((await processDelivery(id, { lastAttempt: false })).status).toBe('sent');
    // A duplicate job (the sweeper and the worker both queued it) finds nothing left to do.
    expect((await processDelivery(id, { lastAttempt: false })).status).toBe('sent');

    d = await DeliveryModel.findById(id);
    expect(d!.attempts).toBe(2);
    expect(d!.payload).toBeUndefined();
    expect(brevoCalls()).toHaveLength(2); // one failed, one delivered
    const incident = await IncidentModel.findOne({ apiConfigId: config._id }).lean();
    expect(incident!.events.filter((e) => e.type === 'alert_sent')).toHaveLength(1);
  });

  it('does not retry a request the provider will never accept', async () => {
    const { id, config } = await pendingDown();
    fetchMock.mockResolvedValueOnce(new Response('bad sender', { status: 400 }));
    const result = await processDelivery(id, { lastAttempt: false });
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/400/);
    const incident = await IncidentModel.findOne({ apiConfigId: config._id }).lean();
    expect(incident!.events.map((e) => e.type)).toContain('alert_failed');
  });

  it('gives up on the last attempt and records the failure on the incident', async () => {
    const { id, config } = await pendingDown();
    fetchMock.mockResolvedValue(new Response('down', { status: 502 }));
    const result = await processDelivery(id, { lastAttempt: true });
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/gave up after 1 attempts/);
    const incident = await IncidentModel.findOne({ apiConfigId: config._id }).lean();
    expect(incident!.events.at(-1)!.message).toMatch(/could not be delivered/);
  });

  it('treats a network error as worth retrying', async () => {
    const { id } = await pendingDown();
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(processDelivery(id, { lastAttempt: false })).rejects.toThrow(/could not be reached/);
    expect((await DeliveryModel.findById(id))!.status).toBe('pending');
  });
});

describe('who gets which alert', () => {
  it('queues alerts only once per incident, however often dispatch runs', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const incident = (await IncidentModel.findOne({ apiConfigId: config._id }))!;

    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    expect(await deliveries()).toHaveLength(1);
  });

  it('never creates the same alert twice for one channel, even when the flag was lost', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const incident = (await IncidentModel.findOne({ apiConfigId: config._id }))!;
    await IncidentModel.updateOne({ _id: incident._id }, { $unset: { openAlertsQueuedAt: 1 } });

    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    expect(await deliveries()).toHaveLength(1);
  });

  it('sends to every enabled channel, and not to a disabled one', async () => {
    const user = await makeUser();
    await addChannel(user._id, 'discord', DISCORD_URL);
    await addChannel(user._id, 'webhook', WEBHOOK_URL);
    await addChannel(user._id, 'slack', 'https://hooks.slack.com/services/T0/B0/xyz', { enabled: false });
    const config = await makeConfig(user._id);

    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await deliverAll();

    const sent = (await deliveries()).map((d) => d.channelType).sort();
    expect(sent).toEqual(['discord', 'email', 'webhook']);
    expect(posted.map((p) => p.url).sort()).toEqual([DISCORD_URL, WEBHOOK_URL].sort());
  });

  it('honours a monitor that turns alerts off, or lists only some channels', async () => {
    const user = await makeUser();
    const discord = await addChannel(user._id, 'discord', DISCORD_URL);
    await addChannel(user._id, 'webhook', WEBHOOK_URL);

    const quiet = await makeConfig(user._id, { name: 'quiet', alertsEnabled: false });
    await runChecks(String(quiet._id), [DOWN, DOWN, DOWN]);
    expect(await deliveries()).toHaveLength(0);

    const picky = await makeConfig(user._id, { name: 'picky', alertChannelIds: [discord._id] });
    await runChecks(String(picky._id), [DOWN, DOWN, DOWN]);
    expect((await deliveries()).map((d) => d.channelType)).toEqual(['discord']);
  });

  it('sends "recovered" only to channels that were told it went down', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]); // email only
    await addChannel(user._id, 'discord', DISCORD_URL); // added mid-outage
    await runChecks(String(config._id), [UP, UP], 3);

    const resolved = (await deliveries()).filter((d) => d.kind === 'incident_resolved');
    expect(resolved.map((d) => d.channelType)).toEqual(['email']);
  });

  it('does not send a recovery for an incident whose "down" alert was never wanted', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id, { alertsEnabled: false });
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, UP, UP]);
    expect(await deliveries()).toHaveLength(0);
  });

  it('stops sending alert emails to one account after its daily limit', async () => {
    vi.stubEnv('MAX_ALERT_EMAILS_PER_USER_PER_DAY', '1');
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, UP, UP]);
    await deliverAll();

    const all = await deliveries();
    expect(all.map((d) => [d.kind, d.status])).toEqual([
      ['incident_opened', 'sent'],
      ['incident_resolved', 'skipped'],
    ]);
    expect(all[1]!.lastError).toMatch(/Daily limit of 1/);
    expect(brevoCalls()).toHaveLength(1);
  });

  it("does not count another account's emails against the limit", async () => {
    vi.stubEnv('MAX_ALERT_EMAILS_PER_USER_PER_DAY', '1');
    const a = await makeUser();
    const b = await UserModel.create({ email: 'bob@example.com', passwordHash: 'x', emailVerifiedAt: new Date() });
    const ca = await makeConfig(a._id);
    const cb = await makeConfig(b._id);
    await runChecks(String(ca._id), [DOWN, DOWN, DOWN]);
    await runChecks(String(cb._id), [DOWN, DOWN, DOWN], 10);
    expect((await deliveries()).map((d) => d.status)).toEqual(['pending', 'pending']);
  });

  it('has one email channel per account, created on demand', async () => {
    const user = await makeUser();
    const [a, b] = await Promise.all([ensureEmailChannel(user._id), ensureEmailChannel(user._id)]);
    expect(String(a._id)).toBe(String(b._id));
    expect(await AlertChannelModel.countDocuments({ userId: user._id })).toBe(1);
  });
});

describe('Discord, Slack and webhook delivery', () => {
  async function outage(url: string, type: 'discord' | 'slack' | 'webhook') {
    const user = await makeUser();
    await AlertChannelModel.create({ userId: user._id, type: 'email', name: 'Email', enabled: false });
    await addChannel(user._id, type, url);
    const config = await makeConfig(user._id, { name: 'Pay <b>@everyone</b>' });
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await deliverAll();
    return config;
  }

  it('posts a Discord embed that cannot ping anyone', async () => {
    await outage(DISCORD_URL, 'discord');
    const body = JSON.parse(posted[0]!.body);
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds[0].title).toContain('is down');
    expect(body.embeds[0].fields[0]).toEqual({ name: 'Cause', value: 'Status 503 counts as down', inline: false });
  });

  it('escapes Slack control characters in text that came from a monitor', async () => {
    await outage('https://hooks.slack.com/services/T0/B0/xyz', 'slack');
    const body = JSON.parse(posted[0]!.body);
    expect(body.text).toContain('&lt;b&gt;@everyone&lt;/b&gt;');
    expect(body.text).not.toContain('<b>');
  });

  it('signs a custom webhook so the receiver can check who sent it', async () => {
    await outage(WEBHOOK_URL, 'webhook');
    const { body, headers } = posted[0]!;
    expect(headers['x-sentinel-event']).toBe('incident.opened');
    expect(headers['x-sentinel-signature']).toBe(`sha256=${signPayload('whsec_test', headers['x-sentinel-timestamp']!, body)}`);
    // A different secret gives a different signature.
    expect(headers['x-sentinel-signature']).not.toBe(`sha256=${signPayload('other', headers['x-sentinel-timestamp']!, body)}`);

    const payload = JSON.parse(body);
    expect(payload.event).toBe('incident.opened');
    expect(payload.deliveryId).toBe(headers['x-sentinel-delivery']);
    expect(payload.incident.status).toBe('open');
    expect(payload.monitor.name).toBe('Pay <b>@everyone</b>');
  });

  it('retries a receiver that answers 5xx, and gives up on one that answers 4xx', async () => {
    const user = await makeUser();
    await AlertChannelModel.create({ userId: user._id, type: 'email', name: 'Email', enabled: false });
    await addChannel(user._id, 'webhook', WEBHOOK_URL);
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const [d] = await deliveries();

    webhookStatus[WEBHOOK_URL] = 500;
    await expect(processDelivery(String(d!._id), { lastAttempt: false })).rejects.toThrow(/HTTP 500/);
    webhookStatus[WEBHOOK_URL] = 404;
    const result = await processDelivery(String(d!._id), { lastAttempt: false });
    expect(result).toMatchObject({ status: 'failed' });
    expect(result.error).toMatch(/HTTP 404/);
  });

  it('does not retry an address the URL guard refuses', async () => {
    const user = await makeUser();
    await AlertChannelModel.create({ userId: user._id, type: 'email', name: 'Email', enabled: false });
    await addChannel(user._id, 'webhook', 'http://169.254.169.254/latest');
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    executeApiTest.mockImplementation(async (req: any) =>
      req.method === 'POST'
        ? { success: false, statusCode: null, responseTime: 1, data: null, rawBody: '', bodyTruncated: false, headers: null, error: { type: 'BLOCKED_URL', message: 'Private or local addresses are not allowed' } }
        : { success: true, statusCode: DOWN, responseTime: 20, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null }
    );
    const [d] = await deliveries();
    const result = await processDelivery(String(d!._id), { lastAttempt: false });
    expect(result.status).toBe('failed');
  });

  it('fails clearly, without retrying, when a saved address cannot be decrypted', async () => {
    const user = await makeUser();
    await AlertChannelModel.create({ userId: user._id, type: 'email', name: 'Email', enabled: false });
    const channel = await addChannel(user._id, 'discord', DISCORD_URL);
    await AlertChannelModel.updateOne({ _id: channel._id }, { target: encryptValue(DISCORD_URL, 'some-other-context') });
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const [d] = await deliveries();
    const result = await processDelivery(String(d!._id), { lastAttempt: false });
    expect(result.status).toBe('failed');
    expect(result.error).toMatch(/decrypt/);
  });

  it('skips a channel that was deleted before the message went out', async () => {
    const user = await makeUser();
    await AlertChannelModel.create({ userId: user._id, type: 'email', name: 'Email', enabled: false });
    const channel = await addChannel(user._id, 'discord', DISCORD_URL);
    const config = await makeConfig(user._id);
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await channel.deleteOne();
    const [d] = await deliveries();
    expect((await processDelivery(String(d!._id), { lastAttempt: false })).status).toBe('skipped');
    expect(posted).toHaveLength(0);
  });
});

describe('the sweeper', () => {
  it('creates the alerts for an incident whose dispatch was lost in a crash', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    const incident = await IncidentModel.create({
      userId: user._id,
      apiConfigId: config._id,
      status: 'open',
      startedAt: new Date(Date.now() - 5 * MINUTE),
      openedAt: new Date(Date.now() - 60_000),
      cause: 'HTTP 503',
    });

    const result = await sweepNotifications();
    expect(result.dispatched).toBe(1);
    expect(await DeliveryModel.countDocuments({ incidentId: incident._id })).toBe(1);

    // Running it again changes nothing.
    await sweepNotifications();
    expect(await DeliveryModel.countDocuments({ incidentId: incident._id })).toBe(1);
  });

  it('leaves a brand-new incident to the check that opened it', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    await IncidentModel.create({ userId: user._id, apiConfigId: config._id, status: 'open', startedAt: new Date(), openedAt: new Date(), cause: 'x' });
    expect((await sweepNotifications()).dispatched).toBe(0);
  });

  it('does not alert about an old incident it never handled', async () => {
    const user = await makeUser();
    const config = await makeConfig(user._id);
    const longAgo = new Date(Date.now() - 24 * 60 * MINUTE);
    await IncidentModel.create({ userId: user._id, apiConfigId: config._id, status: 'open', startedAt: longAgo, openedAt: longAgo, cause: 'x' });
    expect((await sweepNotifications()).dispatched).toBe(0);
    expect(await deliveries()).toHaveLength(0);
  });

  it('gives up on a delivery that has been pending for hours', async () => {
    const user = await makeUser();
    const stale = await DeliveryModel.create({
      userId: user._id, kind: 'test_alert', channelType: 'email', channelName: 'Email',
      createdAt: new Date(Date.now() - 3 * 60 * MINUTE),
    });
    expect((await sweepNotifications()).gaveUp).toBe(1);
    expect((await DeliveryModel.findById(stale._id))!.status).toBe('failed');
  });
});

describe('secrets in channels', () => {
  it('stores addresses encrypted, readable only with the channel id', async () => {
    const user = await makeUser();
    const channel = await addChannel(user._id, 'discord', DISCORD_URL);
    const raw = (await AlertChannelModel.findById(channel._id).lean())!;
    expect(raw.target).not.toContain('discord');
    expect(decryptValue(raw.target!, channelContext(channel._id))).toBe(DISCORD_URL);
    expect(() => decryptValue(raw.target!, channelContext(new Types.ObjectId()))).toThrow();
  });
});
