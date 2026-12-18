import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { HourlySummaryModel } from '../models/hourlySummary.model.js';
import { IncidentModel } from '../models/incident.model.js';
import { StatusPageModel } from '../models/statusPage.model.js';

export const STATUS_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PUBLIC_INCIDENTS = 20;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 500;

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export type MonitorState = 'operational' | 'outage' | 'unknown';
export type OverallState = 'operational' | 'partial_outage' | 'outage' | 'unknown';

/**
 * Everything a visitor of a public status page can learn. This type is the whole privacy
 * contract: it holds names, states, percentages and times, and never a URL, header, body,
 * error text, check count, id or account detail. Add a field here only after asking whether
 * the owner would paste it on a billboard.
 */
export interface PublicStatus {
  title: string;
  overall: OverallState;
  generatedAt: string;
  monitors: Array<{
    name: string;
    state: MonitorState;
    /** Share of checks that were up over the last 90 days, percent with 2 decimals; null with no data. */
    uptimePct: number | null;
    /** One entry per UTC day, oldest first, ending today: percent up, or null when nothing was checked. */
    days: Array<{ date: string; uptimePct: number | null }>;
  }>;
  incidents: Array<{
    monitor: string;
    status: 'open' | 'resolved';
    startedAt: string;
    resolvedAt: string | null;
  }>;
}

const pct = (checks: number, failures: number): number | null =>
  checks ? Math.round(((checks - failures) / checks) * 10_000) / 100 : null;

const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function overallOf(states: MonitorState[]): OverallState {
  const known = states.filter((s) => s !== 'unknown');
  if (known.length === 0) return 'unknown';
  const down = known.filter((s) => s === 'outage').length;
  if (down === 0) return 'operational';
  return down === known.length ? 'outage' : 'partial_outage';
}

/** Works out the public view of one page from the database. Not cached: see getPublicStatus. */
export async function buildPublicStatus(
  page: { userId: Types.ObjectId | string; title: string; monitors: ReadonlyArray<{ apiConfigId: Types.ObjectId | string; displayName?: string | null }> },
  now = new Date()
): Promise<PublicStatus> {
  // Only monitors the page owner still owns: a stale or tampered entry never shows another account's monitor.
  const configs = await ApiConfigModel.find({
    _id: { $in: page.monitors.map((m) => m.apiConfigId) },
    userId: page.userId,
  })
    .select('name intervalMin paused')
    .lean();
  const byId = new Map(configs.map((c) => [String(c._id), c]));
  const shown = page.monitors.filter((m) => byId.has(String(m.apiConfigId)));
  const ids = shown.map((m) => m.apiConfigId);

  const firstDay = Math.floor(now.getTime() / DAY_MS) * DAY_MS - (STATUS_DAYS - 1) * DAY_MS;
  const [summaries, openIncidents, latestLogs, incidents] = await Promise.all([
    HourlySummaryModel.find({ apiConfigId: { $in: ids }, hour: { $gte: new Date(firstDay) } })
      .select('apiConfigId hour checks failures')
      .lean(),
    IncidentModel.find({ apiConfigId: { $in: ids }, status: 'open' }).select('apiConfigId').lean(),
    Promise.all(
      ids.map((id) =>
        ApiMonitorLogModel.findOne({ apiConfigId: id }).sort({ checkedAt: -1, _id: -1 }).select('checkedAt').lean()
      )
    ),
    IncidentModel.find({ apiConfigId: { $in: ids }, startedAt: { $gte: new Date(firstDay) } })
      .sort({ startedAt: -1 })
      .limit(MAX_PUBLIC_INCIDENTS)
      .select('apiConfigId status startedAt resolvedAt')
      .lean(),
  ]);

  const perDay = new Map<string, { checks: number; failures: number }>();
  for (const s of summaries) {
    const key = `${s.apiConfigId}|${dayKey(s.hour.getTime())}`;
    const day = perDay.get(key) ?? { checks: 0, failures: 0 };
    day.checks += s.checks;
    day.failures += s.failures;
    perDay.set(key, day);
  }
  const open = new Set(openIncidents.map((i) => String(i.apiConfigId)));
  const displayName = (id: Types.ObjectId | string) => {
    const entry = shown.find((m) => String(m.apiConfigId) === String(id));
    return entry?.displayName || byId.get(String(id))?.name || 'Service';
  };

  const monitors = shown.map((entry, index) => {
    const id = String(entry.apiConfigId);
    const config = byId.get(id)!;
    const last = latestLogs[index];
    // A monitor that is paused, or has not been checked for a while (worker down), says "unknown" rather than a stale "operational".
    const staleMs = Math.max(15, config.intervalMin * 3 + 2) * 60_000;
    const fresh = Boolean(last) && !config.paused && now.getTime() - last!.checkedAt.getTime() <= staleMs;
    const state: MonitorState = open.has(id) ? 'outage' : fresh ? 'operational' : 'unknown';

    let checks = 0;
    let failures = 0;
    const days = Array.from({ length: STATUS_DAYS }, (_, i) => {
      const date = dayKey(firstDay + i * DAY_MS);
      const day = perDay.get(`${id}|${date}`);
      if (day) {
        checks += day.checks;
        failures += day.failures;
      }
      return { date, uptimePct: day ? pct(day.checks, day.failures) : null };
    });
    return { name: displayName(id), state, uptimePct: pct(checks, failures), days };
  });

  return {
    title: page.title,
    overall: overallOf(monitors.map((m) => m.state)),
    generatedAt: now.toISOString(),
    monitors,
    incidents: incidents.map((i) => ({
      monitor: displayName(i.apiConfigId),
      status: i.status,
      startedAt: i.startedAt.toISOString(),
      resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
    })),
  };
}

