import { Schema, model } from 'mongoose';

export const MAX_STATUS_PAGE_MONITORS = 10;

const StatusPageMonitorSchema = new Schema(
  {
    apiConfigId: { type: Schema.Types.ObjectId, ref: 'ApiConfig', required: true },
    // What visitors see instead of the monitor's own name, which may say too much ("prod-db-eu-internal").
    displayName: { type: String, trim: true, maxlength: 60 },
  },
  { _id: false }
);

// One public page per account. Visitors see the title, the display names and each monitor's status
// and uptime: nothing else of the monitors leaves the account (see statusPage.service.ts).
const StatusPageSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    // The address: /status/<slug>
    slug: { type: String, required: true, unique: true, lowercase: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    // false = unpublished: the address answers 404 as if the page did not exist.
    enabled: { type: Boolean, default: true },
    monitors: { type: [StatusPageMonitorSchema], default: [] },
  },
  { timestamps: true }
);

export const StatusPageModel = model('StatusPage', StatusPageSchema);
