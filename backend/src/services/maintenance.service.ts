import type { Types } from 'mongoose';
import { MaintenanceWindowModel } from '../models/maintenanceWindow.model.js';

/** The window, if any, that covers this monitor right now. When several do, the one that ends last. */
export async function activeWindowFor(userId: Types.ObjectId | string, apiConfigId: Types.ObjectId | string, now = new Date()) {
  return MaintenanceWindowModel.findOne({
    userId,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
    $or: [{ apiConfigIds: { $size: 0 } }, { apiConfigIds: apiConfigId }],
  })
    .sort({ endsAt: -1 })
    .lean();
}

export type WindowState = 'upcoming' | 'active' | 'ended';

export function windowState(w: { startsAt: Date; endsAt: Date }, now = new Date()): WindowState {
  if (w.endsAt.getTime() <= now.getTime()) return 'ended';
  return w.startsAt.getTime() <= now.getTime() ? 'active' : 'upcoming';
}
