import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { IncidentModel, INCIDENT_STATUSES } from '../models/incident.model.js';
import { DeliveryModel } from '../models/delivery.model.js';
import { serializeDelivery } from './alert.controller.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
/** Checks shown on the detail page. An outage of days must not return thousands of rows. */
const MAX_CHECKS = 200;

interface IncidentDoc {
  _id: Types.ObjectId;
  apiConfigId: Types.ObjectId;
  status: string;
  startedAt: Date;
  openedAt: Date;
  resolvedAt?: Date | null;
  cause: string;
  events?: { type: string; at: Date; message: string }[];
}

function serialize(incident: IncidentDoc, monitor?: { name: string; url: string }) {
  const end = incident.resolvedAt ?? new Date();
  return {
    id: String(incident._id),
    apiConfigId: String(incident.apiConfigId),
    monitorName: monitor?.name ?? null,
    monitorUrl: monitor?.url ?? null,
    status: incident.status,
    startedAt: incident.startedAt,
    openedAt: incident.openedAt,
    resolvedAt: incident.resolvedAt ?? null,
    // How long the monitor has been (or was) failing
    durationMs: Math.max(0, end.getTime() - incident.startedAt.getTime()),
    cause: incident.cause,
  };
}

/** GET /api/incidents?status=open|resolved&apiConfigId=...&limit=50, newest first. */
export async function listIncidents(req: Request, res: Response) {
  const { status, apiConfigId, limit } = req.query;
  const filter: Record<string, unknown> = { userId: new Types.ObjectId(req.auth!.userId) };

  if (status !== undefined) {
    if (typeof status !== 'string' || !(INCIDENT_STATUSES as readonly string[]).includes(status)) {
      return res.status(400).json({ message: `status must be one of: ${INCIDENT_STATUSES.join(', ')}` });
    }
    filter.status = status;
  }
  if (apiConfigId !== undefined) {
    if (typeof apiConfigId !== 'string' || !Types.ObjectId.isValid(apiConfigId)) {
      return res.status(400).json({ message: 'apiConfigId is not valid' });
    }
    filter.apiConfigId = new Types.ObjectId(apiConfigId);
  }

  const parsed = Math.trunc(Number(limit));
  const safeLimit = parsed > 0 ? Math.min(parsed, MAX_LIMIT) : DEFAULT_LIMIT;

  const incidents = await IncidentModel.find(filter, { events: 0 })
    .sort({ startedAt: -1, _id: -1 })
    .limit(safeLimit)
    .lean<IncidentDoc[]>();

  const monitors = await ApiConfigModel.find({ _id: { $in: incidents.map((i) => i.apiConfigId) } })
    .select('name url')
    .lean();
  const byId = new Map(monitors.map((m) => [String(m._id), m]));

  res.json(incidents.map((i) => serialize(i, byId.get(String(i.apiConfigId)))));
}

/** GET /api/incidents/:id: the incident, its timeline and the checks made during it. */
export async function getIncident(req: Request, res: Response) {
  const id = req.params.id;
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
    return res.status(404).json({ message: 'Incident not found' });
  }
  // Another account's incident is indistinguishable from one that does not exist.
  const incident = await IncidentModel.findOne({ _id: id, userId: req.auth!.userId }).lean<IncidentDoc>();
  if (!incident) return res.status(404).json({ message: 'Incident not found' });

  const monitor = await ApiConfigModel.findById(incident.apiConfigId).select('name url').lean();

  const window = {
    apiConfigId: incident.apiConfigId,
    checkedAt: { $gte: incident.startedAt, ...(incident.resolvedAt ? { $lte: incident.resolvedAt } : {}) },
  };
  const [checks, failedChecks, totalChecks, deliveries] = await Promise.all([
    ApiMonitorLogModel.find(window, { apiConfigId: 0, slot: 0 }).sort({ checkedAt: -1 }).limit(MAX_CHECKS).lean(),
    ApiMonitorLogModel.countDocuments({ ...window, isUp: false }),
    ApiMonitorLogModel.countDocuments(window),
    DeliveryModel.find({ incidentId: incident._id, userId: req.auth!.userId }, { payload: 0 }).sort({ createdAt: 1, _id: 1 }).lean(),
  ]);

  res.json({
    ...serialize(incident, monitor ?? undefined),
    events: [...(incident.events ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime()),
    failedChecks,
    totalChecks,
    checks,
    // What was sent about this incident, and what became of each message
    alerts: deliveries.map(serializeDelivery),
  });
}
