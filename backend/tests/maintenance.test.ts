import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Application } from 'express';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { DeliveryModel } from '../src/models/delivery.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { MaintenanceWindowModel } from '../src/models/maintenanceWindow.model.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { dispatchIncidentAlerts, ensureEmailChannel, sweepNotifications } from '../src/services/notification.service.js';
import { UserModel } from '../src/models/user.model.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
let app: Application;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  app = (await import('../src/app.js')).createApp({ apiKeyLimits: { perKeyPerMinute: 10_000, failedPerIp: 10_000 } });
  await connectTestDb('maintenance');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  alice = await createTestUser('alice@example.com');
  bob = await createTestUser('bob@example.com');
  executeApiTest.mockReset();
});

const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
const monitor = { name: 'Shop', method: 'GET', url: 'https://example.com/health' };

describe('the maintenance API', () => {
  it('creates, lists, changes and cancels a window', async () => {
    const made = await as(app, alice).post('/api/maintenance').send({ name: 'Database upgrade', startsAt: iso(HOUR), endsAt: iso(2 * HOUR) });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: 'Database upgrade', apiConfigIds: [], state: 'upcoming' });

    const list = await as(app, alice).get('/api/maintenance');
    expect(list.body).toHaveLength(1);

    const changed = await as(app, alice).put(`/api/maintenance/${made.body.id}`).send({ name: 'Upgrade', startsAt: iso(-MINUTE) });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ name: 'Upgrade', state: 'active' });

    const gone = await as(app, alice).delete(`/api/maintenance/${made.body.id}`);
    expect(gone.status).toBe(200);
    expect((await as(app, alice).get('/api/maintenance')).body).toEqual([]);
  });

  it('starts now when no start is given, and keeps ended windows for a month', async () => {
    const made = await as(app, alice).post('/api/maintenance').send({ name: 'Now', endsAt: iso(HOUR) });
    expect(made.status).toBe(201);
    expect(made.body.state).toBe('active');
    const stored = await MaintenanceWindowModel.findById(made.body.id);
    expect(stored!.expireAt.getTime() - stored!.endsAt.getTime()).toBe(30 * 24 * HOUR);
  });

  it('refuses bad input', async () => {
    const own = (await as(app, alice).post('/api/configs').send(monitor)).body._id as string;
    const foreign = (await as(app, bob).post('/api/configs').send(monitor)).body._id as string;
    const bad: object[] = [
      {},
      { name: 'x' },
      { name: '', endsAt: iso(HOUR) },
      { name: 'x', endsAt: 'tomorrow' },
      { name: 'x', startsAt: iso(2 * HOUR), endsAt: iso(HOUR) },
      { name: 'x', startsAt: iso(-2 * HOUR), endsAt: iso(-HOUR) },
      { name: 'x', startsAt: iso(0), endsAt: iso(8 * 24 * HOUR) },
      { name: 'x', endsAt: iso(HOUR), apiConfigIds: 'all' },
      { name: 'x', endsAt: iso(HOUR), apiConfigIds: ['nope'] },
      { name: 'x', endsAt: iso(HOUR), apiConfigIds: [foreign] },
      { name: 'x'.repeat(81), endsAt: iso(HOUR) },
    ];
    for (const body of bad) {
      const res = await as(app, alice).post('/api/maintenance').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const ok = await as(app, alice).post('/api/maintenance').send({ name: 'x', endsAt: iso(HOUR), apiConfigIds: [own] });
    expect(ok.status).toBe(201);
    expect(ok.body.apiConfigIds).toEqual([own]);
  });

  it('limits the windows that are not over', async () => {
    for (let i = 0; i < 20; i++) expect((await as(app, alice).post('/api/maintenance').send({ name: `w${i}`, endsAt: iso(HOUR) })).status).toBe(201);
    expect((await as(app, alice).post('/api/maintenance').send({ name: 'one more', endsAt: iso(HOUR) })).status).toBe(403);
    expect((await as(app, bob).post('/api/maintenance').send({ name: 'mine', endsAt: iso(HOUR) })).status).toBe(201);
  });

  it('cannot change an ended window, and validates a change as a whole', async () => {
    const ended = await MaintenanceWindowModel.create({
      userId: alice.id, name: 'Old', startsAt: new Date(Date.now() - 2 * HOUR), endsAt: new Date(Date.now() - HOUR), expireAt: new Date(Date.now() + 30 * 24 * HOUR),
    });
    expect((await as(app, alice).put(`/api/maintenance/${ended.id}`).send({ endsAt: iso(HOUR) })).status).toBe(400);

    const live = (await as(app, alice).post('/api/maintenance').send({ name: 'Live', endsAt: iso(HOUR) })).body;
    // moving the end before the start
    expect((await as(app, alice).put(`/api/maintenance/${live.id}`).send({ endsAt: iso(-HOUR) })).status).toBe(400);
  });

  it("keeps accounts apart: another account's window answers 404", async () => {
    const made = (await as(app, alice).post('/api/maintenance').send({ name: 'Mine', endsAt: iso(HOUR) })).body;
    expect((await as(app, bob).get('/api/maintenance')).body).toEqual([]);
    expect((await as(app, bob).put(`/api/maintenance/${made.id}`).send({ name: 'Hijack' })).status).toBe(404);
    expect((await as(app, bob).delete(`/api/maintenance/${made.id}`)).status).toBe(404);
    expect((await as(app, bob).delete('/api/maintenance/not-an-id')).status).toBe(404);
    expect((await MaintenanceWindowModel.findById(made.id))!.name).toBe('Mine');
  });

  it('works with API keys: a deploy script can open a window, a read key can only look', async () => {
    const write = (await as(app, alice).post('/api/keys').send({ name: 'deploy', scope: 'write' })).body.key as string;
    const read = (await as(app, alice).post('/api/keys').send({ name: 'viewer', scope: 'read' })).body.key as string;
    const made = await request(app).post('/api/maintenance').set('Authorization', `Bearer ${write}`).send({ name: 'Deploy', endsAt: iso(HOUR) });
    expect(made.status).toBe(201);
    expect((await request(app).get('/api/maintenance').set('Authorization', `Bearer ${read}`)).body).toHaveLength(1);
    expect((await request(app).post('/api/maintenance').set('Authorization', `Bearer ${read}`).send({ name: 'x', endsAt: iso(HOUR) })).status).toBe(403);
    expect((await request(app).delete(`/api/maintenance/${made.body.id}`).set('Authorization', `Bearer ${read}`)).status).toBe(403);
    expect((await request(app).delete(`/api/maintenance/${made.body.id}`).set('Authorization', `Bearer ${write}`)).status).toBe(200);
  });
});

