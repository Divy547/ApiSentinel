import { Schema, model, Types } from "mongoose";

const ApiMonitorLogSchema = new Schema({
    apiConfigId: {
        type: Types.ObjectId,
        ref: 'ApiConfig',
        required: true
    },
    isUp:{
        type: Boolean,
        required: true
    },
    statusCode: {
        type: Number,
    },
    responseTime: {
        type: Number,
        required: true
    },
    error: {
        type: String,
    },
    checkedAt: {
        type: Date,
        default: Date.now
    },
    // The scheduled time this check was for. Together with apiConfigId it is unique, so a
    // slot is never recorded twice even if two workers or a retry both run it.
    slot: {
        type: Date
    }
})

// Serves both the per-API log list and the latest-status lookup
ApiMonitorLogSchema.index({ apiConfigId: 1, checkedAt: -1 });

ApiMonitorLogSchema.index(
    { apiConfigId: 1, slot: 1 },
    { unique: true, partialFilterExpression: { slot: { $type: 'date' } } }
);

export const ApiMonitorLogModel = model('ApiMonitorLog', ApiMonitorLogSchema);
