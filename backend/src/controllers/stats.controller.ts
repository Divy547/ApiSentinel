import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { isRangeName, monitorHistory, overview, RANGES } from '../services/history.service.js';

function readRange(value: unknown, fallback: '24h' | '7d' | '30d') {
  if (value === undefined) return fallback;
  return isRangeName(value) ? value : null;
}

const badRange = `range must be one of: ${Object.keys(RANGES).join(', ')}`;

/** GET /api/stats/overview?range=24h: uptime and response times for each of the account's monitors and for all together. */
export async function getOverview(req: Request, res: Response) {
  const range = readRange(req.query.range, '24h');
  if (!range) return res.status(400).json({ message: badRange });
  const configs = await ApiConfigModel.find({ userId: req.auth!.userId }).select('_id').lean();
  res.json(await overview(configs.map((c) => c._id), range));
}

/** GET /api/stats/monitors/:id?range=24h|7d|30d: one monitor's uptime and response times over time. */
export async function getMonitorStats(req: Request, res: Response) {
  const range = readRange(req.query.range, '24h');
  if (!range) return res.status(400).json({ message: badRange });
  const id = req.params.id;
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) return res.status(404).json({ message: 'Config not found' });
  // Summaries carry no owner: they belong to whoever owns the monitor.
  const owned = await ApiConfigModel.exists({ _id: id, userId: req.auth!.userId });
  if (!owned) return res.status(404).json({ message: 'Config not found' });
  res.json(await monitorHistory(new Types.ObjectId(id), range));
}
