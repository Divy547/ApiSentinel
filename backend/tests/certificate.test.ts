import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/apiExecuter.js')>()),
  executeApiTest,
}));

import { AlertChannelModel } from '../src/models/alertChannel.model.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { UserModel } from '../src/models/user.model.js';
import { certificateExpiry } from '../src/services/apiExecuter.js';
import { emailFor, title, webhookPayload } from '../src/services/alertMessages.js';
import type { AlertContent } from '../src/services/alertMessages.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { warningLevel } from '../src/services/certificate.service.js';
import { channelContext, processDelivery } from '../src/services/notification.service.js';
import { encryptValue } from '../src/services/secrets.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const DAY = 24 * 60 * 60 * 1000;
const posted: { url: string; body: string; headers: Record<string, string> }[] = [];
let certAt: Date | null = null;
let slot = 0;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('CLIENT_ORIGIN', 'https://app.sentinel.test');
  await connectTestDb('certificate');
});
afterAll(async () => {
  await disconnectTestDb();
  vi.unstubAllEnvs();
});
beforeEach(async () => {
  await clearTestDb();
  posted.length = 0;
  certAt = null;
  slot = 0;
  executeApiTest.mockReset().mockImplementation(async (req: any) => {
    if (req.method === 'POST') {
      posted.push({ url: req.url, body: req.body, headers: req.headers });
      return { success: true, statusCode: 204, responseTime: 5, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null, certExpiresAt: null };
    }
    return { success: true, statusCode: 200, responseTime: 20, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null, certExpiresAt: certAt };
  });
});

const inDays = (days: number) => new Date(Date.now() + days * DAY + 60_000);

async function setup(extra: object = {}) {
  const user = await UserModel.create({ email: 'ada@example.com', passwordHash: 'x', emailVerifiedAt: new Date() });
  const _id = new Types.ObjectId();
  await AlertChannelModel.create({
    _id, userId: user._id, type: 'webhook', name: 'Ops hook', hint: 'hooks.example.com',
    target: encryptValue('https://hooks.example.com/x', channelContext(_id)),
  });
  const config = await ApiConfigModel.create({ userId: user._id, name: 'Shop API', method: 'GET', url: 'https://shop.example.com', alertChannelIds: [_id], ...extra });
  return { user, config };
}
const check = (id: unknown) => checkMonitor(String(id), new Date(Date.now() + slot++ * 60_000));
const warnings = () => DeliveryModel.find({ kind: 'ssl_expiring' }).sort({ createdAt: 1 }).lean();

describe('warningLevel', () => {
  it.each([
    [30, null], [15.5, null], [15, null], [14.5, 14], [14, 14], [13, 14], [10, 14], [7.5, 7], [7, 7], [5, 7], [3, 3], [2, 3], [1, 1], [0.5, 1], [-2, 1],
  ])('%s days left is level %s', (days, level) => {
    // add a minute so the whole-days arithmetic is not at the edge
    expect(warningLevel(inDays(days as number))).toBe(level);
  });
});

describe('reading the certificate', () => {
  it('reads the expiry from the connection', () => {
    const response = { request: { socket: { getPeerCertificate: () => ({ valid_to: 'Mar  5 12:00:00 2027 GMT' }) } } };
    expect(certificateExpiry(response as never)?.toISOString()).toBe('2027-03-05T12:00:00.000Z');
  });
  it.each([
    ['plain HTTP (a socket without certificates)', { request: { socket: {} } }],
    ['no request', {}],
    ['an empty certificate', { request: { socket: { getPeerCertificate: () => ({}) } } }],
    ['an unreadable date', { request: { socket: { getPeerCertificate: () => ({ valid_to: 'soon' }) } } }],
    ['a socket that throws', { request: { socket: { getPeerCertificate: () => { throw new Error('closed'); } } } }],
  ])('gives null for %s', (_name, response) => {
    expect(certificateExpiry(response as never)).toBeNull();
  });
});

