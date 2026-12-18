import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { IncidentModel } from '../models/incident.model.js';
import { StatusPageModel } from '../models/statusPage.model.js';
import { maxMonitorsPerUser } from '../config/limits.js';
import { prepareHeadersForSave, serializeConfig } from '../services/configSecrets.js';
import { parseRules } from '../validation/rules.js';
import { removeMonitorSchedule, syncMonitorSchedule } from '../services/scheduler.service.js';
import { AlertChannelModel } from '../models/alertChannel.model.js';
import { MAX_CHANNELS_PER_USER } from '../config/notifyConfig.js';
import { channelsForMonitor, sendTestAlerts } from '../services/notification.service.js';

// Only these fields can be set by a client. Anything else, above all userId, is ignored.
// `headers` and `rules` are validated separately in readEditable.
const EDITABLE_FIELDS = ['name', 'method', 'url', 'queryParams', 'body', 'timeOutMs', 'intervalMin', 'failuresToOpen', 'successesToClose', 'alertsEnabled', 'sslWarnings'] as const;

type Editable = { ok: true; fields: Record<string, unknown> } | { ok: false; message: string };

/**
 * The fields of a request a client may set. `rules` is validated and cleaned (`rules: {}`
 * clears them) and `headers` are encrypted; a header value of "********" keeps the saved
 * value, which is looked up in `existing`.
 */
export function readEditable(source: unknown, configId: string, existing?: { headers?: unknown }): Editable {
  const body = (source && typeof source === 'object' ? source : {}) as Record<string, unknown>;
  const fields: Record<string, unknown> = Object.fromEntries(
    EDITABLE_FIELDS.filter((k) => k in body).map((k) => [k, body[k]])
  );

  if ('rules' in body) {
    const parsed = parseRules(body.rules);
    if (!parsed.ok) return parsed;
    fields.rules = JSON.parse(JSON.stringify(parsed.rules)); // drops undefined keys
  }
  if ('headers' in body) {
    const headers = prepareHeadersForSave(body.headers, existing?.headers as any, configId);
    if (!headers.ok) return headers;
    fields.headers = headers.headers;
  }
  return { ok: true, fields };
}

type AlertChannelsResult = { ok: true; ids: Types.ObjectId[] | null } | { ok: false; message: string };

/**
 * `alertChannelIds` from a request: a list of the account's own channels, or null for "all
 * enabled channels". Another account's channel id is refused like one that does not exist.
 */
async function readAlertChannelIds(userId: string, input: unknown): Promise<AlertChannelsResult> {
  if (input === null) return { ok: true, ids: null };
  if (!Array.isArray(input) || input.length > MAX_CHANNELS_PER_USER) {
    return { ok: false, message: 'alertChannelIds must be a list of channel ids, or null for all channels' };
  }
  if (!input.every((id) => typeof id === 'string' && Types.ObjectId.isValid(id))) {
    return { ok: false, message: 'alertChannelIds has an invalid id' };
  }
  const ids = [...new Set(input as string[])].map((id) => new Types.ObjectId(id));
  if ((await AlertChannelModel.countDocuments({ _id: { $in: ids }, userId })) !== ids.length) {
    return { ok: false, message: 'alertChannelIds has a channel that does not exist' };
  }
  return { ok: true, ids };
}

export async function createApiConfig(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const limit = maxMonitorsPerUser();
  if ((await ApiConfigModel.countDocuments({ userId })) >= limit) {
    return res.status(403).json({ message: `You can have at most ${limit} monitors` });
  }
  // The id is chosen first because it is part of what the header encryption authenticates.
  const _id = new Types.ObjectId();
  const editable = readEditable(req.body, String(_id));
  if (!editable.ok) return res.status(400).json({ message: editable.message });
  if (req.body?.alertChannelIds !== undefined) {
    const channels = await readAlertChannelIds(userId, req.body.alertChannelIds);
    if (!channels.ok) return res.status(400).json({ message: channels.message });
    if (channels.ids) editable.fields.alertChannelIds = channels.ids;
  }
  const config = await ApiConfigModel.create({ ...editable.fields, _id, userId });
  await syncMonitorSchedule(config);
  res.status(201).json(serializeConfig(config));
}

