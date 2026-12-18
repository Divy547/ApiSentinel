import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { IncidentModel, MAX_INCIDENT_EVENTS } from '../src/models/incident.model.js';
import { checkMonitor } from '../src/services/apiMonitor.service.js';
import { addIncidentEvent, describeFailure, evaluateIncident } from '../src/services/incident.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const MINUTE = 60_000;
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

const answer = (statusCode: number | null, error: string | null = null) => ({
  success: statusCode !== null,
  statusCode,
  responseTime: 20,
  data: null,
  headers: null,
  error: error ? { message: error } : null,
  rawBody: '',
  bodyTruncated: false,
});
const UP = 200;
const DOWN = 503;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await connectTestDb('incidents');
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  executeApiTest.mockReset();
  vi.useRealTimers();
});

const makeConfig = (extra: object = {}) =>
  ApiConfigModel.create({ userId: new Types.ObjectId(), name: 'api', method: 'GET', url: 'https://example.com', ...extra });

/** Runs one scheduled check per code, one minute apart, as the worker would. */
async function runChecks(configId: string, codes: (number | null)[], startAt = 0) {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    for (const [i, code] of codes.entries()) {
      const at = T0 + (startAt + i) * MINUTE;
      vi.setSystemTime(at);
      executeApiTest.mockResolvedValueOnce(answer(code, code === null ? 'connect ECONNREFUSED' : null));
      await checkMonitor(configId, new Date(at));
    }
  } finally {
    vi.useRealTimers();
  }
}

const incidents = (configId: Types.ObjectId) => IncidentModel.find({ apiConfigId: configId }).sort({ startedAt: 1 }).lean();

describe('opening an incident', () => {
  it('opens nothing for a short blip', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [UP, DOWN, UP, DOWN, DOWN, UP]);
    expect(await incidents(config._id)).toHaveLength(0);
  });

  it('opens nothing after two failures in a row with the default of three', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [UP, DOWN, DOWN]);
    expect(await incidents(config._id)).toHaveLength(0);
  });

  it('opens exactly one incident on the third failure in a row, however long the outage lasts', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [UP, DOWN, DOWN, DOWN, DOWN, DOWN, DOWN]);

    const found = await incidents(config._id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ status: 'open', userId: config.userId });
    // It starts at the first failed check, not at the check that confirmed it
    expect(found[0]!.startedAt.getTime()).toBe(T0 + 1 * MINUTE);
    expect(found[0]!.cause).toBe('Status 503 counts as down');
    expect(found[0]!.events.map((e) => e.type)).toEqual(['first_failure', 'opened']);
    expect(found[0]!.events[0]!.at.getTime()).toBe(T0 + 1 * MINUTE);
  });

  it('records a network error as the cause', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [null, null, null]);
    expect((await incidents(config._id))[0]!.cause).toBe('connect ECONNREFUSED');
  });

  it('does not count a check that failed a response rule differently from any other failure', async () => {
    const config = await makeConfig({ rules: { bodyContains: 'ok' } });
    executeApiTest.mockResolvedValue({ ...answer(200), rawBody: 'nope' });
    for (let i = 0; i < 3; i++) await checkMonitor(String(config._id), new Date(T0 + i * MINUTE));
    const found = await incidents(config._id);
    expect(found).toHaveLength(1);
    expect(found[0]!.cause).toContain('ok');
  });

  it('honours per-monitor thresholds', async () => {
    const config = await makeConfig({ failuresToOpen: 1 });
    await runChecks(String(config._id), [DOWN]);
    expect(await incidents(config._id)).toHaveLength(1);

    const slow = await makeConfig({ failuresToOpen: 5 });
    await runChecks(String(slow._id), [DOWN, DOWN, DOWN, DOWN]);
    expect(await incidents(slow._id)).toHaveLength(0);
    await runChecks(String(slow._id), [DOWN], 4);
    expect(await incidents(slow._id)).toHaveLength(1);
  });

  it('keeps incidents of different monitors apart', async () => {
    const a = await makeConfig();
    const b = await makeConfig();
    await runChecks(String(a._id), [DOWN, DOWN, DOWN]);
    await runChecks(String(b._id), [UP, UP, UP]);
    expect(await incidents(a._id)).toHaveLength(1);
    expect(await incidents(b._id)).toHaveLength(0);
  });
});

