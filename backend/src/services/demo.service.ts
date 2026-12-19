import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { DEMO_EMAIL, DEMO_USER_ID, demoUrl } from '../config/demo.js';
import { AlertChannelModel } from '../models/alertChannel.model.js';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ApiMonitorLogModel } from '../models/apiMonitorLog.model.js';
import { DeliveryModel } from '../models/delivery.model.js';
import { HourlySummaryModel } from '../models/hourlySummary.model.js';
import { IncidentModel } from '../models/incident.model.js';
import { SessionModel } from '../models/session.model.js';
import { SettingsModel } from '../models/settings.models.js';
import { StatusPageModel } from '../models/statusPage.model.js';
import { UserModel } from '../models/user.model.js';
import { evaluateRules } from './checkRules.js';
import { DEMO_APIS, noise } from './demoApis.js';
import type { DemoApi } from './demoApis.js';
import { describeFailure, openedMessage, recoveredMessage } from './incident.service.js';
import { channelContext } from './notification.service.js';
import { hashPassword } from './password.service.js';
import { floorHour, HOUR_MS, summarizeHour } from './rollup.service.js';
import { encryptValue } from './secrets.service.js';

const MIN_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;
/** How far back the sample history goes, and how long the demo's incidents are kept. */
export const DEMO_HISTORY_DAYS = 30;
/** Raw logs are only made for the last days: the summaries cover the rest. */
const DEMO_LOG_DAYS = 3;
const FAILURES_TO_OPEN = 3;
const SUCCESSES_TO_CLOSE = 2;
const CHANNEL_NAME = 'Team webhook';

const userId = new Types.ObjectId(DEMO_USER_ID);
// Fixed ids, so setting the demo up again after a crash halfway replaces the same documents.
const monitorId = (api: DemoApi) => new Types.ObjectId(`de00000000000000000001${(DEMO_APIS.indexOf(api) + 1).toString(16).padStart(2, '0')}`);
const webhookId = new Types.ObjectId('de0000000000000000000201');
const targetOf = (api: DemoApi, base: string) => `${base}/api/demo/apis/${api.key}`;

/** The checks this API would have had between two moments, as the worker would have stored them. */
function pastChecks(api: DemoApi, from: number, to: number) {
  const step = api.intervalMin * MIN_MS;
  const checks = [];
  for (let at = Math.ceil(from / step) * step; at < to; at += step) {
    const answer = api.answer(at);
    const responseTime = answer.delayMs + 25 + Math.round(noise(`${api.key}:network`, at / MIN_MS) * 40);
    const { passed, failures } = evaluateRules(
      { statusCode: answer.status, responseTime, rawBody: JSON.stringify(answer.body), bodyTruncated: false },
      api.rules
    );
    checks.push({
      apiConfigId: monitorId(api),
      isUp: passed,
      statusCode: answer.status,
      responseTime,
      error: failures[0]?.message,
      failures: failures.length ? failures : undefined,
      checkedAt: new Date(at),
    });
  }
  return checks;
}

type PastCheck = ReturnType<typeof pastChecks>[number];

/** The incidents those checks lead to, with the alerts that went out, by the same thresholds as live checks. */
function pastIncidents(api: DemoApi, checks: PastCheck[]) {
  const incidents: any[] = [];
  const deliveries: any[] = [];
  let open: any = null;
  let streak: PastCheck[] = [];

  const alert = (kind: 'incident_opened' | 'incident_resolved', at: Date) => {
    const sentAt = new Date(at.getTime() + 1000);
    open.events.push({ type: 'alert_sent', at: sentAt, message: `${CHANNEL_NAME}: ${kind === 'incident_opened' ? 'down' : 'recovery'} alert sent` });
    deliveries.push({
      userId, kind, channelId: webhookId, channelType: 'webhook', channelName: CHANNEL_NAME,
      incidentId: open._id, apiConfigId: monitorId(api), status: 'sent', attempts: 1, createdAt: at, sentAt,
    });
  };

  for (const check of checks) {
    // While nothing is open we count failures; while something is, good checks.
    streak = check.isUp === Boolean(open) ? [...streak, check] : [];
    const first = streak[0];
    if (!first) continue;
    if (!open && streak.length === FAILURES_TO_OPEN) {
      const cause = describeFailure(first);
      open = {
        _id: new Types.ObjectId(), userId, apiConfigId: monitorId(api), status: 'open',
        startedAt: first.checkedAt, openedAt: check.checkedAt, cause, openAlertsQueuedAt: check.checkedAt,
        events: [
          { type: 'first_failure', at: first.checkedAt, message: cause },
          { type: 'opened', at: check.checkedAt, message: openedMessage(FAILURES_TO_OPEN) },
        ],
      };
      incidents.push(open);
      alert('incident_opened', check.checkedAt);
      streak = [];
    } else if (open && streak.length === SUCCESSES_TO_CLOSE) {
      open.status = 'resolved';
      open.resolvedAt = first.checkedAt;
      open.resolveAlertsQueuedAt = check.checkedAt;
      open.events.push({ type: 'recovered', at: first.checkedAt, message: recoveredMessage(SUCCESSES_TO_CLOSE) });
      alert('incident_resolved', check.checkedAt);
      open = null;
      streak = [];
    }
  }
  return { incidents, deliveries };
}

