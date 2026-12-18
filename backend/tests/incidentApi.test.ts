import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { IncidentModel } from '../src/models/incident.model.js';
import { as, clearAuthCollections, createTestUser } from './helpers/auth.js';
import type { TestUser } from './helpers/auth.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

let app: import('express').Application;
let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let aliceUser: TestUser;

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  app = (await import('../src/app.js')).default;
  await connectTestDb('incidentApi');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  await clearAuthCollections();
  aliceUser = await createTestUser('alice@example.com');
  alice = as(app, aliceUser);
  bob = as(app, await createTestUser('bob@example.com'));
});

const monitorFor = (user: TestUser, name = 'API') =>
  ApiConfigModel.create({ userId: user.id, name, method: 'GET', url: 'https://example.com/health' });

/** An incident with its checks: three failures, then `good` good checks if it is resolved. */
async function makeIncident(user: TestUser, name = 'API', resolved = false, offsetMin = 0) {
  const monitor = await monitorFor(user, name);
  const codes = resolved ? [false, false, false, true, true] : [false, false, false];
  await ApiMonitorLogModel.insertMany(
    codes.map((isUp, i) => ({
      apiConfigId: monitor._id,
      isUp,
      statusCode: isUp ? 200 : 503,
      responseTime: 10 + i,
      error: isUp ? null : 'Status 503 counts as down',
      checkedAt: new Date(T0 + (offsetMin + i) * MINUTE),
    }))
  );
  const incident = await IncidentModel.create({
    userId: user.id,
    apiConfigId: monitor._id,
    status: resolved ? 'resolved' : 'open',
    startedAt: new Date(T0 + offsetMin * MINUTE),
    openedAt: new Date(T0 + (offsetMin + 2) * MINUTE),
    ...(resolved ? { resolvedAt: new Date(T0 + (offsetMin + 3) * MINUTE) } : {}),
    cause: 'Status 503 counts as down',
    events: [
      { type: 'opened', at: new Date(T0 + (offsetMin + 2) * MINUTE), message: '3 checks in a row failed' },
      { type: 'first_failure', at: new Date(T0 + offsetMin * MINUTE), message: 'Status 503 counts as down' },
      ...(resolved
        ? [{ type: 'recovered', at: new Date(T0 + (offsetMin + 3) * MINUTE), message: 'The monitor answered correctly again' }]
        : []),
    ],
  });
  return { monitor, incident };
}

describe('GET /api/incidents', () => {
  it('lists the account\'s incidents newest first, with the monitor name and no timeline', async () => {
    await makeIncident(aliceUser, 'Older', true, 0);
    await makeIncident(aliceUser, 'Newer', false, 60);

    const res = await alice.get('/api/incidents');

    expect(res.status).toBe(200);
    expect(res.body.map((i: any) => i.monitorName)).toEqual(['Newer', 'Older']);
    expect(res.body[0]).toMatchObject({ status: 'open', cause: 'Status 503 counts as down', resolvedAt: null });
    expect(res.body[1]).toMatchObject({ status: 'resolved', durationMs: 3 * MINUTE });
    expect(res.body[0]).not.toHaveProperty('events');
  });

  it('measures an open incident up to now', async () => {
    await makeIncident(aliceUser);
    const [incident] = (await alice.get('/api/incidents')).body;
    expect(incident.durationMs).toBeGreaterThan(MINUTE);
  });

  it('filters by status and by monitor', async () => {
    const open = await makeIncident(aliceUser, 'Open one');
    await makeIncident(aliceUser, 'Done', true, 60);

    expect((await alice.get('/api/incidents?status=open')).body.map((i: any) => i.monitorName)).toEqual(['Open one']);
    expect((await alice.get('/api/incidents?status=resolved')).body.map((i: any) => i.monitorName)).toEqual(['Done']);
    expect((await alice.get(`/api/incidents?apiConfigId=${open.monitor._id}`)).body).toHaveLength(1);
  });

  it('rejects bad filters', async () => {
    expect((await alice.get('/api/incidents?status=sleeping')).status).toBe(400);
    expect((await alice.get('/api/incidents?apiConfigId=nope')).status).toBe(400);
  });

  it('caps the number returned', async () => {
    await makeIncident(aliceUser, 'a', true, 0);
    await makeIncident(aliceUser, 'b', true, 60);
    await makeIncident(aliceUser, 'c', true, 120);
    expect((await alice.get('/api/incidents?limit=2')).body).toHaveLength(2);
  });

  it('never shows another account\'s incidents', async () => {
    const mine = await makeIncident(aliceUser, 'Mine');
    await makeIncident(
      { id: String(new Types.ObjectId()) } as TestUser,
      'Theirs'
    );
    expect((await alice.get('/api/incidents')).body.map((i: any) => i.monitorName)).toEqual(['Mine']);
    expect((await bob.get('/api/incidents')).body).toEqual([]);
    // Filtering by someone else's monitor id leaks nothing either
    expect((await bob.get(`/api/incidents?apiConfigId=${mine.monitor._id}`)).body).toEqual([]);
  });
});

