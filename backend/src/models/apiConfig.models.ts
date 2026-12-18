import { Schema, model } from 'mongoose';
import { isValidUrl } from '../utils/validator.js';

export const INTERVALS_MIN = [1, 5, 15, 30];
export const DEFAULT_INTERVAL_MIN = 5;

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
