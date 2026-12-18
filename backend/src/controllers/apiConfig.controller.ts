import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { maxMonitorsPerUser } from '../config/limits.js';
import { removeMonitorSchedule, syncMonitorSchedule } from '../services/scheduler.service.js';

// Only these fields can be set by a client. Anything else, above all userId, is ignored.
const EDITABLE_FIELDS = ['name', 'method', 'url', 'headers', 'queryParams', 'body', 'timeOutMs', 'intervalMin'] as const;

function pickEditable(source: unknown): Record<string, unknown> {
  const body = (source && typeof source === 'object' ? source : {}) as Record<string, unknown>;
  return Object.fromEntries(EDITABLE_FIELDS.filter((k) => k in body).map((k) => [k, body[k]]));
}

export async function createApiConfig(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const limit = maxMonitorsPerUser();
  if ((await ApiConfigModel.countDocuments({ userId })) >= limit) {
    return res.status(403).json({ message: `You can have at most ${limit} monitors` });
  }
  const config = await ApiConfigModel.create({ ...pickEditable(req.body), userId });
  await syncMonitorSchedule(config);
  res.status(201).json(config);
}

export async function getAllApiConfigs(req: Request, res: Response) {
  const configs = await ApiConfigModel.find({ userId: req.auth!.userId }).sort({ createdAt: -1 });
  res.json(configs);
}

export async function getApiConfigById(req: Request, res: Response) {
  const config = await ApiConfigModel.findOne({ _id: req.params.id, userId: req.auth!.userId });

  if (!config) {
    return res.status(404).json({ message: 'Config not found' });
  }

  res.json(config);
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

  res.json(data);
}

export async function updateApiConfig(req: Request, res: Response) {
  const updated = await ApiConfigModel.findOneAndUpdate(
    { _id: req.params.id, userId: req.auth!.userId },
    pickEditable(req.body),
    { new: true, runValidators: true }
  );
  if (!updated) return res.status(404).json({ message: "Config not found" });
  await syncMonitorSchedule(updated);
  res.json(updated);
}

export async function deleteApiConfig(req: Request, res: Response) {
  const deleted = await ApiConfigModel.findOneAndDelete({ _id: req.params.id, userId: req.auth!.userId });
  if (!deleted) return res.status(404).json({ message: "Config not found" });
  await removeMonitorSchedule(String(deleted._id));
  await ApiMonitorLogModel.deleteMany({ apiConfigId: deleted._id });
  res.json({ message: "Deleted", id: req.params.id });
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
    res.json(updated);
  };
}

export const pauseApiConfig = setPaused(true);
export const resumeApiConfig = setPaused(false);