describe('GET /api/incidents/:id', () => {
  it('returns the timeline in order, with the checks made during the outage', async () => {
    const { incident, monitor } = await makeIncident(aliceUser, 'Checkout', true);
    // A check from before the incident must not appear
    await ApiMonitorLogModel.create({
      apiConfigId: monitor._id, isUp: true, statusCode: 200, responseTime: 5, checkedAt: new Date(T0 - 10 * MINUTE),
    });

    const res = await alice.get(`/api/incidents/${incident._id}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: String(incident._id), monitorName: 'Checkout', status: 'resolved' });
    expect(res.body.events.map((e: any) => e.type)).toEqual(['first_failure', 'opened', 'recovered']);
    // Down, down, down, then the first good check that ended it
    expect(res.body.checks.map((c: any) => c.isUp)).toEqual([true, false, false, false]);
    expect(res.body).toMatchObject({ failedChecks: 3, totalChecks: 4 });
    expect(res.body.checks[0]).not.toHaveProperty('slot');
  });

  it('keeps counting an open incident\'s checks as they arrive', async () => {
    const { incident, monitor } = await makeIncident(aliceUser);
    await ApiMonitorLogModel.create({
      apiConfigId: monitor._id, isUp: false, statusCode: 503, responseTime: 9, checkedAt: new Date(T0 + 10 * MINUTE),
    });
    const res = await alice.get(`/api/incidents/${incident._id}`);
    expect(res.body).toMatchObject({ status: 'open', failedChecks: 4, totalChecks: 4 });
  });

  it('answers 404 for another account\'s incident, a missing one and a malformed id', async () => {
    const { incident } = await makeIncident(aliceUser);
    expect((await bob.get(`/api/incidents/${incident._id}`)).status).toBe(404);
    expect((await alice.get(`/api/incidents/${new Types.ObjectId()}`)).status).toBe(404);
    expect((await alice.get('/api/incidents/not-an-id')).status).toBe(404);
  });
});

describe('monitors and incidents', () => {
  it('deletes a monitor\'s incidents together with the monitor', async () => {
    const { monitor, incident } = await makeIncident(aliceUser);
    expect((await bob.delete(`/api/configs/${monitor._id}`)).status).toBe(404);
    expect(await IncidentModel.exists({ _id: incident._id })).toBeTruthy();

    expect((await alice.delete(`/api/configs/${monitor._id}`)).status).toBe(200);
    expect(await IncidentModel.countDocuments({})).toBe(0);
    expect((await alice.get(`/api/incidents/${incident._id}`)).status).toBe(404);
  });

  it('has default thresholds of 3 and 2, which a monitor can change within 1 to 10', async () => {
    const created = await alice.post('/api/configs').send({ name: 'a', method: 'GET', url: 'https://example.com' });
    expect(created.body).toMatchObject({ failuresToOpen: 3, successesToClose: 2 });

    const updated = await alice.put(`/api/configs/${created.body._id}`).send({ failuresToOpen: 5, successesToClose: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ failuresToOpen: 5, successesToClose: 1 });
  });

  it.each([
    [{ failuresToOpen: 0 }],
    [{ failuresToOpen: 11 }],
    [{ successesToClose: 2.5 }],
    [{ successesToClose: 'many' }],
  ])('rejects the threshold %j', async (bad) => {
    const created = await alice.post('/api/configs').send({ name: 'a', method: 'GET', url: 'https://example.com' });
    expect((await alice.put(`/api/configs/${created.body._id}`).send(bad)).status).toBe(400);
    expect((await alice.post('/api/configs').send({ name: 'b', method: 'GET', url: 'https://example.com', ...bad })).status).toBe(400);
  });
});
