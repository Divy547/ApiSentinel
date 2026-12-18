import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptStoredHeaders } from '../src/migrations/encryptHeaders.js';
import { ApiConfigModel } from '../src/models/apiConfig.models.js';
import { decryptHeaders } from '../src/services/configSecrets.js';
import { isEncrypted } from '../src/services/secrets.service.js';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db.js';

beforeAll(() => connectTestDb('encryptHeaders'));
afterAll(disconnectTestDb);
beforeEach(clearTestDb);

// A monitor as stored before Phase 3: plaintext header values.
async function legacy(headers: Record<string, string>) {
  const { insertedId } = await ApiConfigModel.collection.insertOne({
    userId: new Types.ObjectId(), name: 'Old', method: 'GET', url: 'https://example.com', headers, queryParams: {},
  });
  return insertedId;
}
const rawHeaders = async (id: Types.ObjectId) => (await ApiConfigModel.collection.findOne({ _id: id }))!.headers;
const backupPath = async () => join(await mkdtemp(join(tmpdir(), 'enc-headers-')), 'backup.json');

describe('encryptStoredHeaders', () => {
  it('changes nothing on a dry run and reports the counts', async () => {
    const id = await legacy({ Authorization: 'Bearer plain', 'X-Key': 'k' });
    const report = await encryptStoredHeaders({ apply: false });
    expect(report).toMatchObject({ applied: false, monitorsToChange: 1, valuesToEncrypt: 2, alreadyEncrypted: 0 });
    expect(await rawHeaders(id)).toEqual({ Authorization: 'Bearer plain', 'X-Key': 'k' });
  });

  it('refuses to apply without a backup file', async () => {
    const id = await legacy({ A: 'plain' });
    await expect(encryptStoredHeaders({ apply: true })).rejects.toThrow(/backup/);
    expect(await rawHeaders(id)).toEqual({ A: 'plain' });
  });

  it('writes a private backup, then encrypts every value so the checks still read them', async () => {
    const id = await legacy({ Authorization: 'Bearer plain', 'X-Key': 'k' });
    const backupFile = await backupPath();

    const report = await encryptStoredHeaders({ apply: true, backupFile });
    expect(report).toMatchObject({ applied: true, monitorsToChange: 1, valuesToEncrypt: 2 });

    const backup = JSON.parse(await readFile(backupFile, 'utf8'));
    expect(backup).toEqual([{ _id: String(id), headers: { Authorization: 'Bearer plain', 'X-Key': 'k' } }]);
    expect((await stat(backupFile)).mode & 0o077).toBe(0); // only the owner can read it

    const stored = await rawHeaders(id);
    expect(Object.values<string>(stored).every(isEncrypted)).toBe(true);
    expect(JSON.stringify(stored)).not.toContain('plain');
    expect(decryptHeaders(stored, String(id))).toEqual({ Authorization: 'Bearer plain', 'X-Key': 'k' });
  });

  it('can be run again: encrypted values are not encrypted twice', async () => {
    const id = await legacy({ A: 'secret' });
    await encryptStoredHeaders({ apply: true, backupFile: await backupPath() });
    const first = await rawHeaders(id);

    const again = await encryptStoredHeaders({ apply: true, backupFile: await backupPath() });
    expect(again).toMatchObject({ monitorsToChange: 0, valuesToEncrypt: 0, alreadyEncrypted: 1 });
    expect(await rawHeaders(id)).toEqual(first);
  });

  it('encrypts only the plaintext values of a monitor that has both', async () => {
    const id = await legacy({ A: 'plain' });
    await encryptStoredHeaders({ apply: true, backupFile: await backupPath() });
    await ApiConfigModel.collection.updateOne({ _id: id }, { $set: { 'headers.B': 'late-plain' } });

    const report = await encryptStoredHeaders({ apply: true, backupFile: await backupPath() });
    expect(report).toMatchObject({ valuesToEncrypt: 1, alreadyEncrypted: 1 });
    expect(decryptHeaders(await rawHeaders(id), String(id))).toEqual({ A: 'plain', B: 'late-plain' });
  });

  it('does not overwrite an existing backup file', async () => {
    await legacy({ A: 'plain' });
    const backupFile = await backupPath();
    await encryptStoredHeaders({ apply: true, backupFile });
    await legacy({ B: 'plain-too' });
    await expect(encryptStoredHeaders({ apply: true, backupFile })).rejects.toThrow();
  });

  it('skips monitors with no headers and does not write a backup when there is nothing to do', async () => {
    await legacy({});
    const backupFile = await backupPath();
    const report = await encryptStoredHeaders({ apply: true, backupFile });
    expect(report).toMatchObject({ applied: false, monitorsToChange: 0 });
    await expect(stat(backupFile)).rejects.toThrow();
  });

  it('fails in a dry run when there is no usable key, before anything is written', async () => {
    await legacy({ A: 'plain' });
    vi.stubEnv('ENCRYPTION_KEY', '');
    await expect(encryptStoredHeaders({ apply: false })).rejects.toThrow(/ENCRYPTION_KEY/);
    vi.unstubAllEnvs();
  });
});
