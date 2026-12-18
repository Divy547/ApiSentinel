import { writeFile } from 'node:fs/promises';
import type { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { SettingsModel } from '../models/settings.models.js';
import { UserModel } from '../models/user.model.js';

export interface AssignOwnerReport {
  email: string;
  applied: boolean;
  configsToAssign: number;
  /** Settings documents from before accounts existed. */
  legacySettings: number;
  /** Logs whose monitor no longer exists. Reported only, never deleted here. */
  orphanLogs: number;
  backupFile?: string;
}

const NO_OWNER = { $or: [{ userId: { $exists: false } }, { userId: null }] };

/**
 * Gives every monitor and the old singleton settings document that have no owner to the
 * account with this email. Without `apply` it only counts. With `apply` it first writes
 * every document it will change to `backupFile`, so the change can be undone by hand. The backup holds header values as stored, so keep it private.
 */
export async function assignOwner(
  email: string,
  options: { apply: boolean; backupFile?: string }
): Promise<AssignOwnerReport> {
  const user = await UserModel.findOne({ email: email.trim().toLowerCase() });
  if (!user) throw new Error(`No account with email ${email}. Sign up first, then run this again.`);

  const configs = await ApiConfigModel.collection.find(NO_OWNER).toArray();
  const settings = await SettingsModel.collection.find(NO_OWNER).toArray();
  const knownConfigIds = (await ApiConfigModel.distinct('_id')) as Types.ObjectId[];
  const orphanLogs = await ApiMonitorLogModel.countDocuments({ apiConfigId: { $nin: knownConfigIds } });

  const report: AssignOwnerReport = {
    email: user.email,
    applied: false,
    configsToAssign: configs.length,
    legacySettings: settings.length,
    orphanLogs,
  };
  if (!options.apply) return report;

  if (!options.backupFile) throw new Error('A backup file is required to apply the change.');
  // Written, and flushed, before anything is modified.
  await writeFile(options.backupFile, JSON.stringify({ configs, settings }, null, 2), { flag: 'wx', mode: 0o600 });
  report.backupFile = options.backupFile;

  if (configs.length > 0) {
    await ApiConfigModel.collection.updateMany(NO_OWNER, { $set: { userId: user._id } });
  }
  if (settings.length > 0) {
    // The account already has default settings from sign-up; the old ones carry the user's choices.
    const [legacy, ...extra] = settings;
    await SettingsModel.collection.deleteMany({ userId: user._id });
    await SettingsModel.collection.updateOne({ _id: legacy!._id }, { $set: { userId: user._id } });
    if (extra.length > 0) await SettingsModel.collection.deleteMany({ _id: { $in: extra.map((s) => s._id) } });
  }
  report.applied = true;
  return report;
}
