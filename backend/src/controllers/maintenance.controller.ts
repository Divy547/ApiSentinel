import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import {
  KEEP_ENDED_MS,
  MAX_MAINTENANCE_MS,
  MAX_MAINTENANCE_WINDOWS_PER_USER,
  MaintenanceWindowModel,
} from '../models/maintenanceWindow.model.js';
import { windowState } from '../services/maintenance.service.js';

function serialize(w: InstanceType<typeof MaintenanceWindowModel>) {
  return {
    id: w.id,
    name: w.name,
    startsAt: w.startsAt,
    endsAt: w.endsAt,
    // [] means every monitor
    apiConfigIds: w.apiConfigIds.map(String),
    state: windowState(w),
    createdAt: (w as unknown as { createdAt: Date }).createdAt,
  };
}

const asDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

type Parsed =
  | { ok: true; fields: { name?: string; startsAt?: Date; endsAt?: Date; apiConfigIds?: Types.ObjectId[] } }
  | { ok: false; message: string };

/** The fields of a request, checked one by one. Only the fields that were sent are returned. */
async function parseFields(userId: string, body: any): Promise<Parsed> {
  const fields: Extract<Parsed, { ok: true }>['fields'] = {};
  if (body?.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 1 || name.length > 80) return { ok: false, message: 'The name must be 1-80 characters' };
    fields.name = name;
  }
  for (const key of ['startsAt', 'endsAt'] as const) {
    if (body?.[key] === undefined) continue;
    const date = asDate(body[key]);
    if (!date) return { ok: false, message: `${key} must be a date and time such as 2026-12-20T02:00:00Z` };
    fields[key] = date;
  }
  if (body?.apiConfigIds !== undefined) {
    const input = body.apiConfigIds;
    if (!Array.isArray(input) || input.length > 100 || !input.every((id) => typeof id === 'string' && Types.ObjectId.isValid(id))) {
      return { ok: false, message: 'apiConfigIds must be a list of monitor ids, or empty for all monitors' };
    }
    const ids = [...new Set(input as string[])].map((id) => new Types.ObjectId(id));
    if ((await ApiConfigModel.countDocuments({ _id: { $in: ids }, userId })) !== ids.length) {
      return { ok: false, message: 'apiConfigIds has a monitor that does not exist' };
    }
    fields.apiConfigIds = ids;
  }
  return { ok: true, fields };
}

/** Checks the start and end together, as they will be stored. */
function checkTimes(startsAt: Date, endsAt: Date, now = new Date()): string | null {
  if (endsAt.getTime() <= startsAt.getTime()) return 'endsAt must be after startsAt';
  if (endsAt.getTime() <= now.getTime()) return 'The window must end in the future';
  if (endsAt.getTime() - startsAt.getTime() > MAX_MAINTENANCE_MS) return 'A window can last at most 7 days';
  return null;
}

/** GET /api/maintenance: the account's windows, soonest first, with their state (upcoming, active, ended). */
export async function listWindows(req: Request, res: Response) {
  const windows = await MaintenanceWindowModel.find({ userId: req.auth!.userId }).sort({ startsAt: -1 });
  res.json(windows.map(serialize));
}

/** POST /api/maintenance. `startsAt` defaults to now. */
export async function createWindow(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const parsed = await parseFields(userId, req.body);
  if (!parsed.ok) return res.status(400).json({ message: parsed.message });
  const { name, startsAt = new Date(), endsAt, apiConfigIds = [] } = parsed.fields;
  if (!name) return res.status(400).json({ message: 'The name must be 1-80 characters' });
  if (!endsAt) return res.status(400).json({ message: 'endsAt is required' });
  const problem = checkTimes(startsAt, endsAt);
  if (problem) return res.status(400).json({ message: problem });

  const open = await MaintenanceWindowModel.countDocuments({ userId, endsAt: { $gt: new Date() } });
  if (open >= MAX_MAINTENANCE_WINDOWS_PER_USER) {
    return res.status(403).json({ message: `You can have at most ${MAX_MAINTENANCE_WINDOWS_PER_USER} upcoming or active windows` });
  }
  const window = await MaintenanceWindowModel.create({
    userId, name, startsAt, endsAt, apiConfigIds, expireAt: new Date(endsAt.getTime() + KEEP_ENDED_MS),
  });
  res.status(201).json(serialize(window));
}

/** PUT /api/maintenance/:id: changes the fields that are sent, for example to end a window early or to extend it. */
export async function updateWindow(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const id = String(req.params.id);
  const window = Types.ObjectId.isValid(id) ? await MaintenanceWindowModel.findOne({ _id: id, userId }) : null;
  if (!window) return res.status(404).json({ message: 'Maintenance window not found' });
  if (windowState(window) === 'ended') return res.status(400).json({ message: 'This window has ended. Create a new one.' });

  const parsed = await parseFields(userId, req.body);
  if (!parsed.ok) return res.status(400).json({ message: parsed.message });
  const next = {
    name: parsed.fields.name ?? window.name,
    startsAt: parsed.fields.startsAt ?? window.startsAt,
    endsAt: parsed.fields.endsAt ?? window.endsAt,
    apiConfigIds: parsed.fields.apiConfigIds ?? window.apiConfigIds,
  };
  const problem = checkTimes(next.startsAt, next.endsAt);
  if (problem) return res.status(400).json({ message: problem });

  window.set({ ...next, expireAt: new Date(next.endsAt.getTime() + KEEP_ENDED_MS) });
  await window.save();
  res.json(serialize(window));
}

/** DELETE /api/maintenance/:id: cancels a window. Alerts held back by it are sent at once. */
export async function deleteWindow(req: Request, res: Response) {
  const id = String(req.params.id);
  const deleted = Types.ObjectId.isValid(id)
    ? await MaintenanceWindowModel.findOneAndDelete({ _id: id, userId: req.auth!.userId })
    : null;
  if (!deleted) return res.status(404).json({ message: 'Maintenance window not found' });
  res.json({ message: 'Deleted', id });
}