function summaries(checks: PastCheck[]) {
  const hours = new Map<number, PastCheck[]>();
  for (const check of checks) {
    const hour = floorHour(check.checkedAt);
    hours.set(hour, [...(hours.get(hour) ?? []), check]);
  }
  return [...hours].map(([hour, list]) => ({ apiConfigId: list[0]!.apiConfigId, hour: new Date(hour), ...summarizeHour(list) }));
}

const webhookFields = (base: string) => ({
  target: encryptValue(`${base}/api/demo/hook`, channelContext(webhookId)),
  hint: `${new URL(base).host}/…`,
});

/** Deletes the demo account and everything it owns. Touches no other account. */
export async function removeDemo(): Promise<void> {
  const apiConfigId = { $in: DEMO_APIS.map(monitorId) };
  await UserModel.deleteOne({ _id: userId });
  await Promise.all([
    ApiMonitorLogModel.deleteMany({ apiConfigId }),
    HourlySummaryModel.deleteMany({ apiConfigId }),
    ApiConfigModel.deleteMany({ userId }),
    IncidentModel.deleteMany({ userId }),
    DeliveryModel.deleteMany({ userId }),
    AlertChannelModel.deleteMany({ userId }),
    SettingsModel.deleteMany({ userId }),
    StatusPageModel.deleteMany({ userId }),
    SessionModel.deleteMany({ userId }),
  ]);
}

async function createDemo(base: string, now: number): Promise<void> {
  await removeDemo(); // whatever an interrupted attempt left behind
  const from = now - DEMO_HISTORY_DAYS * DAY_MS;

  for (const api of DEMO_APIS) {
    const checks = pastChecks(api, from, now);
    const { incidents, deliveries } = pastIncidents(api, checks);
    await HourlySummaryModel.insertMany(summaries(checks));
    await ApiMonitorLogModel.insertMany(checks.filter((c) => c.checkedAt.getTime() >= floorHour(now - DEMO_LOG_DAYS * DAY_MS)));
    await IncidentModel.insertMany(incidents);
    await DeliveryModel.insertMany(deliveries);
  }
  await SettingsModel.create({ userId });
  // The email channel exists but is off: nothing is ever mailed for the demo.
  await AlertChannelModel.create({ userId, type: 'email', name: 'Email', enabled: false });
  await AlertChannelModel.create({ _id: webhookId, userId, type: 'webhook', name: CHANNEL_NAME, ...webhookFields(base) });
  await StatusPageModel.create({
    userId,
    slug: 'sample-shop',
    title: 'Sample shop',
    monitors: DEMO_APIS.filter((a) => a.publicName).map((a) => ({ apiConfigId: monitorId(a), displayName: a.publicName })),
  }).catch((err) => {
    if (err?.code !== 11000) throw err; // someone has that address: the demo does without a status page
  });
  for (const api of DEMO_APIS) {
    await ApiConfigModel.create({
      _id: monitorId(api), userId, name: api.name, method: 'GET', url: targetOf(api, base), rules: api.rules,
      intervalMin: api.intervalMin, failuresToOpen: FAILURES_TO_OPEN, successesToClose: SUCCESSES_TO_CLOSE,
    });
  }
  // The account comes last: until it exists there is no demo to open. Nobody knows this password.
  await UserModel.create({
    _id: userId, email: DEMO_EMAIL, name: 'Demo visitor', emailVerifiedAt: new Date(now),
    passwordHash: await hashPassword(randomBytes(32).toString('base64url')),
  });
}

/**
 * Makes sure the demo account exists and points at this server, and drops its old incidents. The worker
 * runs it at startup and once a day. `DEMO_URL=off` removes the demo; no address at all leaves it alone,
 * because another server on the same database may be running it.
 */
export async function maintainDemo(now = Date.now()): Promise<'off' | 'removed' | 'created' | 'kept'> {
  const base = demoUrl();
  const exists = await UserModel.exists({ _id: userId });
  if (!base) {
    if (process.env.DEMO_URL?.trim() !== 'off' || !exists) return 'off';
    await removeDemo();
    return 'removed';
  }
  if (!exists) {
    await createDemo(base, now);
    return 'created';
  }
  for (const api of DEMO_APIS) await ApiConfigModel.updateOne({ _id: monitorId(api), userId }, { $set: { url: targetOf(api, base) } });
  await AlertChannelModel.updateOne({ _id: webhookId, userId }, { $set: webhookFields(base) });
  await IncidentModel.deleteMany({ userId, status: 'resolved', startedAt: { $lt: new Date(now - DEMO_HISTORY_DAYS * DAY_MS) } });
  return 'kept';
}