describe('closing an incident', () => {
  it('stays open after a single good check, and flapping does not close or reopen it', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, UP, DOWN, UP, DOWN, DOWN]);
    const found = await incidents(config._id);
    expect(found).toHaveLength(1);
    expect(found[0]!.status).toBe('open');
    expect(found[0]!.resolvedAt).toBeUndefined();
  });

  it('closes itself after two good checks in a row, dated at the first good one', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, DOWN, UP, UP]);

    const found = await incidents(config._id);
    expect(found).toHaveLength(1);
    expect(found[0]!.status).toBe('resolved');
    expect(found[0]!.resolvedAt!.getTime()).toBe(T0 + 4 * MINUTE);
    expect(found[0]!.events.map((e) => e.type)).toEqual(['first_failure', 'opened', 'recovered']);
    expect(found[0]!.events[2]!.at.getTime()).toBe(T0 + 4 * MINUTE);
  });

  it('opens a new incident for a later outage, never more than one open at a time', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, UP, UP, UP, DOWN, DOWN, DOWN, DOWN]);

    const found = await incidents(config._id);
    expect(found.map((i) => i.status)).toEqual(['resolved', 'open']);
    // The second outage starts at its own first failure, not at the first outage's
    expect(found[1]!.startedAt.getTime()).toBe(T0 + 6 * MINUTE);
    expect(await IncidentModel.countDocuments({ apiConfigId: config._id, status: 'open' })).toBe(1);
  });

  it('honours a per-monitor recovery threshold', async () => {
    const config = await makeConfig({ successesToClose: 3 });
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, UP, UP]);
    expect((await incidents(config._id))[0]!.status).toBe('open');
    await runChecks(String(config._id), [UP], 5);
    expect((await incidents(config._id))[0]!.status).toBe('resolved');
  });
});

describe('guarantees from the database', () => {
  const incidentFor = (config: { _id: Types.ObjectId; userId: Types.ObjectId }) => ({
    userId: config.userId,
    apiConfigId: config._id,
    status: 'open' as 'open' | 'resolved',
    startedAt: new Date(T0),
    openedAt: new Date(T0),
    cause: 'x',
  });

  it('refuses a second open incident for the same monitor, but allows resolved ones', async () => {
    await IncidentModel.init();
    const config = await makeConfig();
    await IncidentModel.create(incidentFor(config));
    await expect(IncidentModel.create(incidentFor(config))).rejects.toMatchObject({ code: 11000 });

    await IncidentModel.create({ ...incidentFor(config), status: 'resolved', resolvedAt: new Date(T0) });
    await IncidentModel.create({ ...incidentFor(config), status: 'resolved', resolvedAt: new Date(T0) });
    expect(await IncidentModel.countDocuments({ apiConfigId: config._id })).toBe(3);
  });

  it('ends up with one incident when many workers evaluate at the same moment', async () => {
    await IncidentModel.init();
    const config = await makeConfig();
    await ApiMonitorLogModel.insertMany(
      [0, 1, 2].map((i) => ({
        apiConfigId: config._id,
        isUp: false,
        statusCode: 503,
        responseTime: 5,
        checkedAt: new Date(T0 + i * MINUTE),
      }))
    );

    const results = await Promise.all(Array.from({ length: 8 }, () => evaluateIncident(config)));

    expect(await IncidentModel.countDocuments({ apiConfigId: config._id })).toBe(1);
    expect(results.filter((r) => r.action === 'opened')).toHaveLength(1);
  });

  it('resolves only once when many workers evaluate a recovery at the same moment', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    await ApiMonitorLogModel.insertMany(
      [3, 4].map((i) => ({
        apiConfigId: config._id,
        isUp: true,
        statusCode: 200,
        responseTime: 5,
        checkedAt: new Date(T0 + i * MINUTE),
      }))
    );

    const results = await Promise.all(Array.from({ length: 8 }, () => evaluateIncident(config)));

    expect(results.filter((r) => r.action === 'resolved')).toHaveLength(1);
    const [incident] = await incidents(config._id);
    expect(incident!.events.filter((e) => e.type === 'recovered')).toHaveLength(1);
  });
});

