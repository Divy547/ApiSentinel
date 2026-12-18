import { Schema, model } from 'mongoose';

export const INCIDENT_STATUSES = ['open', 'resolved'] as const;
// first_failure: the check that started the streak; opened: the threshold was reached;
// alert_sent: a notification went out; alert_failed: one could not be delivered;
// alert_held: the down alert waits for a maintenance window to end;
// recovered: the monitor answered well again.
export const INCIDENT_EVENT_TYPES = ['first_failure', 'opened', 'alert_sent', 'alert_failed', 'alert_held', 'recovered'] as const;

/** Events kept per incident. A long outage must not grow the document without limit. */
export const MAX_INCIDENT_EVENTS = 50;

const IncidentEventSchema = new Schema(
  {
    type: { type: String, enum: INCIDENT_EVENT_TYPES, required: true },
    at: { type: Date, required: true },
    message: { type: String, required: true },
  },
  { _id: false }
);

const IncidentSchema = new Schema({
  // Copied from the monitor, so incidents can be listed per account without a join.
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  apiConfigId: { type: Schema.Types.ObjectId, ref: 'ApiConfig', required: true },
  status: { type: String, enum: INCIDENT_STATUSES, default: 'open', required: true },
  // The first failed check of the streak that led here. `openedAt` is when it was confirmed.
  startedAt: { type: Date, required: true },
  openedAt: { type: Date, required: true },
  // The first good check after the outage.
  resolvedAt: { type: Date },
  // Why the first check failed, for example "HTTP 503" or "connect ECONNREFUSED".
  cause: { type: String, required: true },
  events: { type: [IncidentEventSchema], default: [] },
  // When the alerts for opening / recovering were handed to the notification queue. A sweeper
  // retries incidents where this is still missing, so a crash right after the incident was
  // saved cannot lose the alert.
  openAlertsQueuedAt: { type: Date },
  // Set while a maintenance window holds back the down alert: when that window was due to end. The sweeper
  // looks again then (or at once if the window is cancelled), and sends the alert if the outage goes on.
  openAlertsHeldUntil: { type: Date },
  resolveAlertsQueuedAt: { type: Date },
});

// The database, not the code, guarantees one open incident per monitor: a second worker
// trying to open one for the same monitor gets a duplicate key error.
IncidentSchema.index(
  { apiConfigId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } }
);
IncidentSchema.index({ userId: 1, startedAt: -1 });
IncidentSchema.index({ apiConfigId: 1, startedAt: -1 });

export const IncidentModel = model('Incident', IncidentSchema);
