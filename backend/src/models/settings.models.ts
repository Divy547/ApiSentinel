import { Schema, model } from "mongoose";

const SettingsSchema = new Schema(
  {
    // One settings document per account.
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    slowThresholdMs: { type: Number, default: 2000, min: 100 },
    uiRefreshSec: { type: Number, default: 30, min: 5 },
  },
  { timestamps: true }
);

export const SettingsModel = model("Settings", SettingsSchema);
