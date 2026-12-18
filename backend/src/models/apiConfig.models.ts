import { Schema, model } from 'mongoose';
import { isValidUrl } from '../utils/validator.js';

export const INTERVALS_MIN = [1, 5, 15, 30];
export const DEFAULT_INTERVAL_MIN = 5;

// Incident thresholds: how many checks in a row open an incident, and close it again.
export const DEFAULT_FAILURES_TO_OPEN = 3;
export const DEFAULT_SUCCESSES_TO_CLOSE = 2;
export const MAX_INCIDENT_THRESHOLD = 10;

const thresholdField = (defaultValue: number) => ({
  type: Number,
  default: defaultValue,
  min: 1,
  max: MAX_INCIDENT_THRESHOLD,
  validate: { validator: Number.isInteger, message: '{PATH} must be a whole number' },
});

const ApiConfigSchema = new Schema(
  {
    // The account that owns this monitor. Every query must filter on it.
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    method: {
      type: String,
      enum: ['GET', 'POST', 'PUT', 'DELETE'],
      required: true
    },
    url: {
      type: String,
      required: true,
      validate: { validator: isValidUrl, message: 'URL must start with http:// or https://' }
    },
    headers: {
      type: Map,
      of: String,
      default: {}
    },
    queryParams: {
      type: Map,
      of: String,
      default: {}
    },
    body: {
      type: Schema.Types.Mixed
    },
    timeOutMs: {
      type: Number,
      default: 10000
    },
    // What a good answer looks like beyond "some answer". Validated by validation/rules.ts.
    rules: {
      type: new Schema(
        {
          expectedStatus: { type: [Number], default: undefined },
          maxResponseTimeMs: { type: Number },
          bodyContains: { type: String },
          json: {
            type: [new Schema(
              {
                path: { type: String, required: true },
                mode: { type: String, enum: ['exists', 'equals'], required: true },
                value: { type: Schema.Types.Mixed },
              },
              { _id: false }
            )],
            default: undefined,
          },
        },
        { _id: false }
      ),
    },
    // Minutes between checks.
    intervalMin: {
      type: Number,
      enum: INTERVALS_MIN,
      default: DEFAULT_INTERVAL_MIN
    },
    // Consecutive failed checks that open an incident, and good ones that close it.
    failuresToOpen: thresholdField(DEFAULT_FAILURES_TO_OPEN),
    successesToClose: thresholdField(DEFAULT_SUCCESSES_TO_CLOSE),
    // Alerts for this monitor. By default every enabled channel of the account gets them;
    // `alertChannelIds`, when set, narrows that to the listed channels.
    alertsEnabled: { type: Boolean, default: true },
    alertChannelIds: { type: [Schema.Types.ObjectId], default: undefined },
    // Warn before the HTTPS certificate expires (see certificate.service.ts). The expiry date is read
    // from the connection on each check; sslWarnedLevel remembers which warning was sent for it.
    sslWarnings: { type: Boolean, default: true },
    sslExpiresAt: { type: Date },
    sslWarnedLevel: { type: Number },
    // A paused monitor keeps its history but is not checked.
    paused: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

export const ApiConfigModel = model('ApiConfig', ApiConfigSchema);