// A visitor-facing page can be requested far more often than it changes, so each address is
// worked out at most once per CACHE_TTL_MS in this process. A missing page is cached too, so
// guessing addresses does not turn into database queries.
const cache = new Map<string, { at: number; value: PublicStatus | null }>();

export function clearStatusCache(slug?: string) {
  if (slug) cache.delete(slug);
  else cache.clear();
}

export async function getPublicStatus(slug: string, now = new Date()): Promise<PublicStatus | null> {
  const hit = cache.get(slug);
  if (hit && now.getTime() - hit.at < CACHE_TTL_MS) return hit.value;

  const page = await StatusPageModel.findOne({ slug, enabled: true }).lean();
  const value = page ? await buildPublicStatus(page, now) : null;

  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Drop the oldest entry (Map keeps insertion order).
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.delete(slug);
  cache.set(slug, { at: now.getTime(), value });
  return value;
}

export const CACHE_SECONDS = CACHE_TTL_MS / 1000;

const BADGE_COLORS: Record<OverallState, string> = {
  operational: '#2ea44f',
  partial_outage: '#d29922',
  outage: '#cf222e',
  unknown: '#8b949e',
};
const BADGE_LABELS: Record<OverallState, string> = {
  operational: 'operational',
  partial_outage: 'partial outage',
  outage: 'outage',
  unknown: 'unknown',
};

/** A small "status | operational" badge, drawn without fonts or scripts so it works inside an <img>. */
export function renderBadge(state: OverallState): string {
  const label = 'status';
  const value = BADGE_LABELS[state];
  const w1 = 6 + label.length * 6.5 + 6;
  const w2 = 6 + value.length * 6.5 + 6;
  const total = w1 + w2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${label}: ${value}">
<rect width="${w1}" height="20" fill="#555"/><rect x="${w1}" width="${w2}" height="20" fill="${BADGE_COLORS[state]}"/>
<g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">
<text x="${w1 / 2}" y="14">${label}</text><text x="${w1 + w2 / 2}" y="14">${value}</text></g></svg>`;
}
