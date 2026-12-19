import type { Types } from 'mongoose';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { DEFAULT_FAILURES_TO_OPEN, DEFAULT_SUCCESSES_TO_CLOSE } from '../models/apiConfig.models.js';
import { IncidentModel, MAX_INCIDENT_EVENTS } from '../models/incident.model.js';
import type { INCIDENT_EVENT_TYPES } from '../models/incident.model.js';

export interface IncidentConfig {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  failuresToOpen?: number | null;
  successesToClose?: number | null;
}

export type IncidentChange =
  | { action: 'none' }
  | { action: 'opened'; incidentId: string }
  | { action: 'resolved'; incidentId: string };

interface LogLike {
  isUp: boolean;
  statusCode?: number | null;
  error?: string | null;
  checkedAt: Date;
}

export const openedMessage = (threshold: number) =>
  threshold === 1 ? 'The check failed, and one failure is enough for this API' : `${threshold} checks in a row failed`;

export const recoveredMessage = (threshold: number) =>
  threshold === 1
    ? 'The monitor answered correctly again'
    : `The monitor answered correctly again (confirmed by ${threshold} checks in a row)`;

/** A short reason for a failed check, for example "HTTP 503" or the network error. */
export function describeFailure(log: LogLike): string {
  const reason = log.error || (log.statusCode ? `HTTP ${log.statusCode}` : 'Check failed');
  return reason.length > 200 ? `${reason.slice(0, 197)}...` : reason;
}

/**
 * Decides, from the stored check logs alone, whether this monitor has an incident to open
 * or close. Nothing is counted in memory, so a worker restart, a retried job or two workers
 * checking the same monitor cannot leave the state wrong: the next call looks at the same
 * logs and reaches the same answer. Call it after every check, including one that turned
 * out to be a duplicate (the worker may have died between saving the log and getting here).
 *
 * - No open incident: the last `failuresToOpen` checks all failed -> open one.
 * - Open incident: the last `successesToClose` checks all passed -> resolve it.
 */
export async function evaluateIncident(config: IncidentConfig): Promise<IncidentChange> {
  const failuresToOpen = config.failuresToOpen || DEFAULT_FAILURES_TO_OPEN;
  const successesToClose = config.successesToClose || DEFAULT_SUCCESSES_TO_CLOSE;

  const open = await IncidentModel.findOne({ apiConfigId: config._id, status: 'open' });
  const needed = open ? successesToClose : failuresToOpen;

  const recent = await ApiMonitorLogModel.find({ apiConfigId: config._id })
    .sort({ checkedAt: -1, _id: -1 })
    .limit(needed)
    .lean();
  if (recent.length < needed) return { action: 'none' };

  if (!open) {
    if (recent.some((log) => log.isUp)) return { action: 'none' };
    return openIncident(config);
  }
  if (recent.some((log) => !log.isUp)) return { action: 'none' };

  // `recent` is newest first, so the last entry is the first good check of the recovery.
  const firstGood = recent[recent.length - 1];
  if (!firstGood) return { action: 'none' };
  const resolved = await IncidentModel.findOneAndUpdate(
    { _id: open._id, status: 'open' },
    {
      $set: { status: 'resolved', resolvedAt: firstGood.checkedAt },
      $push: {
        events: {
          type: 'recovered',
          at: firstGood.checkedAt,
          message: recoveredMessage(successesToClose),
        },
      },
    },
    { new: true }
  );
  // Another worker resolved it first.
  return resolved ? { action: 'resolved', incidentId: String(resolved._id) } : { action: 'none' };
}

async function openIncident(config: IncidentConfig): Promise<IncidentChange> {
  // The failing streak began after the last good check (or at the very first check).
  const lastGood = await ApiMonitorLogModel.findOne({ apiConfigId: config._id, isUp: true })
    .sort({ checkedAt: -1, _id: -1 })
    .lean();
  const first = await ApiMonitorLogModel.findOne({
    apiConfigId: config._id,
    isUp: false,
    // After the last good check; equal timestamps are ordered by _id, as everywhere else here.
    ...(lastGood
      ? {
          $or: [
            { checkedAt: { $gt: lastGood.checkedAt } },
            { checkedAt: lastGood.checkedAt, _id: { $gt: lastGood._id } },
          ],
        }
      : {}),
  })
    .sort({ checkedAt: 1, _id: 1 })
    .lean();
  if (!first) return { action: 'none' };

  const threshold = config.failuresToOpen || DEFAULT_FAILURES_TO_OPEN;
  const now = new Date();
  const cause = describeFailure(first);
  try {
    const incident = await IncidentModel.create({
      userId: config.userId,
      apiConfigId: config._id,
      status: 'open',
      startedAt: first.checkedAt,
      openedAt: now,
      cause,
      events: [
        { type: 'first_failure', at: first.checkedAt, message: cause },
        {
          type: 'opened',
          at: now,
          message: openedMessage(threshold),
        },
      ],
    });
    return { action: 'opened', incidentId: String(incident._id) };
  } catch (err: any) {
    // The unique index on open incidents: another worker opened it between our read and write.
    if (err?.code === 11000) return { action: 'none' };
    throw err;
  }
}

/** Adds a line to an incident's timeline, for example an alert that was sent (Phase 5). */
export async function addIncidentEvent(
  incidentId: string | Types.ObjectId,
  type: (typeof INCIDENT_EVENT_TYPES)[number],
  message: string,
  at: Date = new Date()
): Promise<boolean> {
  const result = await IncidentModel.updateOne(
    { _id: incidentId, [`events.${MAX_INCIDENT_EVENTS - 1}`]: { $exists: false } },
    { $push: { events: { type, at, message } } }
  );
  return result.modifiedCount === 1;
}
