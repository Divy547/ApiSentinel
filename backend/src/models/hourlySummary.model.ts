import { Schema, model } from 'mongoose';

/** Upper edges, in ms, of the response-time histogram. One more bucket holds everything slower. */
export const RESPONSE_EDGES_MS = [50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000] as const;
export const SUMMARY_RETENTION_DAYS = 90;

// What one monitor did during one UTC hour, worked out from its raw check logs. The raw logs
// are deleted after a week; these stay for 90 days and are what every chart reads.
const HourlySummarySchema = new Schema({
  apiConfigId: { type: Schema.Types.ObjectId, ref: 'ApiConfig', required: true },
  // Start of the hour (UTC)
  hour: { type: Date, required: true },
  checks: { type: Number, required: true },
  // Checks that came back down (no answer, 5xx, or a failed rule)
  failures: { type: Number, required: true },
  // Checks that got an answer at all. Response times only mean something for these:
  // a timeout would otherwise count as a 10-second response.
  answered: { type: Number, required: true },
  sumResponseMs: { type: Number, required: true },
  maxResponseMs: { type: Number, required: true },
  // Exact 95th percentile of this hour. Longer ranges are combined from `buckets` instead,
  // because percentiles cannot be averaged.
  p95ResponseMs: { type: Number, required: true },
  buckets: { type: [Number], required: true },
});

HourlySummarySchema.index({ apiConfigId: 1, hour: 1 }, { unique: true });
HourlySummarySchema.index({ hour: 1 }, { expireAfterSeconds: SUMMARY_RETENTION_DAYS * 24 * 60 * 60 });

export const HourlySummaryModel = model('HourlySummary', HourlySummarySchema);
