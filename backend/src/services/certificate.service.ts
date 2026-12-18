import type { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { dispatchCertificateAlerts } from './notification.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days before expiry at which a warning is sent: at most one per level for each certificate. */
export const SSL_WARNING_LEVELS = [14, 7, 3, 1] as const;

/**
 * The warning level a certificate has reached: the smallest level that is at least the whole days left
 * (10 days left is level 14, 5 is 7, 2 is 3, under a day or already expired is 1). Null when there is
 * more than the first level left.
 */
export function warningLevel(expiresAt: Date, now = new Date()): number | null {
  const daysLeft = Math.floor((expiresAt.getTime() - now.getTime()) / DAY_MS);
  return [...SSL_WARNING_LEVELS].reverse().find((level) => daysLeft <= level) ?? null;
}

interface CertificateConfig {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  sslWarnings?: boolean | null;
  sslExpiresAt?: Date | null;
  sslWarnedLevel?: number | null;
  alertsEnabled?: boolean | null;
  alertChannelIds?: Types.ObjectId[] | null;
}

/**
 * Called after each check with the certificate expiry the connection showed (null for plain HTTP).
 * Remembers the date, forgets the old warnings when the certificate was renewed, and sends a warning
 * when a new level is reached. The level is claimed with one conditional update, so two workers
 * checking at once still send one warning.
 */
export async function handleCertificate(config: CertificateConfig, certExpiresAt: Date | null, now = new Date()): Promise<void> {
  if (!certExpiresAt) return;

  let warned = config.sslWarnedLevel ?? undefined;
  if (config.sslExpiresAt?.getTime() !== certExpiresAt.getTime()) {
    // First sight of this certificate, or it was renewed: warnings start over.
    await ApiConfigModel.updateOne({ _id: config._id }, { $set: { sslExpiresAt: certExpiresAt }, $unset: { sslWarnedLevel: 1 } });
    warned = undefined;
  }
  // Not claimed while warnings or alerts are off, so turning them on again still gives the warning.
  if (config.sslWarnings === false || config.alertsEnabled === false) return;

  const level = warningLevel(certExpiresAt, now);
  if (level === null || (warned !== undefined && warned <= level)) return;

  const claimed = await ApiConfigModel.updateOne(
    { _id: config._id, $or: [{ sslWarnedLevel: { $exists: false } }, { sslWarnedLevel: { $gt: level } }] },
    { $set: { sslWarnedLevel: level } }
  );
  if (claimed.modifiedCount !== 1) return;

  try {
    await dispatchCertificateAlerts(config, certExpiresAt);
  } catch (err) {
    // Give the level back so that the next check tries again.
    await ApiConfigModel.updateOne(
      { _id: config._id, sslWarnedLevel: level },
      warned === undefined ? { $unset: { sslWarnedLevel: 1 } } : { $set: { sslWarnedLevel: warned } }
    );
    throw err;
  }
}
