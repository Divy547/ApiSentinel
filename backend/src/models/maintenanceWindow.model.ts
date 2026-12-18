import { Schema, model } from 'mongoose';

export const MAX_MAINTENANCE_WINDOWS_PER_USER = 20;
export const MAX_MAINTENANCE_MS = 7 * 24 * 60 * 60 * 1000;
/** How long an ended window stays in the list before the database removes it. */
export const KEEP_ENDED_MS = 30 * 24 * 60 * 60 * 1000;

// A planned period in which "down" alerts are held back. Checks keep running and incidents still open
// (the history stays honest); only the alerts wait, and are sent after the window if the outage goes on.
const MaintenanceWindowSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    // Empty = every monitor of the account, including ones added later.
    apiConfigIds: { type: [Schema.Types.ObjectId], default: [] },
    // endsAt plus KEEP_ENDED_MS. MongoDB removes the document then.
    expireAt: { type: Date, required: true },
  },
  { timestamps: true }
);

MaintenanceWindowSchema.index({ userId: 1, endsAt: -1 });
MaintenanceWindowSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

export const MaintenanceWindowModel = model('MaintenanceWindow', MaintenanceWindowSchema);
