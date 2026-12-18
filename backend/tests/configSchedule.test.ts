import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';
import { createTestQueue } from './helpers/redis.js';
import { MonitorScheduler, schedulerId, setActiveScheduler } from '../src/services/scheduler.service.js';

let app: import('express').Application;
let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let q: ReturnType<typeof createTestQueue>;

beforeAll(async () => {
  app = (await import('../src/app.js')).default;
  await connectTestDb('configSchedule');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  q = createTestQueue('configSchedule');
  setActiveScheduler(new MonitorScheduler(q.queue));
  alice = as(app, await createTestUser('alice@example.com'));
  bob = as(app, await createTestUser('bob@example.com'));
});
afterEach(async () => {
  setActiveScheduler(null);
  await q.cleanup();
});

const config = { name: 'Api', method: 'GET', url: 'https://example.com/health' };
const schedules = async () =>
  Object.fromEntries((await q.queue.getJobSchedulers(0, -1)).map((s) => [s.key, s.every]));

describe('monitor schedule follows the monitor', () => {
  it('schedules a new monitor every 5 minutes by default', async () => {
    const res = await alice.post('/api/configs').send(config);
    expect(res.body).toMatchObject({ intervalMin: 5, paused: false });
    expect(await schedules()).toEqual({ [schedulerId(res.body._id)]: 5 * 60_000 });
  });

  it('uses the interval from the request', async () => {
    const res = await alice.post('/api/configs').send({ ...config, intervalMin: 15 });
    expect(await schedules()).toEqual({ [schedulerId(res.body._id)]: 15 * 60_000 });
  });

  it.each([0, 2, 60, 'x'])('rejects interval %s with 400 and schedules nothing', async (intervalMin) => {
    const res = await alice.post('/api/configs').send({ ...config, intervalMin });
    expect(res.status).toBe(400);
    expect(await schedules()).toEqual({});
  });

  it('reschedules when the interval is edited, and rejects a bad edit', async () => {
    const { body } = await alice.post('/api/configs').send(config);
    expect((await alice.put(`/api/configs/${body._id}`).send({ intervalMin: 1 })).status).toBe(200);
    expect(await schedules()).toEqual({ [schedulerId(body._id)]: 60_000 });
    expect((await alice.put(`/api/configs/${body._id}`).send({ intervalMin: 3 })).status).toBe(400);
    expect(await schedules()).toEqual({ [schedulerId(body._id)]: 60_000 });
  });

  it('does not let an edit pause or resume a monitor', async () => {
    const { body } = await alice.post('/api/configs').send(config);
    await alice.post(`/api/configs/${body._id}/pause`);
    const res = await alice.put(`/api/configs/${body._id}`).send({ name: 'Renamed', paused: false });
    expect(res.body.paused).toBe(true);
    expect(await schedules()).toEqual({});
  });

  it('pauses and resumes', async () => {
    const { body } = await alice.post('/api/configs').send({ ...config, intervalMin: 30 });

    const paused = await alice.post(`/api/configs/${body._id}/pause`);
    expect(paused.status).toBe(200);
    expect(paused.body.paused).toBe(true);
    expect(await schedules()).toEqual({});

    const resumed = await alice.post(`/api/configs/${body._id}/resume`);
    expect(resumed.body.paused).toBe(false);
    expect(await schedules()).toEqual({ [schedulerId(body._id)]: 30 * 60_000 });
  });

  it('keeps a paused monitor paused when it is edited', async () => {
    const { body } = await alice.post('/api/configs').send(config);
    await alice.post(`/api/configs/${body._id}/pause`);
    await alice.put(`/api/configs/${body._id}`).send({ intervalMin: 1 });
    expect(await schedules()).toEqual({});
  });

  it('removes the schedule when the monitor is deleted', async () => {
    const { body } = await alice.post('/api/configs').send(config);
    await alice.delete(`/api/configs/${body._id}`);
    expect(await schedules()).toEqual({});
  });

  it('another user cannot pause, resume or reschedule it', async () => {
    const { body } = await alice.post('/api/configs').send(config);
    expect((await bob.post(`/api/configs/${body._id}/pause`)).status).toBe(404);
    expect((await bob.put(`/api/configs/${body._id}`).send({ intervalMin: 1 })).status).toBe(404);
    expect(await schedules()).toEqual({ [schedulerId(body._id)]: 5 * 60_000 });
  });

  it('still saves the monitor when Redis is unavailable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setActiveScheduler({
      upsert: () => Promise.reject(new Error('redis down')),
      remove: () => Promise.reject(new Error('redis down')),
    } as unknown as MonitorScheduler);

    const res = await alice.post('/api/configs').send(config);
    expect(res.status).toBe(201);
    expect((await alice.get('/api/configs')).body).toHaveLength(1);
    expect((await alice.delete(`/api/configs/${res.body._id}`)).status).toBe(200);
  });
});