describe('restarts and retries', () => {
  const insertLogs = (configId: Types.ObjectId, codes: boolean[]) =>
    ApiMonitorLogModel.insertMany(
      codes.map((isUp, i) => ({
        apiConfigId: configId,
        isUp,
        statusCode: isUp ? 200 : 503,
        responseTime: 5,
        checkedAt: new Date(T0 + i * MINUTE),
        slot: new Date(T0 + i * MINUTE),
      }))
    );

  it('catches up when a worker died after saving a check but before looking at incidents', async () => {
    await ApiMonitorLogModel.init();
    const config = await makeConfig();
    // Three failed checks are stored, but the worker died before evaluating the last one
    await insertLogs(config._id, [false, false, false]);
    expect(await incidents(config._id)).toHaveLength(0);

    // BullMQ retries that job: its slot is already stored, so it is a duplicate
    executeApiTest.mockResolvedValue(answer(DOWN));
    const outcome = await checkMonitor(String(config._id), new Date(T0 + 2 * MINUTE));

    expect(outcome.status).toBe('duplicate');
    expect(await incidents(config._id)).toHaveLength(1);
  });

  it('catches up when the recovery was saved but never evaluated', async () => {
    await ApiMonitorLogModel.init();
    const config = await makeConfig();
    await insertLogs(config._id, [false, false, false]);
    await evaluateIncident(config);
    await ApiMonitorLogModel.insertMany(
      [3, 4].map((i) => ({
        apiConfigId: config._id,
        isUp: true,
        statusCode: 200,
        responseTime: 5,
        checkedAt: new Date(T0 + i * MINUTE),
        slot: new Date(T0 + i * MINUTE),
      }))
    );
    expect((await incidents(config._id))[0]!.status).toBe('open');

    executeApiTest.mockResolvedValue(answer(UP));
    await checkMonitor(String(config._id), new Date(T0 + 4 * MINUTE));

    expect((await incidents(config._id))[0]!.status).toBe('resolved');
  });

  it('carries an open incident across a restart with no memory of it', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN, DOWN]);
    const before = await incidents(config._id);

    // A "restart" is just a later call: nothing is kept in memory between checks, so a new
    // process reads the same logs and the same incident and changes nothing.
    expect(await evaluateIncident(config)).toEqual({ action: 'none' });
    expect(await incidents(config._id)).toEqual(before);

    await runChecks(String(config._id), [UP, UP], 4);
    expect((await incidents(config._id))[0]!.status).toBe('resolved');
  });

  it('is safe to run again and again', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    for (let i = 0; i < 3; i++) expect(await evaluateIncident(config)).toEqual({ action: 'none' });
    expect(await incidents(config._id)).toHaveLength(1);
  });

  it('does not look at incidents for a paused or missing monitor', async () => {
    const config = await makeConfig({ paused: true });
    expect(await checkMonitor(String(config._id))).toEqual({ status: 'skipped', reason: 'paused' });
    expect(await checkMonitor(String(new Types.ObjectId()))).toEqual({ status: 'skipped', reason: 'missing' });
    expect(executeApiTest).not.toHaveBeenCalled();
  });
});

describe('timeline events', () => {
  it('adds alert events, up to a limit', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const [incident] = await incidents(config._id);

    expect(await addIncidentEvent(incident!._id, 'alert_sent', 'Email sent to a@example.com')).toBe(true);
    for (let i = 0; i < MAX_INCIDENT_EVENTS * 2; i++) await addIncidentEvent(incident!._id, 'alert_sent', `n${i}`);

    const stored = await IncidentModel.findById(incident!._id).lean();
    expect(stored!.events).toHaveLength(MAX_INCIDENT_EVENTS);
    expect(stored!.events[2]).toMatchObject({ type: 'alert_sent', message: 'Email sent to a@example.com' });
  });

  it('still records the recovery when the timeline is full', async () => {
    const config = await makeConfig();
    await runChecks(String(config._id), [DOWN, DOWN, DOWN]);
    const [incident] = await incidents(config._id);
    for (let i = 0; i < MAX_INCIDENT_EVENTS; i++) await addIncidentEvent(incident!._id, 'alert_sent', `n${i}`);

    await runChecks(String(config._id), [UP, UP], 3);

    const stored = await IncidentModel.findById(incident!._id).lean();
    expect(stored!.status).toBe('resolved');
    expect(stored!.events.at(-1)).toMatchObject({ type: 'recovered' });
  });
});

describe('describeFailure', () => {
  const log = (extra: object) => ({ isUp: false, checkedAt: new Date(), ...extra });
  it('prefers the error text, then the status code, then a generic line', () => {
    expect(describeFailure(log({ error: 'boom', statusCode: 500 }))).toBe('boom');
    expect(describeFailure(log({ statusCode: 502 }))).toBe('HTTP 502');
    expect(describeFailure(log({}))).toBe('Check failed');
  });
  it('shortens very long errors', () => {
    expect(describeFailure(log({ error: 'x'.repeat(500) })).length).toBe(200);
  });
});
