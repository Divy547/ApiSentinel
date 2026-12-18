import { Schema, model } from 'mongoose';
import { CHANNEL_TYPES } from './alertChannel.model.js';

export const DELIVERY_KINDS = ['incident_opened', 'incident_resolved', 'test_alert', 'ssl_expiring', 'verify_email', 'password_reset'] as const;
export type DeliveryKind = (typeof DELIVERY_KINDS)[number];
/** Kinds that count against an account's daily alert email limit. */
export const ALERT_KINDS: DeliveryKind[] = ['incident_opened', 'incident_resolved', 'test_alert', 'ssl_expiring'];
export const DELIVERY_STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

// One document per message to send. MongoDB is the source of truth: Redis only holds the
// jobs that carry out the delivery, so a Redis wipe loses nothing (the sweeper re-queues).
const DeliverySchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: DELIVERY_KINDS, required: true },
  channelId: { type: Schema.Types.ObjectId, ref: 'AlertChannel' },
  // Copied from the channel, so the history still reads right after the channel is deleted.
  channelType: { type: String, enum: CHANNEL_TYPES, required: true },
  channelName: { type: String, required: true },
  incidentId: { type: Schema.Types.ObjectId, ref: 'Incident' },
  apiConfigId: { type: Schema.Types.ObjectId, ref: 'ApiConfig' },
  // ssl_expiring only: the expiry date of the certificate the warning is about.
  certExpiresAt: { type: Date },
  status: { type: String, enum: DELIVERY_STATUSES, default: 'pending', required: true },
  attempts: { type: Number, default: 0 },
  // Why the last attempt failed, or why the delivery was skipped.
  lastError: { type: String },
  // Verification and reset emails: the link token, encrypted. Removed once the email is sent.
  payload: { type: String },
  createdAt: { type: Date, default: Date.now },
  sentAt: { type: Date },
});

// "Sent once each": an incident has at most one alert of each kind per channel.
DeliverySchema.index(
  { incidentId: 1, kind: 1, channelId: 1 },
  { unique: true, partialFilterExpression: { incidentId: { $type: 'objectId' } } }
);
DeliverySchema.index({ status: 1, createdAt: 1 });
DeliverySchema.index({ userId: 1, createdAt: -1 });
// Delivery records are history for the last 30 days, not a permanent log.
DeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const DeliveryModel = model('Delivery', DeliverySchema);