export async function getAllApiConfigs(req: Request, res: Response) {
  const configs = await ApiConfigModel.find({ userId: req.auth!.userId }).sort({ createdAt: -1 });
  res.json(configs.map(serializeConfig));
}

export async function getApiConfigById(req: Request, res: Response) {
  const config = await ApiConfigModel.findOne({ _id: req.params.id, userId: req.auth!.userId });

  if (!config) {
    return res.status(404).json({ message: 'Config not found' });
  }

  res.json(serializeConfig(config));
}

export async function getConfigsWithStatus(req: Request, res: Response) {
  const data = await ApiConfigModel.aggregate([
    // aggregate() does not cast strings to ObjectIds the way find() does
    { $match: { userId: new Types.ObjectId(req.auth!.userId) } },
    { $sort: { createdAt: -1 } },
    {
      $lookup: {
        from: ApiMonitorLogModel.collection.name,
        localField: "_id",
        foreignField: "apiConfigId",
        pipeline: [{ $sort: { checkedAt: -1 } }, { $limit: 1 }],
        as: "latest",
      },
    },
    { $set: { latest: { $first: "$latest" } } },
  ]);

  res.json(data.map(serializeConfig));
}

export async function updateApiConfig(req: Request, res: Response) {
  const scope = { _id: req.params.id, userId: req.auth!.userId };
  const existing = await ApiConfigModel.findOne(scope);
  if (!existing) return res.status(404).json({ message: "Config not found" });

  const editable = readEditable(req.body, String(existing._id), existing);
  if (!editable.ok) return res.status(400).json({ message: editable.message });

  let update: Record<string, unknown> = { $set: editable.fields };
  if (req.body?.alertChannelIds !== undefined) {
    const channels = await readAlertChannelIds(req.auth!.userId, req.body.alertChannelIds);
    if (!channels.ok) return res.status(400).json({ message: channels.message });
    update = channels.ids
      ? { $set: { ...editable.fields, alertChannelIds: channels.ids } }
      : { $set: editable.fields, $unset: { alertChannelIds: 1 } };
  }
  const updated = await ApiConfigModel.findOneAndUpdate(scope, update, { new: true, runValidators: true });
  if (!updated) return res.status(404).json({ message: "Config not found" });
  await syncMonitorSchedule(updated);
  res.json(serializeConfig(updated));
}

export async function deleteApiConfig(req: Request, res: Response) {
  const deleted = await ApiConfigModel.findOneAndDelete({ _id: req.params.id, userId: req.auth!.userId });
  if (!deleted) return res.status(404).json({ message: "Config not found" });
  await removeMonitorSchedule(String(deleted._id));
  await ApiMonitorLogModel.deleteMany({ apiConfigId: deleted._id });
  await IncidentModel.deleteMany({ apiConfigId: deleted._id });
  await StatusPageModel.updateMany({ userId: deleted.userId }, { $pull: { monitors: { apiConfigId: deleted._id } } });
  res.json({ message: "Deleted", id: req.params.id });
}

/** POST /api/configs/:id/test-alert: sends a test message to every channel this monitor's alerts use. */
export async function testMonitorAlert(req: Request, res: Response) {
  const config = await ApiConfigModel.findOne({ _id: req.params.id, userId: req.auth!.userId });
  if (!config) return res.status(404).json({ message: "Config not found" });
  const channels = await channelsForMonitor(req.auth!.userId, config);
  if (channels.length === 0) {
    return res.status(400).json({ message: "This monitor has no alert channel turned on" });
  }
  res.json({ results: await sendTestAlerts(req.auth!.userId, channels, config._id) });
}

/** Pausing keeps the monitor and its history, and stops the checks. */
function setPaused(paused: boolean) {
  return async (req: Request, res: Response) => {
    const updated = await ApiConfigModel.findOneAndUpdate(
      { _id: req.params.id, userId: req.auth!.userId },
      { paused },
      { new: true }
    );
    if (!updated) return res.status(404).json({ message: "Config not found" });
    await syncMonitorSchedule(updated);
    res.json(serializeConfig(updated));
  };
}

export const pauseApiConfig = setPaused(true);
export const resumeApiConfig = setPaused(false);
