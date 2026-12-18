import { Schema, model } from 'mongoose';

// A single document (`_id: 'hourly'`) that records how far the summaries have been built.
const RollupStateSchema = new Schema({
  _id: { type: String },
  // Every hour before this has been summarised after it ended.
  completedThrough: { type: Date, required: true },
  // Set once the first full pass over all existing logs has finished. Raw log expiry
  // refuses to start before that, so no log is deleted before it was counted.
  backfilledAt: { type: Date },
  updatedAt: { type: Date, default: Date.now },
});

export const RollupStateModel = model('RollupState', RollupStateSchema);
export const ROLLUP_STATE_ID = 'hourly';
