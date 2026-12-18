import { writeFile } from 'node:fs/promises';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { encryptValue, isEncrypted } from '../services/secrets.service.js';

export interface EncryptHeadersReport {
  applied: boolean;
  monitorsToChange: number;
  valuesToEncrypt: number;
  alreadyEncrypted: number;
  backupFile?: string;
}

/**
 * Encrypts header values that were saved as plaintext before Phase 3. Safe to run again:
 * values that are already encrypted are left alone. Without `apply` it only counts. With
 * `apply` it first writes the affected monitors' current headers to `backupFile`, readable
 * only by the owner, because that file holds the secrets in plaintext: delete it once the
 * result is confirmed.
 */
export async function encryptStoredHeaders(options: {
  apply: boolean;
  backupFile?: string;
}): Promise<EncryptHeadersReport> {
  const docs = await ApiConfigModel.collection.find({ headers: { $type: 'object' } }).toArray();

  const changes: { _id: unknown; before: Record<string, string>; after: Record<string, string> }[] = [];
  let valuesToEncrypt = 0;
  let alreadyEncrypted = 0;
  for (const doc of docs) {
    const before = doc.headers as Record<string, string>;
    const after: Record<string, string> = {};
    let changed = false;
    for (const [name, value] of Object.entries(before)) {
      if (typeof value === 'string' && isEncrypted(value)) {
        alreadyEncrypted++;
        after[name] = value;
      } else {
        valuesToEncrypt++;
        changed = true;
        // Computed in a dry run too, so a missing or wrong ENCRYPTION_KEY shows up before anything is written.
        after[name] = encryptValue(String(value), String(doc._id));
      }
    }
    if (changed) changes.push({ _id: doc._id, before, after });
  }

  const report: EncryptHeadersReport = {
    applied: false,
    monitorsToChange: changes.length,
    valuesToEncrypt,
    alreadyEncrypted,
  };
  if (!options.apply || changes.length === 0) return report;

  if (!options.backupFile) throw new Error('A backup file is required to apply the change.');
  const backup = changes.map(({ _id, before }) => ({ _id, headers: before }));
  await writeFile(options.backupFile, JSON.stringify(backup, null, 2), { flag: 'wx', mode: 0o600 });
  report.backupFile = options.backupFile;

  for (const { _id, after } of changes) {
    await ApiConfigModel.collection.updateOne({ _id: _id as any }, { $set: { headers: after } });
  }
  report.applied = true;
  return report;
}
