const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import { createApp } from '../src/app.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { LiveEventBus, setActiveLiveEventBus, TICKET_TTL_SECONDS } from '../src/services/liveEvents.service.js';
import type { LiveEvent } from '../src/services/liveEvents.service.js';
import { SseHub, setActiveSseHub } from '../src/services/sseHub.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const prefix = `test-live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const app = createApp();
let server: Server;
let baseUrl: string;
let bus: LiveEventBus;
let hub: SseHub;
let sweeper: Redis;
let ada: TestUser;
let bob: TestUser;
const opened: Array<() => void> = [];

interface Stream {
  status: number;
  /** Everything received so far: [event name, parsed data]. */
  events: Array<[string, any]>;
  raw: () => string;
  waitFor: (predicate: (events: Array<[string, any]>) => boolean, ms?: number) => Promise<void>;
  closed: Promise<void>;
  close: () => void;
}

/** Opens the event stream like a browser would and collects what arrives. */
async function openStream(ticket: string): Promise<Stream> {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/events/stream?ticket=${encodeURIComponent(ticket)}`, {
    signal: controller.signal,
  });
  const events: Array<[string, any]> = [];
  let raw = '';
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => (finish = resolve));
  const stream: Stream = {
    status: response.status,
    events,
    raw: () => raw,
    closed,
    close: () => controller.abort(),
    waitFor: async (predicate, ms = 3000) => {
      const deadline = Date.now() + ms;
      while (!predicate(events)) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting; got ${JSON.stringify(events)}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    },
  };
  opened.push(stream.close);
  if (response.status === 200 && response.body) {
    void (async () => {
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for await (const chunk of response.body as any) {
          const text = decoder.decode(chunk, { stream: true });
          raw += text;
          buffer += text;
          let end: number;
          while ((end = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const name = /^event: (.*)$/m.exec(block)?.[1];
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (name && data !== undefined) events.push([name, JSON.parse(data)]);
          }
        }
      } catch {
        /* aborted */
      }
      finish();
    })();
  } else {
    await response.body?.cancel();
    finish();
  }
  return stream;
}

async function ticketFor(user: TestUser): Promise<string> {
  const res = await as(app, user).post('/api/events/ticket');
  expect(res.status).toBe(200);
  return res.body.ticket;
}

const check = (userId: string, apiConfigId = 'cfg1', extra: Partial<LiveEvent> = {}): LiveEvent =>
  ({
    type: 'check',
    userId,
    apiConfigId,
    isUp: true,
    statusCode: 200,
    responseTime: 12,
    error: null,
    checkedAt: new Date().toISOString(),
    ...extra,
  }) as LiveEvent;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await connectTestDb('liveEvents');
  sweeper = new Redis(inject('redisUrl'));
  bus = new LiveEventBus(inject('redisUrl'), prefix);
  hub = new SseHub({ heartbeatMs: 40, maxPerUser: 2 });
  await bus.subscribe(
    (event) => hub.publish(event),
    () => hub.resyncAll()
  );
  setActiveLiveEventBus(bus);
  setActiveSseHub(hub);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  hub.closeAll();
  setActiveLiveEventBus(null);
  setActiveSseHub(null);
  await new Promise((r) => server.close(r));
  await bus.close();
  const keys = await sweeper.keys(`${prefix}:*`);
  if (keys.length) await sweeper.del(...keys);
  sweeper.disconnect();
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  ada = await createTestUser('ada@example.com');
  bob = await createTestUser('bob@example.com');
});
afterEach(async () => {
  while (opened.length) opened.pop()!();
  await new Promise((r) => setTimeout(r, 20));
});

describe('tickets', () => {
  it('needs a login and the CSRF token', async () => {
    const anon = await fetch(`${baseUrl}/api/events/ticket`, { method: 'POST' });
    expect(anon.status).toBe(401);
    const noCsrf = await fetch(`${baseUrl}/api/events/ticket`, { method: 'POST', headers: { Cookie: ada.cookie } });
    expect(noCsrf.status).toBe(403);
  });

  it('is single use, and short lived', async () => {
    const ticket = await ticketFor(ada);
    const ttl = await sweeper.ttl(
      (await sweeper.keys(`${prefix}:stream-ticket:*`))[0]!
    );
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(TICKET_TTL_SECONDS);

    const first = await openStream(ticket);
    expect(first.status).toBe(200);
    const second = await openStream(ticket);
    expect(second.status).toBe(401);
  });

  it('rejects an unknown, malformed or missing ticket', async () => {
    expect((await openStream('x'.repeat(40))).status).toBe(401);
    expect((await openStream('short')).status).toBe(401);
    const missing = await fetch(`${baseUrl}/api/events/stream`);
    expect(missing.status).toBe(401);
  });

  it('is not stored in clear text', async () => {
    const ticket = await ticketFor(ada);
    const keys = await sweeper.keys(`${prefix}:stream-ticket:*`);
    expect(keys.some((k) => k.includes(ticket))).toBe(false);
  });
});

describe('the stream', () => {
  it('sends the right headers and a ready event', async () => {
    const stream = await openStream(await ticketFor(ada));
    expect(stream.status).toBe(200);
    await stream.waitFor((e) => e.some(([name]) => name === 'ready'));
    expect(stream.raw()).toContain('retry: 3000');
  });

  it('sends each account only its own events', async () => {
    const forAda = await openStream(await ticketFor(ada));
    const forBob = await openStream(await ticketFor(bob));
    await forAda.waitFor((e) => e.length >= 1);
    await forBob.waitFor((e) => e.length >= 1);

    await bus.publish(check(ada.id, 'adas-monitor'));
    await bus.publish(check(bob.id, 'bobs-monitor'));
    await forAda.waitFor((e) => e.some(([n]) => n === 'check'));
    await forBob.waitFor((e) => e.some(([n]) => n === 'check'));
    // Give a wrongly routed event time to arrive.
    await new Promise((r) => setTimeout(r, 100));

    const adaChecks = forAda.events.filter(([n]) => n === 'check');
    const bobChecks = forBob.events.filter(([n]) => n === 'check');
    expect(adaChecks).toHaveLength(1);
    expect(adaChecks[0]![1].apiConfigId).toBe('adas-monitor');
    expect(bobChecks).toHaveLength(1);
    expect(bobChecks[0]![1].apiConfigId).toBe('bobs-monitor');
    // The account id only routes: it is not sent to the browser.
    expect(forAda.raw()).not.toContain(ada.id);
    expect(forBob.raw()).not.toContain(ada.id);
  });

  it('delivers an event to every tab of the account', async () => {
    const a = await openStream(await ticketFor(ada));
    const b = await openStream(await ticketFor(ada));
    await a.waitFor((e) => e.length >= 1);
    await b.waitFor((e) => e.length >= 1);
    await bus.publish({ type: 'incident', userId: ada.id, apiConfigId: 'm', incidentId: 'i', action: 'opened' });
    await a.waitFor((e) => e.some(([n]) => n === 'incident'));
    await b.waitFor((e) => e.some(([n, d]) => n === 'incident' && d.action === 'opened'));
  });

  it('limits the open streams per account', async () => {
    await openStream(await ticketFor(ada));
    await openStream(await ticketFor(ada));
    const third = await openStream(await ticketFor(ada));
    expect(third.status).toBe(429);
    // Another account is not affected
    expect((await openStream(await ticketFor(bob))).status).toBe(200);
  });

  it('frees the slot when a browser leaves', async () => {
    const a = await openStream(await ticketFor(ada));
    const b = await openStream(await ticketFor(ada));
    await b.waitFor((e) => e.length >= 1);
    expect(hub.size).toBe(2);
    a.close();
    await a.closed;
    await vi.waitFor(() => expect(hub.size).toBe(1));
    expect((await openStream(await ticketFor(ada))).status).toBe(200);
  });

  it('sends heartbeats', async () => {
    const stream = await openStream(await ticketFor(ada));
    await vi.waitFor(() => expect(stream.raw()).toContain(': keep-alive'));
  });

  it('tells browsers to refetch after a Redis outage', async () => {
    const stream = await openStream(await ticketFor(ada));
    await stream.waitFor((e) => e.length >= 1);
    // Kill the subscriber's connection the way a Redis restart would; ioredis reconnects by itself.
    const list = (await sweeper.client('LIST')) as string;
    const mine = list
      .split('\n')
      .find((line) => line.includes(`name=live-events:${prefix}`) && line.includes('sub=1'));
    const id = /id=(\d+)/.exec(mine ?? '')?.[1];
    expect(id).toBeDefined();
    await sweeper.call('CLIENT', 'KILL', 'ID', id!);
    await stream.waitFor((e) => e.some(([n]) => n === 'resync'), 5000);
    // and the subscription works again
    await vi.waitFor(async () => {
      await bus.publish(check(ada.id, 'after-outage'));
      expect(stream.events.some(([n, d]) => n === 'check' && d.apiConfigId === 'after-outage')).toBe(true);
    });
  });

  it('is ended by closeAll (shutdown)', async () => {
    const stream = await openStream(await ticketFor(ada));
    await stream.waitFor((e) => e.length >= 1);
    hub.closeAll();
    await stream.closed;
    expect(hub.size).toBe(0);
  });

  it('closes a stream after its maximum age so the session is checked again', async () => {
    const shortHub = new SseHub({ maxAgeMs: 60 });
    setActiveSseHub(shortHub);
    try {
      const stream = await openStream(await ticketFor(ada));
      await stream.closed;
      expect(shortHub.size).toBe(0);
    } finally {
      setActiveSseHub(hub);
    }
  });
});

describe('without live updates configured', () => {
  it('answers 503 for tickets and the stream', async () => {
    setActiveLiveEventBus(null);
    try {
      const res = await as(app, ada).post('/api/events/ticket');
      expect(res.status).toBe(503);
      const stream = await fetch(`${baseUrl}/api/events/stream?ticket=${'a'.repeat(30)}`);
      expect(stream.status).toBe(503);
    } finally {
      setActiveLiveEventBus(bus);
    }
  });
});

describe('what a check publishes', () => {
  let monitorId: string;
  beforeEach(async () => {
    executeApiTest.mockReset();
    const config = await ApiConfigModel.create({
      userId: ada.id,
      name: 'Orders API',
      method: 'GET',
      url: 'https://secret-host.example.com/path?token=s3cr3t',
      headers: { Authorization: 'Bearer top-secret' },
      failuresToOpen: 2,
      successesToClose: 1,
    });
    monitorId = String(config._id);
  });
  const answer = (statusCode: number) =>
    executeApiTest.mockResolvedValue({
      success: statusCode < 500,
      statusCode,
      responseTime: 42,
      data: 'body',
      rawBody: 'body',
      bodyTruncated: false,
      headers: {},
      error: statusCode >= 500 ? { message: `HTTP ${statusCode}` } : null,
    });

  it('reaches the owner within a moment of the check, and nobody else', async () => {
    const owner = await openStream(await ticketFor(ada));
    const other = await openStream(await ticketFor(bob));
    await owner.waitFor((e) => e.length >= 1);
    await other.waitFor((e) => e.length >= 1);

    answer(200);
    const started = Date.now();
    await checkMonitor(monitorId, new Date());
    await owner.waitFor((e) => e.some(([n]) => n === 'check'), 2000);
    expect(Date.now() - started).toBeLessThan(2000);

    const [, data] = owner.events.find(([n]) => n === 'check')!;
    expect(data).toMatchObject({ type: 'check', apiConfigId: monitorId, isUp: true, statusCode: 200, responseTime: 42 });
    await new Promise((r) => setTimeout(r, 100));
    expect(other.events.some(([n]) => n === 'check')).toBe(false);
  });

  it('publishes the incident opening and recovery, without anything private', async () => {
    const owner = await openStream(await ticketFor(ada));
    await owner.waitFor((e) => e.length >= 1);

    answer(503);
    await checkMonitor(monitorId, new Date(Date.now() - 2000));
    await checkMonitor(monitorId, new Date(Date.now() - 1000));
    await owner.waitFor((e) => e.some(([n, d]) => n === 'incident' && d.action === 'opened'));
    answer(200);
    await checkMonitor(monitorId, new Date());
    await owner.waitFor((e) => e.some(([n, d]) => n === 'incident' && d.action === 'resolved'));

    const checks = owner.events.filter(([n]) => n === 'check');
    expect(checks.map(([, d]) => d.isUp)).toEqual([false, false, true]);
    const everything = owner.raw();
    for (const secret of ['secret-host', 's3cr3t', 'top-secret', 'Bearer', ada.email]) {
      expect(everything).not.toContain(secret);
    }
  });

  it('does not slow a check down or fail it when Redis is unreachable', async () => {
    const dead = new LiveEventBus('redis://127.0.0.1:1', prefix);
    setActiveLiveEventBus(dead);
    try {
      answer(200);
      const started = Date.now();
      const outcome = await checkMonitor(monitorId, new Date());
      expect(outcome.status).toBe('recorded');
      expect(Date.now() - started).toBeLessThan(1000);
    } finally {
      setActiveLiveEventBus(bus);
      await dead.close();
    }
  });
});