describe('certificate warnings', () => {
  it('remembers the expiry and stays quiet while there is plenty of time', async () => {
    const { config } = await setup();
    certAt = inDays(60);
    await check(config._id);
    await check(config._id);
    const stored = await ApiConfigModel.findById(config._id).lean();
    expect(stored!.sslExpiresAt!.getTime()).toBe(certAt.getTime());
    expect(stored!.sslWarnedLevel).toBeUndefined();
    expect(await warnings()).toHaveLength(0);
  });

  it('warns once per level, as the date comes closer', async () => {
    const { config } = await setup();
    const expiry = inDays(10);
    certAt = expiry;
    await check(config._id);
    await check(config._id);
    expect(await warnings()).toHaveLength(1); // level 14, once however many checks follow

    certAt = expiry; // five days on, the same certificate
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 5 * DAY);
      await check(config._id);
      await check(config._id);
      expect(await warnings()).toHaveLength(2); // level 7
      vi.setSystemTime(Date.now() + 4.5 * DAY);
      await check(config._id);
      expect(await warnings()).toHaveLength(3); // level 1
      await check(config._id);
    } finally {
      vi.useRealTimers();
    }
    expect(await warnings()).toHaveLength(3);
    expect((await warnings()).every((w) => w.certExpiresAt!.getTime() === expiry.getTime())).toBe(true);
  });

  it('sends only the closest level when a certificate is first seen late', async () => {
    const { config } = await setup();
    certAt = inDays(2);
    await check(config._id);
    expect(await warnings()).toHaveLength(1);
    expect((await ApiConfigModel.findById(config._id).lean())!.sslWarnedLevel).toBe(3);
  });

  it('starts over when the certificate is renewed', async () => {
    const { config } = await setup();
    certAt = inDays(5);
    await check(config._id);
    expect(await warnings()).toHaveLength(1);

    certAt = inDays(80); // renewed
    await check(config._id);
    const renewed = await ApiConfigModel.findById(config._id).lean();
    expect(renewed!.sslExpiresAt!.getTime()).toBe(certAt.getTime());
    expect(renewed!.sslWarnedLevel).toBeUndefined();
    expect(await warnings()).toHaveLength(1);

    certAt = inDays(9); // and the new one is running out
    await check(config._id);
    expect(await warnings()).toHaveLength(2);
  });

  it('is silent when switched off, and still warns after it is switched on again', async () => {
    const { config } = await setup({ sslWarnings: false });
    certAt = inDays(3);
    await check(config._id);
    expect(await warnings()).toHaveLength(0);
    expect((await ApiConfigModel.findById(config._id).lean())!.sslExpiresAt).toBeInstanceOf(Date);

    await ApiConfigModel.updateOne({ _id: config._id }, { sslWarnings: true });
    await check(config._id);
    expect(await warnings()).toHaveLength(1);
  });

  it('follows the monitor\'s alert settings', async () => {
    const { config } = await setup({ alertsEnabled: false });
    certAt = inDays(3);
    await check(config._id);
    expect(await warnings()).toHaveLength(0);
  });

  it('ignores plain HTTP monitors', async () => {
    const { config } = await setup({ url: 'http://shop.example.com' });
    certAt = null;
    await check(config._id);
    const stored = await ApiConfigModel.findById(config._id).lean();
    expect(stored!.sslExpiresAt).toBeUndefined();
    expect(await warnings()).toHaveLength(0);
  });

  it('tries again at the next check when the warning could not be queued, and never fails the check', async () => {
    const { config } = await setup();
    certAt = inDays(3);
    const find = vi.spyOn(AlertChannelModel, 'find').mockImplementationOnce(() => {
      throw new Error('database hiccup');
    });
    const outcome = await check(config._id);
    find.mockRestore();
    expect(outcome.status).toBe('recorded');
    expect(await warnings()).toHaveLength(0);
    expect((await ApiConfigModel.findById(config._id).lean())!.sslWarnedLevel).toBeUndefined();

    await check(config._id);
    expect(await warnings()).toHaveLength(1);
  });

  it('is sent to the channel as a webhook event', async () => {
    const { config } = await setup();
    certAt = inDays(6);
    await check(config._id);
    const [delivery] = await warnings();
    expect(delivery).toMatchObject({ channelName: 'Ops hook', status: 'pending' });

    const result = await processDelivery(String(delivery!._id), { lastAttempt: false });
    expect(result.status).toBe('sent');
    expect(posted).toHaveLength(1);
    const body = JSON.parse(posted[0]!.body);
    expect(body).toMatchObject({
      event: 'certificate.expiring',
      monitor: { id: String(config._id), name: 'Shop API' },
      incident: null,
      certificate: { expiresAt: certAt!.toISOString(), daysLeft: 6 },
      url: `https://app.sentinel.test/dashboard/monitors/${config._id}`,
    });
    expect(posted[0]!.headers['x-sentinel-event']).toBe('certificate.expiring');
  });
});

describe('the message', () => {
  const content: AlertContent = {
    kind: 'ssl_expiring', deliveryId: 'd1', monitorName: 'Shop <API>', monitorId: 'm1', link: 'https://app/x',
    certExpiresAt: new Date('2027-01-05T10:00:00Z'), daysLeft: 3,
  };
  it('says what is wrong and when', () => {
    expect(title(content)).toBe('Shop <API>: certificate expires in 3 days');
    expect(title({ ...content, daysLeft: 1 })).toBe('Shop <API>: certificate expires in 1 day');
    expect(title({ ...content, daysLeft: 0 })).toContain('today or has expired');
    const email = emailFor(content, 'ada@example.com');
    expect(email.subject).toBe('Shop <API>: certificate expires in 3 days');
    expect(email.text).toContain('Expires: 5 Jan 2027, 10:00 AM (UTC)');
    expect(email.html).toContain('Shop &lt;API&gt;'); // escaped
    expect(webhookPayload(content).certificate).toEqual({ expiresAt: '2027-01-05T10:00:00.000Z', daysLeft: 3 });
    expect(webhookPayload({ ...content, kind: 'test_alert' }).certificate).toBeNull();
  });
});
