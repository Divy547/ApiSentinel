import { Types } from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { Worker } from 'bullmq';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { createMonitorQueue, createRedisConnection, MONITOR_QUEUE, slotFromJobId } from '../src/queue/monitorQueue.js';
import { createMonitorWorker } from '../src/queue/worker.js';
import { MonitorScheduler, schedulerId } from '../src/services/scheduler.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';
import { createTestQueue } from './helpers/redis.js';

// A "minute" of 100 ms, so schedules tick quickly.
const MINUTE_MS = 100;

let q: ReturnType<typeof createTestQueue>;
let scheduler: MonitorScheduler;
const workers: Worker[] = [];
const extraConnections: ReturnType<typeof createRedisConnection>[] = [];

beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await connectTestDb('scheduler');
  await ApiMonitorLogModel.init();
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  executeApiTest.mockReset();
  executeApiTest.mockResolvedValue({ success: true, statusCode: 200, responseTime: 5, data: null, headers: null, error: null });
  q = createTestQueue('scheduler');
  scheduler = new MonitorScheduler(q.queue, MINUTE_MS);
});
afterEach(async () => {
  await Promise.all(workers.splice(0).map((w) => w.close(true)));
  extraConnections.splice(0).forEach((c) => c.disconnect());
  await q.cleanup();
});

function startWorker(concurrency = 5) {
  const connection = createRedisConnection(q.url);
  extraConnections.push(connection);
  const worker = createMonitorWorker({ connection, prefix: q.prefix, concurrency });
  workers.push(worker);
  return worker;
}

const makeConfig = (extra: object = {}) =>
  ApiConfigModel.create({ userId: new Types.ObjectId(), name: 'm', method: 'GET', url: 'https://example.com', ...extra });

const keys = async () => (await q.queue.getJobSchedulers(0, -1)).map((s) => s.key);

describe('slotFromJobId', () => {
  it('reads the scheduled time from a repeat job id', () => {
    expect(slotFromJobId('repeat:monitor:abc:1797607897158')?.getTime()).toBe(1797607897158);
    expect(slotFromJobId('42')?.getTime()).toBe(42);
    expect(slotFromJobId(undefined)).toBeUndefined();
    expect(slotFromJobId('repeat:x:nope')).toBeUndefined();
  });
});

