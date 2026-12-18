import { Schema, model } from 'mongoose';
import { isValidUrl } from '../utils/validator.js';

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
    }
  },
  {
    timestamps: true
  }
);

export const ApiConfigModel = model('ApiConfig', ApiConfigSchema);
