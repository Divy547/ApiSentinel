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
    // Which response rules failed, with what was expected and what was seen (values are
    // shortened). The response body itself is never stored.
    failures: {
        type: [new Schema({
            rule: { type: String, required: true },
            expected: { type: String, required: true },
            actual: { type: String, required: true },
            message: { type: String, required: true },
        }, { _id: false })],
        default: undefined,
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

// Serves the per-API log list (newest first, with _id to order equal times and to page by
// cursor), the latest-status lookup, and the hourly summaries
ApiMonitorLogSchema.index({ apiConfigId: 1, checkedAt: -1, _id: -1 });

ApiMonitorLogSchema.index(
    { apiConfigId: 1, slot: 1 },
    { unique: true, partialFilterExpression: { slot: { $type: 'date' } } }
);

export const ApiMonitorLogModel = model('ApiMonitorLog', ApiMonitorLogSchema);
