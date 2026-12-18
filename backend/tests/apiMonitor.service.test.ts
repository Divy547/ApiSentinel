import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { checkMonitor, isUpStatus } from '../src/services/apiMonitor.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

const response = (statusCode: number | null, extra: object = {}) => ({
  success: statusCode !== null,
  statusCode,
  responseTime: 42,
  data: null,
  headers: null,
  error: null,
  ...extra,
});

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await connectTestDb('monitor');
  await ApiMonitorLogModel.init(); // the unique slot index must exist before the tests rely on it
});
afterAll(disconnectTestDb);
beforeEach(async () => {
  await clearTestDb();
  executeApiTest.mockReset();
});

describe('isUpStatus', () => {
  it.each([200, 201, 204, 301, 399, 401, 403, 404, 429, 499])('treats %i as up', (code) => {
    expect(isUpStatus(code)).toBe(true);
  });
  it.each([500, 502, 503, 599, 199, 100])('treats %i as down', (code) => {
    expect(isUpStatus(code)).toBe(false);
  });
  it.each([null, undefined])('treats %s (no response) as down', (code) => {
    expect(isUpStatus(code)).toBe(false);
  });
});

describe('checkMonitor', () => {
  const makeConfig = (name = 'x', extra: object = {}) =>
    ApiConfigModel.create({ userId: new Types.ObjectId(), name, method: 'GET', url: 'https://example.com', headers: { A: 'b' }, queryParams: { q: '1' }, ...extra });

  it.each([
    [200, true],
    [404, true],
    [503, false],
  ])('stores a log for a %i answer with isUp=%s and the executor timing', async (code, isUp) => {
    const config = await makeConfig();
    executeApiTest.mockResolvedValue(response(code));

    const outcome = await checkMonitor(String(config._id));

    expect(outcome).toMatchObject({ status: 'recorded', isUp, statusCode: code });
    const log = await ApiMonitorLogModel.findOne({ apiConfigId: config._id });
    expect(log).toMatchObject({ isUp, statusCode: code, responseTime: 42 });
    expect(log!.checkedAt).toBeInstanceOf(Date);
  });

  it('passes headers, query params and timeout from the config to the executor', async () => {
    const config = await makeConfig();
    executeApiTest.mockResolvedValue(response(200));
    await checkMonitor(String(config._id));
    expect(executeApiTest).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', url: 'https://example.com', headers: { A: 'b' }, queryParams: { q: '1' }, timeOutMs: 10000 })
    );
  });

  it('logs a failed request as down with the error message and no status code', async () => {
    const config = await makeConfig();
    executeApiTest.mockResolvedValue(
      response(null, { responseTime: 10_000, error: { type: 'TIMEOUT', message: 'Request timed out' } })
    );

    await checkMonitor(String(config._id));

    const log = await ApiMonitorLogModel.findOne({ apiConfigId: config._id });
    expect(log).toMatchObject({ isUp: false, responseTime: 10_000, error: 'Request timed out' });
    expect(log!.statusCode).toBeFalsy();
  });

  it('records a down log when the executor itself throws', async () => {
    const config = await makeConfig();
    executeApiTest.mockRejectedValue(new Error('boom'));
    expect(await checkMonitor(String(config._id))).toMatchObject({ status: 'recorded', isUp: false });
    expect(await ApiMonitorLogModel.findOne()).toMatchObject({ isUp: false, error: 'boom' });
  });

  it('skips a monitor that was deleted or is paused, without making a request', async () => {
    const paused = await makeConfig('p', { paused: true });
    expect(await checkMonitor(String(paused._id))).toEqual({ status: 'skipped', reason: 'paused' });
    expect(await checkMonitor(String(new Types.ObjectId()))).toEqual({ status: 'skipped', reason: 'missing' });
    expect(executeApiTest).not.toHaveBeenCalled();
    expect(await ApiMonitorLogModel.countDocuments()).toBe(0);
  });

  it('records a time slot only once, however many times it runs', async () => {
    const config = await makeConfig();
    executeApiTest.mockResolvedValue(response(200));
    const slot = new Date('2026-01-01T00:05:00Z');

    const outcomes = await Promise.all([checkMonitor(String(config._id), slot), checkMonitor(String(config._id), slot)]);
    expect(outcomes.map((o) => o.status).sort()).toEqual(['duplicate', 'recorded']);
    expect(await ApiMonitorLogModel.countDocuments()).toBe(1);

    // another slot, or the same slot of another monitor, is a different check
    await checkMonitor(String(config._id), new Date('2026-01-01T00:10:00Z'));
    const other = await makeConfig('other');
    await checkMonitor(String(other._id), slot);
    expect(await ApiMonitorLogModel.countDocuments()).toBe(3);
  });

  it('keeps checks without a slot independent of each other', async () => {
    const config = await makeConfig();
    executeApiTest.mockResolvedValue(response(200));
    await checkMonitor(String(config._id));
    await checkMonitor(String(config._id));
    expect(await ApiMonitorLogModel.countDocuments()).toBe(2);
  });
});