describe('MonitorScheduler', () => {
  it('schedules an active monitor at its interval, defaulting to 5 minutes', async () => {
    const monitor = await makeConfig();
    await scheduler.upsert(monitor);
    const [job] = await q.queue.getJobSchedulers(0, -1);
    expect(job).toMatchObject({ key: schedulerId(String(monitor._id)), every: 5 * MINUTE_MS });
    expect(job!.template?.data).toEqual({ configId: String(monitor._id) });
  });

  it.each([1, 15, 30])('uses a %i-minute interval', async (intervalMin) => {
    const monitor = await makeConfig({ intervalMin });
    await scheduler.upsert(monitor);
    expect((await q.queue.getJobSchedulers(0, -1))[0]!.every).toBe(intervalMin * MINUTE_MS);
  });

  it('rejects an interval that is not allowed', async () => {
    await expect(makeConfig({ intervalMin: 7 })).rejects.toThrow();
  });

  it('changes the interval on a second upsert without adding a schedule', async () => {
    const monitor = await makeConfig();
    await scheduler.upsert(monitor);
    await scheduler.upsert({ _id: monitor._id, intervalMin: 15, paused: false });
    const all = await q.queue.getJobSchedulers(0, -1);
    expect(all).toHaveLength(1);
    expect(all[0]!.every).toBe(15 * MINUTE_MS);
  });

  it('removes the schedule when a monitor is paused or deleted', async () => {
    const monitor = await makeConfig();
    await scheduler.upsert(monitor);
    await scheduler.upsert({ _id: monitor._id, intervalMin: 5, paused: true });
    expect(await keys()).toEqual([]);

    await scheduler.upsert(monitor);
    await scheduler.remove(String(monitor._id));
    expect(await keys()).toEqual([]);
  });

  describe('reconcile', () => {
    it('rebuilds every schedule after Redis loses its data', async () => {
      const a = await makeConfig({ intervalMin: 1 });
      const b = await makeConfig({ intervalMin: 30 });
      await scheduler.reconcile();
      expect((await keys()).sort()).toEqual([schedulerId(String(a._id)), schedulerId(String(b._id))].sort());

      await q.wipe();
      expect(await keys()).toEqual([]);

      expect(await scheduler.reconcile()).toEqual({ added: 2, removed: 0 });
      const restored = Object.fromEntries((await q.queue.getJobSchedulers(0, -1)).map((s) => [s.key, s.every]));
      expect(restored).toEqual({
        [schedulerId(String(a._id))]: MINUTE_MS,
        [schedulerId(String(b._id))]: 30 * MINUTE_MS,
      });
      // and the monitors themselves were never touched
      expect(await ApiConfigModel.countDocuments()).toBe(2);
    });

    it('skips paused monitors and removes schedules of deleted or paused ones', async () => {
      const kept = await makeConfig();
      const paused = await makeConfig({ paused: true });
      const gone = await makeConfig();
      await scheduler.upsert(gone);
      await scheduler.upsert({ _id: paused._id, intervalMin: 5, paused: false }); // stale: now paused in MongoDB
      await gone.deleteOne();

      const result = await scheduler.reconcile();
      expect(result).toEqual({ added: 1, removed: 2 });
      expect(await keys()).toEqual([schedulerId(String(kept._id))]);
    });

    it('leaves correct schedules alone, so running it often does not move check times', async () => {
      await makeConfig();
      await scheduler.reconcile();
      const before = (await q.queue.getJobSchedulers(0, -1))[0]!.next;
      expect(await scheduler.reconcile()).toEqual({ added: 0, removed: 0 });
      expect((await q.queue.getJobSchedulers(0, -1))[0]!.next).toBe(before);
    });

    it('does not touch schedules that are not monitors', async () => {
      await q.queue.upsertJobScheduler('something-else', { every: 60_000 }, { name: 'x', data: { configId: 'x' } });
      await scheduler.reconcile();
      expect(await keys()).toEqual(['something-else']);
    });
  });
});