describe('holding back the down alert', () => {
  async function setup() {
    const user = await UserModel.findById(alice.id);
    await UserModel.updateOne({ _id: user!._id }, { emailVerifiedAt: new Date() });
    await ensureEmailChannel(user!._id);
    const config = await ApiConfigModel.create({ userId: user!._id, ...monitor });
    const other = await ApiConfigModel.create({ userId: user!._id, name: 'Other', method: 'GET', url: 'https://example.com/other' });
    const open = (apiConfigId: Types.ObjectId, extra: object = {}) =>
      IncidentModel.create({ userId: user!._id, apiConfigId, status: 'open', startedAt: new Date(Date.now() - 5 * MINUTE), openedAt: new Date(Date.now() - 2 * MINUTE), cause: 'HTTP 503', ...extra });
    return { user: user!, config, other, open };
  }
  const window = (userId: string, extra: object = {}) =>
    MaintenanceWindowModel.create({
      userId, name: 'Upgrade', startsAt: new Date(Date.now() - HOUR), endsAt: new Date(Date.now() + HOUR), expireAt: new Date(Date.now() + 40 * 24 * HOUR), ...extra,
    });
  const endWindow = (id: unknown) => MaintenanceWindowModel.updateOne({ _id: id }, { endsAt: new Date(Date.now() - MINUTE) });
  const deliveries = (kind = 'incident_opened') => DeliveryModel.countDocuments({ kind });

  it('sends the alert as usual when no window applies', async () => {
    const { config, open } = await setup();
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    expect(await deliveries()).toBe(1);
  });

  it('holds the alert during a window, says so on the timeline, and does so once', async () => {
    const { config, open } = await setup();
    const w = await window(alice.id);
    const incident = await open(config._id);

    expect(await dispatchIncidentAlerts(incident._id, 'incident_opened')).toBe(0);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');

    expect(await deliveries()).toBe(0);
    const stored = await IncidentModel.findById(incident._id).lean();
    expect(stored!.openAlertsQueuedAt).toBeUndefined();
    expect(stored!.openAlertsHeldUntil!.getTime()).toBe(w.endsAt.getTime());
    expect(stored!.status).toBe('open'); // the incident itself is real and visible
    const held = stored!.events.filter((e) => e.type === 'alert_held');
    expect(held).toHaveLength(1);
    expect(held[0]!.message).toContain('Upgrade');
  });

  it('holds for a window that names the monitor or covers all, but not for another monitor or a future window', async () => {
    const { config, other, open } = await setup();
    await window(alice.id, { apiConfigIds: [other._id] });
    await MaintenanceWindowModel.create({ userId: alice.id, name: 'Later', startsAt: new Date(Date.now() + HOUR), endsAt: new Date(Date.now() + 2 * HOUR), expireAt: new Date(Date.now() + 40 * 24 * HOUR) });
    await window(bob.id); // someone else's window

    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    expect(await deliveries()).toBe(1);

    const otherIncident = await open(other._id);
    await dispatchIncidentAlerts(otherIncident._id, 'incident_opened');
    expect(await deliveries()).toBe(1);
    expect((await IncidentModel.findById(otherIncident._id))!.openAlertsHeldUntil).toBeDefined();
  });

  it('sends the held alert when the window ends and the outage goes on', async () => {
    const { config, open } = await setup();
    const w = await window(alice.id);
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');

    await sweepNotifications();
    expect(await deliveries()).toBe(0); // still inside the window

    await endWindow(w._id);
    await sweepNotifications();
    expect(await deliveries()).toBe(1);
    expect((await IncidentModel.findById(incident._id))!.openAlertsQueuedAt).toBeInstanceOf(Date);

    await sweepNotifications();
    expect(await deliveries()).toBe(1); // once
  });

  it('sends the held alert at once when the window is cancelled', async () => {
    const { config, open } = await setup();
    const w = await window(alice.id);
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');

    expect((await as(app, alice).delete(`/api/maintenance/${w.id}`)).status).toBe(200);
    await sweepNotifications();
    expect(await deliveries()).toBe(1);
  });

  it('follows a window that was extended', async () => {
    const { config, open } = await setup();
    const w = await window(alice.id);
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');

    const longer = new Date(Date.now() + 3 * HOUR);
    await MaintenanceWindowModel.updateOne({ _id: w._id }, { endsAt: longer });
    await sweepNotifications();
    const stored = await IncidentModel.findById(incident._id).lean();
    expect(stored!.openAlertsHeldUntil!.getTime()).toBe(longer.getTime());
    expect(stored!.events.filter((e) => e.type === 'alert_held')).toHaveLength(1);
    expect(await deliveries()).toBe(0);
  });

  it('never sends an alert for an outage that was over before the window ended', async () => {
    const { config, open } = await setup();
    const w = await window(alice.id);
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');

    await IncidentModel.updateOne({ _id: incident._id }, { status: 'resolved', resolvedAt: new Date() });
    await dispatchIncidentAlerts(incident._id, 'incident_resolved');
    await endWindow(w._id);
    await sweepNotifications();
    await sweepNotifications();

    expect(await deliveries('incident_opened')).toBe(0);
    expect(await deliveries('incident_resolved')).toBe(0); // "recovered" only goes to those who heard "down"
    expect((await IncidentModel.findById(incident._id))!.openAlertsQueuedAt).toBeInstanceOf(Date);
  });

  it('still sends "recovered" when the down alert went out before the window began', async () => {
    const { config, open } = await setup();
    const incident = await open(config._id);
    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    expect(await deliveries()).toBe(1);

    await window(alice.id);
    await IncidentModel.updateOne({ _id: incident._id }, { status: 'resolved', resolvedAt: new Date() });
    await dispatchIncidentAlerts(incident._id, 'incident_resolved');
    expect(await deliveries('incident_resolved')).toBe(1);
  });

  it('works through real checks: the monitor keeps being checked and the incident opens, only the alert waits', async () => {
    const { config } = await setup();
    await window(alice.id);
    executeApiTest.mockResolvedValue({ success: true, statusCode: 503, responseTime: 20, data: null, rawBody: '', bodyTruncated: false, headers: {}, error: null });

    for (let i = 0; i < 3; i++) await checkMonitor(String(config._id), new Date(Date.now() + i * MINUTE));

    const incident = await IncidentModel.findOne({ apiConfigId: config._id }).lean();
    expect(incident!.status).toBe('open');
    expect(incident!.events.map((e) => e.type)).toEqual(expect.arrayContaining(['opened', 'alert_held']));
    expect(await DeliveryModel.countDocuments()).toBe(0);
  });
});
