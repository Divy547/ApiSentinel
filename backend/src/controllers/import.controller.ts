import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { DEFAULT_INTERVAL_MIN, INTERVALS_MIN, ApiConfigModel } from '../models/apiConfig.models.js';
import { maxMonitorsPerUser } from '../config/limits.js';
import { readEditable } from './apiConfig.controller.js';
import { syncMonitorSchedule } from '../services/scheduler.service.js';
import { ImportError, parseImport } from '../services/monitorImport.js';
import type { Candidate, Skipped } from '../services/monitorImport.js';
import { isValidUrl } from '../utils/validator.js';

const IMPORT_FORMATS = ['auto', 'postman', 'openapi'];

/** The same request, written the same way, whatever order its query parameters came in. */
const identity = (method: string, url: string, query: Record<string, string> | null | undefined) =>
  `${method} ${url}?${new URLSearchParams(Object.entries(query ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))).toString()}`;

/**
 * POST /api/configs/import: creates monitors from a Postman collection (v2) or an OpenAPI 3 / Swagger 2
 * file, sent as text or as a JSON object in `source`. With `dryRun: true` nothing is created and the answer
 * lists what would be. Anything that cannot become a monitor is listed in `skipped` with the reason.
 */
export async function importMonitors(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};

  const format = body.format ?? 'auto';
  if (typeof format !== 'string' || !IMPORT_FORMATS.includes(format)) {
    return res.status(400).json({ message: `format must be one of: ${IMPORT_FORMATS.join(', ')}` });
  }
  const intervalMin = body.intervalMin ?? DEFAULT_INTERVAL_MIN;
  if (typeof intervalMin !== 'number' || !INTERVALS_MIN.includes(intervalMin)) {
    return res.status(400).json({ message: `intervalMin must be one of: ${INTERVALS_MIN.join(', ')}` });
  }
  for (const flag of ['dryRun', 'includeUnsafeMethods'] as const) {
    if (body[flag] !== undefined && typeof body[flag] !== 'boolean') return res.status(400).json({ message: `${flag} must be true or false` });
  }
  const baseUrl = body.baseUrl;
  if (baseUrl !== undefined && (typeof baseUrl !== 'string' || !isValidUrl(baseUrl.trim()))) {
    return res.status(400).json({ message: 'baseUrl must start with http:// or https://' });
  }

  let parsed;
  try {
    parsed = parseImport(body.source, format, {
      includeUnsafeMethods: body.includeUnsafeMethods === true,
      baseUrl: typeof baseUrl === 'string' ? baseUrl.trim() : undefined,
    });
  } catch (err) {
    if (err instanceof ImportError) return res.status(400).json({ message: err.message });
    throw err;
  }

  const skipped: Skipped[] = [...parsed.skipped];
  const existing = await ApiConfigModel.find({ userId }).select('method url queryParams').lean();
  const known = new Set(existing.map((c) => identity(c.method, c.url, c.queryParams as Record<string, string>)));
  const room = Math.max(0, maxMonitorsPerUser() - existing.length);

  const chosen: Candidate[] = [];
  for (const candidate of parsed.candidates) {
    const key = identity(candidate.method, candidate.url, candidate.queryParams);
    if (known.has(key)) {
      skipped.push({ name: candidate.name, reason: 'You already have a monitor for this request' });
    } else if (chosen.length >= room) {
      skipped.push({ name: candidate.name, reason: `The limit of ${maxMonitorsPerUser()} monitors is reached` });
    } else {
      known.add(key);
      chosen.push(candidate);
    }
  }

  const dryRun = body.dryRun === true;
  const monitors: Array<{ id?: string; name: string; method: string; url: string }> = [];
  for (const candidate of chosen) {
    const preview = { name: candidate.name, method: candidate.method, url: candidate.url };
    if (dryRun) {
      monitors.push(preview);
      continue;
    }
    const _id = new Types.ObjectId();
    const editable = readEditable({ ...candidate, intervalMin }, String(_id));
    if (!editable.ok) {
      skipped.push({ name: candidate.name, reason: editable.message });
      continue;
    }
    try {
      const config = await ApiConfigModel.create({ ...editable.fields, _id, userId });
      await syncMonitorSchedule(config);
      monitors.push({ id: String(_id), ...preview });
    } catch (err: any) {
      if (err?.name !== 'ValidationError') throw err;
      skipped.push({ name: candidate.name, reason: err.message });
    }
  }

  res.status(dryRun ? 200 : 201).json({ format: parsed.format, dryRun, monitors, skipped, warnings: parsed.warnings });
}
