import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assignOwner } from '../src/migrations/assignOwner.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../src/models/apiMonitorLog.model.js';
import { SettingsModel } from '../src/models/settings.models.js';
import { UserModel } from '../src/models/user.model.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

beforeAll(() => connectTestDb('assignOwner'));
afterAll(disconnectTestDb);
beforeEach(clearTestDb);

// Documents as they were stored before accounts existed: no userId field at all.
async function seedLegacy() {
  const { insertedId } = await ApiConfigModel.collection.insertOne({
    name: 'Old', method: 'GET', url: 'https://example.com', headers: {}, queryParams: {}, timeOutMs: 10000,
  });
  await SettingsModel.collection.insertOne({ slowThresholdMs: 900, uiRefreshSec: 15 });
  await ApiMonitorLogModel.create({ apiConfigId: insertedId, isUp: true, statusCode: 200, responseTime: 3 });
  await ApiMonitorLogModel.create({ apiConfigId: new Types.ObjectId(), isUp: true, statusCode: 200, responseTime: 3 });
  return insertedId;
}

describe('assignOwner', () => {
  it('fails clearly when the account does not exist', async () => {
    await expect(assignOwner('nobody@example.com', { apply: false })).rejects.toThrow(/Sign up first/);
  });

  it('changes nothing on a dry run, and reports the counts', async () => {
    await UserModel.create({ email: 'me@example.com', passwordHash: 'x' });
    await seedLegacy();

    const report = await assignOwner('me@example.com', { apply: false });
    expect(report).toMatchObject({ applied: false, configsToAssign: 1, legacySettings: 1, orphanLogs: 1 });
    expect(await ApiConfigModel.collection.countDocuments({ userId: { $exists: true } })).toBe(0);
  });

  it('refuses to apply without a backup file', async () => {
    await UserModel.create({ email: 'me@example.com', passwordHash: 'x' });
    await seedLegacy();
    await expect(assignOwner('me@example.com', { apply: true })).rejects.toThrow(/backup/);
    expect(await ApiConfigModel.collection.countDocuments({ userId: { $exists: true } })).toBe(0);
  });

  it('writes a backup, assigns monitors, keeps the old settings, and leaves logs alone', async () => {
    const user = await UserModel.create({ email: 'me@example.com', passwordHash: 'x' });
    await SettingsModel.create({ userId: user.id }); // the defaults made at sign-up
    await seedLegacy();
    const dir = await mkdtemp(join(tmpdir(), 'assign-owner-'));
    const backupFile = join(dir, 'backup.json');

    const report = await assignOwner('Me@Example.com', { apply: true, backupFile });
    expect(report.applied).toBe(true);

    const backup = JSON.parse(await readFile(backupFile, 'utf8'));
    expect(backup.configs).toHaveLength(1);
    expect(backup.settings[0].slowThresholdMs).toBe(900);

    expect((await ApiConfigModel.find({ userId: user.id })).map((c) => c.name)).toEqual(['Old']);
    const settings = await SettingsModel.find();
    expect(settings).toHaveLength(1);
    expect(settings[0]).toMatchObject({ slowThresholdMs: 900, uiRefreshSec: 15 });
    expect(settings[0]!.userId.toString()).toBe(user.id);
    expect(await ApiMonitorLogModel.countDocuments()).toBe(2);
  });

  it('does not overwrite an existing backup file', async () => {
    await UserModel.create({ email: 'me@example.com', passwordHash: 'x' });
    await seedLegacy();
    const backupFile = join(await mkdtemp(join(tmpdir(), 'assign-owner-')), 'backup.json');
    await assignOwner('me@example.com', { apply: true, backupFile });
    await expect(assignOwner('me@example.com', { apply: true, backupFile })).rejects.toThrow();
  });

  it('does not touch monitors that already have an owner', async () => {
    const other = await UserModel.create({ email: 'other@example.com', passwordHash: 'x' });
    await UserModel.create({ email: 'me@example.com', passwordHash: 'x' });
    await ApiConfigModel.create({ userId: other.id, name: 'Theirs', method: 'GET', url: 'https://example.com' });
    const backupFile = join(await mkdtemp(join(tmpdir(), 'assign-owner-')), 'backup.json');

    const report = await assignOwner('me@example.com', { apply: true, backupFile });
    expect(report.configsToAssign).toBe(0);
    expect((await ApiConfigModel.findOne({ name: 'Theirs' }))!.userId.toString()).toBe(other.id);
  });
});
