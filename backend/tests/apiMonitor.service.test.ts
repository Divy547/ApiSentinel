import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const executeApiTest = vi.hoisted(() => vi.fn());
vi.mock('../src/services/apiExecuter.js', () => ({ executeApiTest }));

import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { isUpStatus, runMonitoringCycle } from '../src/services/apiMonitor.service.js';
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

describe('runMonitoringCycle', () => {
  const makeConfig = (name: string) =>
    ApiConfigModel.create({ userId: new Types.ObjectId(), name, method: 'GET', url: 'https://example.com', headers: { A: 'b' }, queryParams: { q: '1' } });

  it('stores one log per config, with the executor timing and the rule 200-499 = up', async () => {
    const configs = [await makeConfig('ok'), await makeConfig('notFound'), await makeConfig('broken')];
    executeApiTest
      .mockResolvedValueOnce(response(200))
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(response(503));

    await runMonitoringCycle();

    const logs = await ApiMonitorLogModel.find().sort({ statusCode: 1 });
    expect(logs).toHaveLength(3);
    const byStatus = Object.fromEntries(logs.map((l) => [l.statusCode, l]));
    expect(byStatus[200]).toMatchObject({ isUp: true, responseTime: 42 });
    expect(byStatus[404]).toMatchObject({ isUp: true });
    expect(byStatus[503]).toMatchObject({ isUp: false });
    expect(new Set(logs.map((l) => String(l.apiConfigId)))).toEqual(
      new Set(configs.map((c) => String(c._id)))
    );
    expect(logs.every((l) => l.checkedAt instanceof Date)).toBe(true);
  });

  it('passes headers, query params and timeout from the config to the executor', async () => {
    await makeConfig('x');
    executeApiTest.mockResolvedValue(response(200));
    await runMonitoringCycle();
    expect(executeApiTest).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', url: 'https://example.com', headers: { A: 'b' }, queryParams: { q: '1' }, timeOutMs: 10000 })
    );
  });

  it('logs a failed request as down with the error message and no status code', async () => {
    const config = await makeConfig('down');
    executeApiTest.mockResolvedValue(
      response(null, { responseTime: 10_000, error: { type: 'TIMEOUT', message: 'Request timed out' } })
    );

    await runMonitoringCycle();

    const log = await ApiMonitorLogModel.findOne({ apiConfigId: config._id });
    expect(log).toMatchObject({ isUp: false, responseTime: 10_000, error: 'Request timed out' });
    expect(log!.statusCode).toBeFalsy();
  });

  it('records a down log when the executor itself throws, and still checks the other configs', async () => {
    await makeConfig('bad');
    await makeConfig('good');
    executeApiTest.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(response(200));

    await runMonitoringCycle();

    const logs = await ApiMonitorLogModel.find();
    expect(logs).toHaveLength(2);
    expect(logs.find((l) => !l.isUp)).toMatchObject({ error: 'boom' });
    expect(logs.find((l) => l.isUp)).toBeTruthy();
  });

  it('does nothing when there are no configs', async () => {
    await runMonitoringCycle();
    expect(executeApiTest).not.toHaveBeenCalled();
    expect(await ApiMonitorLogModel.countDocuments()).toBe(0);
  });

  it('skips a cycle that starts while the previous one is still running', async () => {
    await makeConfig('slow');
    let release!: () => void;
    executeApiTest.mockImplementation(() => new Promise((r) => (release = () => r(response(200)))));

    const first = runMonitoringCycle();
    await vi.waitFor(() => expect(executeApiTest).toHaveBeenCalledTimes(1));
    await runMonitoringCycle(); // returns at once
    expect(executeApiTest).toHaveBeenCalledTimes(1);

    release();
    await first;
    expect(await ApiMonitorLogModel.countDocuments()).toBe(1);

    // and the lock is released afterwards
    executeApiTest.mockResolvedValue(response(200));
    await runMonitoringCycle();
    expect(await ApiMonitorLogModel.countDocuments()).toBe(2);
  });
});