describe('worker', () => {
  const waitForLogs = (count: number) =>
    vi.waitFor(async () => expect(await ApiMonitorLogModel.countDocuments()).toBeGreaterThanOrEqual(count), { timeout: 8000, interval: 50 });

  it('checks a scheduled monitor repeatedly, one log per time slot', async () => {
    const monitor = await makeConfig({ intervalMin: 1 });
    await scheduler.upsert(monitor);
    startWorker();

    await waitForLogs(4);

    const logs = await ApiMonitorLogModel.find({ apiConfigId: monitor._id });
    const slots = logs.map((l) => l.slot!.getTime());
    expect(new Set(slots).size).toBe(slots.length);
    expect(logs.every((l) => l.isUp && l.statusCode === 200)).toBe(true);
  });

  it('never checks a slot twice when two workers run at once', async () => {
    const monitors = await Promise.all([makeConfig({ intervalMin: 1 }), makeConfig({ intervalMin: 1 })]);
    for (const m of monitors) await scheduler.upsert(m);
    startWorker(2);
    startWorker(2);

    await waitForLogs(8);
    await Promise.all(workers.splice(0).map((w) => w.close()));

    const logs = await ApiMonitorLogModel.find();
    const ids = logs.map((l) => `${l.apiConfigId}:${l.slot!.getTime()}`);
    expect(new Set(ids).size).toBe(ids.length);
    // the executor ran exactly as often as logs were stored: no wasted duplicate requests
    expect(executeApiTest).toHaveBeenCalledTimes(logs.length);
  });

  it('keeps checking while the API restarts, and finds its schedules again afterwards', async () => {
    const monitor = await makeConfig({ intervalMin: 1 });
    await scheduler.upsert(monitor);
    startWorker();
    await waitForLogs(2);

    // "Restart the API": close its queue handle, then connect a new one. Only the worker
    // keeps running, and the schedules live in Redis, not in the API process.
    await q.queue.close();
    const before = await ApiMonitorLogModel.countDocuments();
    await waitForLogs(before + 2); // checks continue while the API is down

    const apiConnection = createRedisConnection(q.url);
    extraConnections.push(apiConnection);
    const restarted = new MonitorScheduler(createMonitorQueue(apiConnection, q.prefix), MINUTE_MS);
    expect(await restarted.reconcile()).toEqual({ added: 0, removed: 0 });
    await restarted['queue'].close();
  });

  it('recovers when Redis is wiped while a worker is running', async () => {
    const monitor = await makeConfig({ intervalMin: 1 });
    await scheduler.reconcile();
    startWorker();
    await waitForLogs(2);

    await q.wipe();
    await new Promise((r) => setTimeout(r, 300));
    const frozenAt = await ApiMonitorLogModel.countDocuments();

    await scheduler.reconcile(); // what the worker process does every few minutes
    await waitForLogs(frozenAt + 2);
    expect(await ApiMonitorLogModel.countDocuments({ apiConfigId: monitor._id })).toBeGreaterThan(frozenAt);
  });

  it('stops checking a monitor that is paused in MongoDB even if its schedule is still in Redis', async () => {
    const monitor = await makeConfig({ intervalMin: 1 });
    await scheduler.upsert(monitor);
    await ApiConfigModel.updateOne({ _id: monitor._id }, { paused: true });
    startWorker();
    await new Promise((r) => setTimeout(r, 600));
    expect(await ApiMonitorLogModel.countDocuments()).toBe(0);
    expect(executeApiTest).not.toHaveBeenCalled();
  });

  it('lets a check that is running finish when the worker is closed', async () => {
    const monitor = await makeConfig({ intervalMin: 1 });
    let release!: () => void;
    executeApiTest.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve({ success: true, statusCode: 200, responseTime: 5, data: null, headers: null, error: null })))
    );
    await scheduler.upsert(monitor);
    const worker = startWorker(1);
    await vi.waitFor(() => expect(executeApiTest).toHaveBeenCalledTimes(1), { timeout: 5000 });

    const closing = worker.close(); // graceful: waits for the active job
    let closed = false;
    closing.then(() => (closed = true));
    await new Promise((r) => setTimeout(r, 200));
    expect(closed).toBe(false);

    release();
    await closing;
    expect(await ApiMonitorLogModel.countDocuments({ apiConfigId: monitor._id })).toBe(1);
  });

  it('retries a job when MongoDB fails, and records the check once', async () => {
    const monitor = await makeConfig({ intervalMin: 30 }); // slow schedule: only the first tick matters
    const original = ApiMonitorLogModel.create.bind(ApiMonitorLogModel);
    let failures = 1;
    const spy = vi.spyOn(ApiMonitorLogModel, 'create').mockImplementation(((...args: unknown[]) => {
      if (failures-- > 0) return Promise.reject(new Error('mongo hiccup'));
      return (original as any)(...args);
    }) as any);
    await q.queue.add('check', { configId: String(monitor._id) }, { jobId: 'manual-1', attempts: 3, backoff: { type: 'fixed', delay: 50 } });
    startWorker();

    await vi.waitFor(async () => expect(await ApiMonitorLogModel.countDocuments()).toBe(1), { timeout: 8000, interval: 50 });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

// MONITOR_QUEUE is exported for the worker; make sure tests and code agree on the name.
it('uses one queue name', () => {
  expect(MONITOR_QUEUE).toBe('monitor-checks');
});
