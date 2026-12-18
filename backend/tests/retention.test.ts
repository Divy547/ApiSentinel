import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { HourlySummaryModel } from '../src/models/hourlySummary.model.js';
import { RollupStateModel } from '../src/models/rollupState.model.js';
import {
  checkRetention,
  enableLogRetention,
  ensureLogRetention,
  RAW_LOG_TTL_INDEX,
  RetentionError,
} from '../src/services/retention.service.js';
import { floorHour, HOUR_MS, runRollup } from '../src/services/rollup.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

let dir: string;
const DAY = 24 * HOUR_MS;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'retention-'));
  await connectTestDb('retention');
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await disconnectTestDb();
});
beforeEach(async () => {
  await clearTestDb();
  // clearTestDb only empties collections; the expiry index belongs to the test, not to the data.
  await ApiMonitorLogModel.collection.dropIndex(RAW_LOG_TTL_INDEX).catch(() => {});
});

const makeConfig = () => ApiConfigModel.create({ userId: new Types.ObjectId(), name: 'api', method: 'GET', url: 'https://example.com' });
const daysAgo = (d: number) => new Date(Date.now() - d * DAY);
const logs = (configId: Types.ObjectId, ages: number[]) =>
  ApiMonitorLogModel.insertMany(ages.map((d, i) => ({ apiConfigId: configId, isUp: true, statusCode: 200, responseTime: 50, checkedAt: new Date(daysAgo(d).getTime() + i) })));
const ttlIndex = async () => (await ApiMonitorLogModel.collection.indexes()).find((i) => i.name === RAW_LOG_TTL_INDEX);

describe('checking whether expiry is safe', () => {
  it('refuses until the summaries have been built', async () => {
    await expect(checkRetention()).rejects.toBeInstanceOf(RetentionError);
    await expect(enableLogRetention({ backupFile: join(dir, 'x.ndjson') })).rejects.toThrow(/not been built/);
    expect(await ttlIndex()).toBeUndefined();
  });

  it('counts the logs that would go, and finds every one in the summaries after a rollup', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 15, 10, 8, 3, 1]);
    await runRollup();

    const report = await checkRetention(7);
    expect(report.expiring).toBe(4);
    expect(report.uncovered).toEqual([]);
    expect(report.indexState).toBe('missing');
  });

  it('names a monitor whose old logs are not all in the summaries', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 15, 10, 3]);
    await runRollup();
    await logs(c._id, [12]); // arrived after the summaries were built
    const report = await checkRetention(7);
    expect(report.uncovered).toEqual([{ apiConfigId: String(c._id), logs: 4, summarized: 3 }]);
  });
});

describe('enableLogRetention', () => {
  it('backs up the logs it is about to expire, then creates the expiry index', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 10, 3, 1]);
    await runRollup();
    const file = join(dir, 'backup.ndjson');

    const result = await enableLogRetention({ days: 7, backupFile: file });
    expect(result).toMatchObject({ expiring: 2, backedUp: 2, index: 'created' });

    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines.every((l) => new Date(l.checkedAt).getTime() < Date.now() - 7 * DAY)).toBe(true);
    expect((await ttlIndex())!.expireAfterSeconds).toBe(7 * 86400);
    // Nothing is deleted by the script itself: MongoDB's expiry does that.
    expect(await ApiMonitorLogModel.countDocuments()).toBe(4);
  });

  it('will not delete anything without a backup, and does not leave an index behind when it refuses', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 3]);
    await runRollup();
    await expect(enableLogRetention({ days: 7 })).rejects.toThrow(/Give a backup file/);
    expect(await ttlIndex()).toBeUndefined();
  });

  it('never overwrites an existing backup file', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 3]);
    await runRollup();
    const file = join(dir, 'precious.ndjson');
    writeFileSync(file, 'keep me');
    await expect(enableLogRetention({ days: 7, backupFile: file })).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toBe('keep me');
    expect(await ttlIndex()).toBeUndefined();
  });

  it('refuses when the summaries are missing some old logs', async () => {
    const c = await makeConfig();
    await logs(c._id, [20, 3]);
    await runRollup();
    await HourlySummaryModel.deleteMany({});
    const file = join(dir, 'unused.ndjson');
    await expect(enableLogRetention({ days: 7, backupFile: file })).rejects.toThrow(/not in the summaries/);
    expect(existsSync(file)).toBe(false);
    expect(await ttlIndex()).toBeUndefined();
  });

  it('needs no backup when nothing is old enough to expire, and can be run again', async () => {
    const c = await makeConfig();
    await logs(c._id, [3, 1]);
    await runRollup();
    expect(await enableLogRetention({ days: 7 })).toMatchObject({ expiring: 0, backedUp: 0, index: 'created' });
    expect(await enableLogRetention({ days: 7 })).toMatchObject({ index: 'unchanged' });
  });

  it('changes the period of an index that exists', async () => {
    const c = await makeConfig();
    await logs(c._id, [1]);
    await runRollup();
    await enableLogRetention({ days: 7 });
    expect(await enableLogRetention({ days: 14 })).toMatchObject({ index: 'updated' });
    expect((await ttlIndex())!.expireAfterSeconds).toBe(14 * 86400);
  });
});

describe('ensureLogRetention (the server\'s own, careful path)', () => {
  it('turns expiry on for a database that has no backlog', async () => {
    const c = await makeConfig();
    await logs(c._id, [3, 1]);
    await runRollup();
    expect(await ensureLogRetention(7)).toMatch(/created/);
    expect((await ttlIndex())!.expireAfterSeconds).toBe(7 * 86400);
    expect(await ensureLogRetention(7)).toMatch(/is on/);
  });

  it('leaves a database with old logs alone, and says what to do', async () => {
    const c = await makeConfig();
    await logs(c._id, [30, 3]);
    await runRollup();
    expect(await ensureLogRetention(7)).toMatch(/migrate:enable-retention/);
    expect(await ttlIndex()).toBeUndefined();
  });

  it('does nothing before the summaries exist', async () => {
    await expect(ensureLogRetention(7)).rejects.toBeInstanceOf(RetentionError);
    expect(await ttlIndex()).toBeUndefined();
    expect(await RollupStateModel.countDocuments()).toBe(0);
  });
});

describe('keeping the database flat', () => {
  it('summaries are far fewer than the logs they replace', async () => {
    const c = await makeConfig();
    const start = floorHour(Date.now()) - 2 * DAY;
    // A 1-minute monitor for 48 hours
    await ApiMonitorLogModel.insertMany(
      Array.from({ length: 48 * 60 }, (_, i) => ({ apiConfigId: c._id, isUp: true, statusCode: 200, responseTime: 100, checkedAt: new Date(start + i * 60_000) }))
    );
    await runRollup();
    expect(await HourlySummaryModel.countDocuments()).toBe(48);
    expect(await HourlySummaryModel.aggregate([{ $group: { _id: null, n: { $sum: '$checks' } } }])).toEqual([{ _id: null, n: 2880 }]);
  });
});
