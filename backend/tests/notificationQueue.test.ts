const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { Redis } from 'ioredis';
import { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { UserModel } from '../src/models/user.model.js';
import { createRedisConnection } from '../src/queue/monitorQueue.js';
import { createNotificationQueue, DELIVERY_ATTEMPTS } from '../src/queue/notificationQueue.js';
import { createNotificationWorker } from '../src/queue/notificationWorker.js';
import { enqueueDelivery, setActiveNotificationQueue, sweepNotifications } from '../src/services/notification.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const fetchMock = vi.fn();
const prefix = `test-notify-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let connection: Redis;
let workerConnection: Redis;
let queue: ReturnType<typeof createNotificationQueue>;
let worker: ReturnType<typeof createNotificationWorker> | undefined;
let userId: Types.ObjectId;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('EMAIL_PROVIDER', 'brevo');
  vi.stubEnv('EMAIL_API_KEY', 'k');
  vi.stubEnv('EMAIL_FROM', 'alerts@sentinel.test');
  await connectTestDb('notificationQueue');
  connection = createRedisConnection(inject('redisUrl'));
  workerConnection = createRedisConnection(inject('redisUrl'));
  // 30 ms instead of 15 s between tries
  queue = createNotificationQueue(connection, prefix, 30);
  setActiveNotificationQueue(queue);
});
afterAll(async () => {
  setActiveNotificationQueue(null);
  await queue.obliterate({ force: true }).catch(() => {});
  await queue.close();
  connection.disconnect();
  workerConnection.disconnect();
  await disconnectTestDb();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await clearTestDb();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  userId = (await UserModel.create({ email: 'ada@example.com', passwordHash: 'x', emailVerifiedAt: new Date() }))._id;
  worker = createNotificationWorker({ connection: workerConnection, prefix, concurrency: 2 });
});
afterEach(async () => {
  await worker?.close();
  await queue.obliterate({ force: true }).catch(() => {});
});

const newDelivery = (extra: object = {}) =>
  DeliveryModel.create({ userId, kind: 'test_alert', channelType: 'email', channelName: 'Email', ...extra });

async function waitFor<T>(read: () => Promise<T | undefined | false>, ms = 8000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 25));
  }
}

const settled = (id: unknown) => async () => {
  const d = await DeliveryModel.findById(id).lean();
  return d && d.status !== 'pending' ? d : false;
};

describe('the notification worker', () => {
  it('delivers a queued message', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 201 }));
    const d = await newDelivery();
    await enqueueDelivery(String(d._id));
    const done = await waitFor(settled(d._id));
    expect(done.status).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries through the queue until the provider recovers, and sends once', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response('busy', { status: 502 }))
      .mockResolvedValue(new Response('{}', { status: 201 }));
    const d = await newDelivery();
    await enqueueDelivery(String(d._id));

    const done = await waitFor(settled(d._id));
    expect(done.status).toBe('sent');
    expect(done.attempts).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('records a failure after the last attempt, and stops', async () => {
    fetchMock.mockResolvedValue(new Response('down', { status: 503 }));
    const d = await newDelivery();
    await enqueueDelivery(String(d._id));

    const done = await waitFor(settled(d._id));
    expect(done.status).toBe('failed');
    expect(done.attempts).toBe(DELIVERY_ATTEMPTS);
    expect(done.lastError).toMatch(/gave up/);
    expect(fetchMock).toHaveBeenCalledTimes(DELIVERY_ATTEMPTS);
  });

  it('adding the same delivery twice sends one message', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 201 }));
    const d = await newDelivery();
    await Promise.all([enqueueDelivery(String(d._id)), enqueueDelivery(String(d._id))]);
    await waitFor(settled(d._id));
    await new Promise((r) => setTimeout(r, 200));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is rebuilt from MongoDB after Redis loses everything', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 201 }));
    // Saved, but its job was lost (Redis restarted before the worker took it).
    const d = await newDelivery({ createdAt: new Date(Date.now() - 2 * 60_000) });
    const sweeper = new Redis(inject('redisUrl'));
    const keys = await sweeper.keys(`${prefix}:*`);
    if (keys.length) await sweeper.del(...keys);
    sweeper.disconnect();

    expect((await sweepNotifications()).requeued).toBe(1);
    const done = await waitFor(settled(d._id));
    expect(done.status).toBe('sent');
  });
});

describe('from a failing API to an email', () => {
  it('sends one "down" and one "recovered" email through the queue, even when a delivery needs a retry', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('busy', { status: 503 })) // the "down" email is retried
      .mockResolvedValue(new Response('{}', { status: 201 }));
    const config = await ApiConfigModel.create({ userId, name: 'Orders', method: 'GET', url: 'https://example.com' });
    const answer = (statusCode: number) => ({ success: true, statusCode, responseTime: 10, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null });

    // The API goes down...
    for (let i = 0; i < 5; i++) {
      executeApiTest.mockResolvedValueOnce(answer(503));
      await checkMonitor(String(config._id), new Date(Date.UTC(2026, 0, 1, 12, i)));
    }
    await waitFor(async () => (await DeliveryModel.countDocuments({ status: 'sent' })) === 1);

    // ...and comes back.
    for (let i = 5; i < 8; i++) {
      executeApiTest.mockResolvedValueOnce(answer(200));
      await checkMonitor(String(config._id), new Date(Date.UTC(2026, 0, 1, 12, i)));
    }
    await waitFor(async () => (await DeliveryModel.countDocuments({ status: 'sent' })) === 2);
    await new Promise((r) => setTimeout(r, 200));

    const subjects = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).subject);
    // "is down" twice (the first try failed), "has recovered" once
    expect(subjects).toEqual(['Orders is down', 'Orders is down', 'Orders has recovered']);
    expect((await DeliveryModel.find({}).sort({ createdAt: 1 }).lean()).map((d) => [d.kind, d.status])).toEqual([
      ['incident_opened', 'sent'],
      ['incident_resolved', 'sent'],
    ]);
  });
});
