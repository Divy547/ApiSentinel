import type { Queue } from 'bullmq';
import { log } from '../utils/logger.js';
import { Types } from 'mongoose';
import { appUrl, maxAlertEmailsPerDay } from '../config/notifyConfig.js';
import { AlertChannelModel } from '../models/alertChannel.model.js';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { ALERT_KINDS, DeliveryModel } from '../models/delivery.model.js';
import type { DeliveryKind, DeliveryStatus } from '../models/delivery.model.js';
import { IncidentModel } from '../models/incident.model.js';
import { UserModel } from '../models/user.model.js';
import type { NotificationJobData } from '../queue/notificationQueue.js';
import { formatTime } from '../utils/format.js';
import { withTimeout } from '../utils/withTimeout.js';
import { discordPayload, emailFor, requestLine, slackPayload, webhookPayload } from './alertMessages.js';
import type { AlertContent } from './alertMessages.js';
import { passwordResetEmail, verificationEmail } from './authEmails.js';
import { DeliveryError, DeliverySkipped } from './deliveryError.js';
import { sendEmail } from './mail.service.js';
import { addIncidentEvent } from './incident.service.js';
import { activeWindowFor } from './maintenance.service.js';
import { decryptValue, encryptValue, SecretsError } from './secrets.service.js';
import { postJson, signPayload } from './webhookSender.js';

const REDIS_CALL_TIMEOUT_MS = 3000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A delivery that is still pending after this long is given up on. */
const GIVE_UP_AFTER_MS = 2 * 60 * 60 * 1000;
/** The sweeper only revives alerts for incidents this recent: an older alert would be news from the past. */
const SWEEP_WINDOW_MS = 6 * 60 * 60 * 1000;
const SWEEP_SETTLE_MS = 15_000;
const SWEEP_BATCH = 100;

export const channelContext = (channelId: unknown) => `alert-channel:${channelId}`;
const deliveryContext = (deliveryId: unknown) => `delivery:${deliveryId}`;

// ---------------------------------------------------------------- the queue

// The queue the controllers and the check worker add jobs to. Unset in tests that have no
// Redis: deliveries are still saved, and the sweeper or a test can run them.
let activeQueue: Queue<NotificationJobData> | null = null;

export function setActiveNotificationQueue(queue: Queue<NotificationJobData> | null) {
  activeQueue = queue;
}

/** Hands a delivery to the queue. A Redis problem is only logged: the sweeper queues it again. */
export async function enqueueDelivery(deliveryId: string): Promise<void> {
  if (!activeQueue) return;
  try {
    await withTimeout(
      // The job id is the delivery id, so adding the same delivery twice makes one job.
      activeQueue.add('deliver', { deliveryId }, { jobId: deliveryId }),
      REDIS_CALL_TIMEOUT_MS,
      'Redis did not answer in time'
    );
  } catch (err) {
    log.warn('Could not queue a notification; the sweeper will retry', { err });
  }
}

// ----------------------------------------------------------- choosing channels

/** The email channel sends to the account's own address, and every account has one. */
export async function ensureEmailChannel(userId: string | Types.ObjectId) {
  const find = () => AlertChannelModel.findOne({ userId, type: 'email' });
  const existing = await find();
  if (existing) return existing;
  try {
    return await AlertChannelModel.create({ userId, type: 'email', name: 'Email', enabled: true });
  } catch (err: any) {
    if (err?.code === 11000) return (await find())!; // created by a parallel request
    throw err;
  }
}

interface AlertSettings {
  alertsEnabled?: boolean | null;
  alertChannelIds?: Types.ObjectId[] | null;
}

/** The enabled channels a monitor's alerts go to: all of the account's, unless the monitor lists some. */
async function channelsFor(userId: string | Types.ObjectId, config: AlertSettings) {
  await ensureEmailChannel(userId);
  const filter: Record<string, unknown> = { userId, enabled: true };
  if (Array.isArray(config.alertChannelIds)) filter._id = { $in: config.alertChannelIds };
  return AlertChannelModel.find(filter).sort({ createdAt: 1 });
}

// ------------------------------------------------------------ making deliveries

interface NewAlertDelivery {
  userId: Types.ObjectId | string;
  kind: DeliveryKind;
  channel: { _id: Types.ObjectId; type: any; name: string };
  incidentId?: Types.ObjectId;
  apiConfigId?: Types.ObjectId;
  certExpiresAt?: Date;
}

/** Alert emails the account was sent, or is about to be sent, in the last 24 hours. */
async function alertEmailsInLastDay(userId: Types.ObjectId | string): Promise<number> {
  return DeliveryModel.countDocuments({
    userId,
    channelType: 'email',
    kind: { $in: ALERT_KINDS },
    status: { $in: ['pending', 'sent'] },
    createdAt: { $gte: new Date(Date.now() - DAY_MS) },
  });
}

/**
 * Saves one alert to send. Returns null if this incident already has this alert for this
 * channel (the unique index), which is what keeps every alert to once per channel.
 */
async function createAlertDelivery(input: NewAlertDelivery) {
  let status: DeliveryStatus = 'pending';
  let lastError: string | undefined;
  if (input.channel.type === 'email') {
    const cap = maxAlertEmailsPerDay();
    if ((await alertEmailsInLastDay(input.userId)) >= cap) {
      status = 'skipped';
      lastError = `Daily limit of ${cap} alert emails reached`;
    }
  }
  try {
    return await DeliveryModel.create({
      userId: input.userId,
      kind: input.kind,
      channelId: input.channel._id,
      channelType: input.channel.type,
      channelName: input.channel.name,
      incidentId: input.incidentId,
      apiConfigId: input.apiConfigId,
      certExpiresAt: input.certExpiresAt,
      status,
      lastError,
    });
  } catch (err: any) {
    if (err?.code === 11000) return null;
    throw err;
  }
}

/**
 * Creates and queues the alerts for an incident that just opened or recovered. Safe to call
 * again for the same incident: deliveries are unique per channel, and the incident remembers
 * that its alerts were queued. A recovery alert only goes to channels that got the "down" alert.
 */
export async function dispatchIncidentAlerts(
  incidentId: string | Types.ObjectId,
  kind: 'incident_opened' | 'incident_resolved'
): Promise<number> {
  const flag = kind === 'incident_opened' ? 'openAlertsQueuedAt' : 'resolveAlertsQueuedAt';
  const incident = await IncidentModel.findById(incidentId).lean();
  if (!incident || incident[flag]) return 0;
  if (kind === 'incident_resolved' && incident.status !== 'resolved') return 0;

  if (kind === 'incident_opened') {
    const window = await activeWindowFor(incident.userId, incident.apiConfigId);
    if (window) {
      // Hold the alert back. The incident itself stays open and visible; the sweeper tries again when the window ends.
      const first = await IncidentModel.updateOne({ _id: incident._id, openAlertsHeldUntil: { $exists: false } }, { $set: { openAlertsHeldUntil: window.endsAt } });
      if (first.modifiedCount === 1) {
        const owner = await UserModel.findById(incident.userId).select('timeZone').lean();
        await addIncidentEvent(incident._id, 'alert_held', `Down alert held back: maintenance window "${window.name}" until ${formatTime(window.endsAt, owner?.timeZone)}`);
      } else {
        await IncidentModel.updateOne({ _id: incident._id }, { $set: { openAlertsHeldUntil: window.endsAt } }); // the window was extended
      }
      return 0;
    }
    if (incident.status === 'resolved' && incident.openAlertsHeldUntil) {
      // It was held, and the outage ended before the window did: there is nothing left to warn about.
      await IncidentModel.updateOne({ _id: incident._id, openAlertsQueuedAt: { $exists: false } }, { $set: { openAlertsQueuedAt: new Date() } });
      return 0;
    }
  }

  const [config, user] = await Promise.all([
    ApiConfigModel.findById(incident.apiConfigId).select('alertsEnabled alertChannelIds').lean(),
    UserModel.findById(incident.userId).select('_id').lean(),
  ]);

  if (config && user && config.alertsEnabled !== false) {
    let channels = await channelsFor(incident.userId, config);
    if (kind === 'incident_resolved') {
      const told = new Set((await DeliveryModel.distinct('channelId', { incidentId: incident._id, kind: 'incident_opened' })).map(String));
      channels = channels.filter((c) => told.has(String(c._id)));
    }
    for (const channel of channels) {
      await createAlertDelivery({
        userId: incident.userId,
        kind,
        channel,
        incidentId: incident._id,
        apiConfigId: incident.apiConfigId,
      });
    }
  }

  await IncidentModel.updateOne({ _id: incident._id, [flag]: { $exists: false } }, { $set: { [flag]: new Date() } });

  // Includes deliveries a crashed earlier attempt saved but never queued.
  const pending = await DeliveryModel.find({ incidentId: incident._id, kind, status: 'pending' }).select('_id').lean();
  await Promise.all(pending.map((d) => enqueueDelivery(String(d._id))));
  return pending.length;
}

/**
 * Creates and queues a "certificate expires soon" warning on each channel the monitor's alerts use.
 * Called once per warning level and certificate (see certificate.service.ts), so it is not deduplicated here.
 */
export async function dispatchCertificateAlerts(
  config: { _id: Types.ObjectId; userId: Types.ObjectId; alertsEnabled?: boolean | null; alertChannelIds?: Types.ObjectId[] | null },
  certExpiresAt: Date
): Promise<number> {
  if (config.alertsEnabled === false) return 0;
  const created: string[] = [];
  for (const channel of await channelsFor(config.userId, config)) {
    const delivery = await createAlertDelivery({ userId: config.userId, kind: 'ssl_expiring', channel, apiConfigId: config._id, certExpiresAt });
    if (delivery) created.push(String(delivery._id));
  }
  await Promise.all(created.map(enqueueDelivery));
  return created.length;
}

/** Saves an email with a one-time link (verification or password reset) and queues it. */
export async function queueAuthEmail(userId: Types.ObjectId | string, kind: 'verify_email' | 'password_reset', token: string) {
  const _id = new Types.ObjectId();
  await DeliveryModel.create({
    _id,
    userId,
    kind,
    channelType: 'email',
    channelName: 'Account email',
    payload: encryptValue(token, deliveryContext(_id)),
  });
  await enqueueDelivery(String(_id));
}

/** True when this account was sent an email of this kind less than `withinMs` ago. */
export async function sentAuthEmailRecently(userId: Types.ObjectId | string, kind: 'verify_email' | 'password_reset', withinMs: number) {
  return Boolean(await DeliveryModel.exists({ userId, kind, createdAt: { $gte: new Date(Date.now() - withinMs) } }));
}

// ------------------------------------------------------------------- sending

async function loadContent(d: InstanceType<typeof DeliveryModel>, user: { name?: string | null; timeZone?: string | null }): Promise<AlertContent> {
  const base = { deliveryId: String(d._id), recipientName: user.name, timeZone: user.timeZone };
  if (d.kind === 'test_alert') {
    const config = d.apiConfigId ? await ApiConfigModel.findById(d.apiConfigId).select('name').lean() : null;
    return {
      ...base,
      kind: 'test_alert',
      monitorName: config?.name ?? 'your monitor',
      monitorId: d.apiConfigId ? String(d.apiConfigId) : undefined,
      link: `${appUrl()}/dashboard/alerts`,
    };
  }
  if (d.kind === 'ssl_expiring') {
    const config = d.apiConfigId ? await ApiConfigModel.findById(d.apiConfigId).select('name method url').lean() : null;
    if (!config || !d.certExpiresAt) throw new DeliverySkipped('The monitor was deleted');
    return {
      ...base,
      kind: 'ssl_expiring',
      monitorName: config.name,
      monitorId: String(d.apiConfigId),
      target: requestLine(config.method, config.url),
      certExpiresAt: d.certExpiresAt,
      daysLeft: Math.max(0, Math.floor((d.certExpiresAt.getTime() - Date.now()) / DAY_MS)),
      link: `${appUrl()}/dashboard/monitors/${d.apiConfigId}`,
    };
  }
  const incident = d.incidentId ? await IncidentModel.findById(d.incidentId).lean() : null;
  const config = incident ? await ApiConfigModel.findById(incident.apiConfigId).select('name method url failuresToOpen').lean() : null;
  if (!incident || !config) throw new DeliverySkipped('The monitor or its incident was deleted');
  return {
    ...base,
    kind: d.kind as 'incident_opened' | 'incident_resolved',
    monitorName: config.name,
    monitorId: String(incident.apiConfigId),
    incidentId: String(incident._id),
    target: requestLine(config.method, config.url),
    failures: config.failuresToOpen,
    cause: incident.cause,
    startedAt: incident.startedAt,
    openedAt: incident.openedAt,
    resolvedAt: incident.resolvedAt ?? undefined,
    link: `${appUrl()}/dashboard/incidents/${incident._id}`,
  };
}

async function deliver(d: InstanceType<typeof DeliveryModel>): Promise<void> {
  const user = await UserModel.findById(d.userId).select('email emailVerifiedAt name timeZone').lean();
  if (!user) throw new DeliverySkipped('The account no longer exists');

  if (d.kind === 'verify_email' || d.kind === 'password_reset') {
    if (!d.payload) throw new DeliveryError('The link is missing from this delivery', false);
    let token: string;
    try {
      token = decryptValue(d.payload, deliveryContext(d._id));
    } catch (err) {
      throw new DeliveryError(err instanceof SecretsError ? err.message : 'Could not read the link', false);
    }
    const path = d.kind === 'verify_email' ? 'verify-email' : 'reset-password';
    const link = `${appUrl()}/${path}?token=${encodeURIComponent(token)}`;
    await sendEmail(d.kind === 'verify_email' ? verificationEmail(user.email, link) : passwordResetEmail(user.email, link));
    return;
  }

  const content = await loadContent(d, user);

  if (d.channelType === 'email') {
    // Alerts go only to an address its owner has confirmed, so an account cannot be used to mail a stranger.
    if (!user.emailVerifiedAt) throw new DeliverySkipped('Your email address is not verified yet');
    await sendEmail(emailFor(content, user.email));
    return;
  }

  const channel = d.channelId ? await AlertChannelModel.findOne({ _id: d.channelId, userId: d.userId }) : null;
  if (!channel) throw new DeliverySkipped('The channel was deleted');
  if (!channel.enabled && d.kind !== 'test_alert') throw new DeliverySkipped('The channel is turned off');
  if (!channel.target) throw new DeliveryError('The channel has no address', false);

  let url: string;
  let secret: string | undefined;
  try {
    url = decryptValue(channel.target, channelContext(channel._id));
    if (channel.signingSecret) secret = decryptValue(channel.signingSecret, channelContext(channel._id));
  } catch (err) {
    throw new DeliveryError(err instanceof SecretsError ? err.message : 'Could not read the saved address', false);
  }

  if (channel.type === 'discord') return postJson(url, JSON.stringify(discordPayload(content)));
  if (channel.type === 'slack') return postJson(url, JSON.stringify(slackPayload(content)));

  const payload = webhookPayload(content);
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  await postJson(url, body, {
    'x-sentinel-event': payload.event,
    'x-sentinel-delivery': String(d._id),
    'x-sentinel-timestamp': timestamp,
    ...(secret ? { 'x-sentinel-signature': `sha256=${signPayload(secret, timestamp, body)}` } : {}),
  });
}

export interface DeliveryResult {
  status: DeliveryStatus | 'gone';
  error?: string;
}

const KIND_WORDS: Partial<Record<DeliveryKind, string>> = {
  incident_opened: 'down',
  incident_resolved: 'recovery',
  test_alert: 'test',
  ssl_expiring: 'certificate',
};

/** Records how a delivery ended. Only the process that moves it out of "pending" writes to the timeline. */
async function finish(d: InstanceType<typeof DeliveryModel>, status: 'sent' | 'failed' | 'skipped', message?: string): Promise<DeliveryResult> {
  const set: Record<string, unknown> = { status };
  if (status === 'sent') set.sentAt = new Date();
  if (message) set.lastError = message;
  const updated = await DeliveryModel.findOneAndUpdate(
    { _id: d._id, status: 'pending' },
    { $set: set, $inc: { attempts: 1 }, $unset: { payload: 1 } },
    { new: true }
  );
  if (updated && d.incidentId) {
    const word = KIND_WORDS[d.kind] ?? 'alert';
    if (status === 'sent') {
      await addIncidentEvent(d.incidentId, 'alert_sent', `${d.channelName}: ${word} alert sent`);
    } else if (status === 'failed') {
      await addIncidentEvent(d.incidentId, 'alert_failed', `${d.channelName}: ${word} alert could not be delivered (${message})`);
    }
  }
  return { status, error: message };
}

/**
 * Carries out one delivery. Returns how it ended; throws only when it should be tried again
 * (BullMQ then waits and calls it again). On the last attempt a failure is recorded, not thrown.
 */
export async function processDelivery(deliveryId: string, options: { lastAttempt: boolean }): Promise<DeliveryResult> {
  const d = await DeliveryModel.findById(deliveryId);
  if (!d) return { status: 'gone' };
  if (d.status !== 'pending') return { status: d.status, error: d.lastError ?? undefined };

  try {
    await deliver(d);
  } catch (err) {
    if (err instanceof DeliverySkipped) return finish(d, 'skipped', err.message);
    const message = err instanceof Error ? err.message : 'Unknown error';
    // Anything that is not a clear "never going to work" (a database hiccup, say) is worth another try.
    const retryable = err instanceof DeliveryError ? err.retryable : true;
    if (retryable && !options.lastAttempt) {
      await DeliveryModel.updateOne({ _id: d._id, status: 'pending' }, { $inc: { attempts: 1 }, $set: { lastError: message } });
      throw err;
    }
    return finish(d, 'failed', retryable ? `${message} (gave up after ${d.attempts + 1} attempts)` : message);
  }
  return finish(d, 'sent');
}

// -------------------------------------------------------------- test alerts

export interface TestAlertResult {
  channelId: string;
  channelName: string;
  channelType: string;
  status: DeliveryResult['status'];
  error?: string;
}

/** Sends a test message to each channel right now, and reports what happened to each. */
export async function sendTestAlerts(
  userId: Types.ObjectId | string,
  channels: { _id: Types.ObjectId; type: any; name: string }[],
  apiConfigId?: Types.ObjectId
): Promise<TestAlertResult[]> {
  const results: TestAlertResult[] = [];
  for (const channel of channels) {
    const delivery = await createAlertDelivery({ userId, kind: 'test_alert', channel, apiConfigId });
    const outcome: DeliveryResult = delivery
      ? await processDelivery(String(delivery._id), { lastAttempt: true })
      : { status: 'failed', error: 'Could not create the test message' };
    results.push({ channelId: String(channel._id), channelName: channel.name, channelType: channel.type, ...outcome });
  }
  return results;
}

/** The channels a monitor's alerts use now, for the monitor's "Send test alert" button. */
export async function channelsForMonitor(userId: Types.ObjectId | string, config: AlertSettings) {
  // Only the channel list matters here: a test should reach the channels even if alerts are switched off.
  return channelsFor(userId, { alertChannelIds: config.alertChannelIds });
}

// ------------------------------------------------------------------ sweeping

/**
 * Repairs what a crash or a Redis wipe can leave behind: incidents whose alerts were never
 * created, and deliveries that are saved but not in the queue. Run it every minute from the
 * worker. Everything it does is safe to repeat.
 */
export async function sweepNotifications(now = new Date()): Promise<{ dispatched: number; requeued: number; gaveUp: number }> {
  let dispatched = 0;

  const opened = await IncidentModel.find({
    openAlertsQueuedAt: { $exists: false },
    $or: [
      { openedAt: { $gte: new Date(now.getTime() - SWEEP_WINDOW_MS), $lte: new Date(now.getTime() - SWEEP_SETTLE_MS) } },
      // Held back by a maintenance window: look again, whatever the age of the incident, until the window is long over.
      { openAlertsHeldUntil: { $gte: new Date(now.getTime() - SWEEP_WINDOW_MS) } },
    ],
  })
    .select('_id')
    .limit(SWEEP_BATCH)
    .lean();
  for (const incident of opened) {
    await dispatchIncidentAlerts(incident._id, 'incident_opened');
    dispatched++;
  }

  const resolved = await IncidentModel.find({
    status: 'resolved',
    resolveAlertsQueuedAt: { $exists: false },
    resolvedAt: { $gte: new Date(now.getTime() - SWEEP_WINDOW_MS) },
  })
    .select('_id')
    .limit(SWEEP_BATCH)
    .lean();
  for (const incident of resolved) {
    await dispatchIncidentAlerts(incident._id, 'incident_resolved');
    dispatched++;
  }

  const gaveUp = (
    await DeliveryModel.updateMany(
      { status: 'pending', createdAt: { $lte: new Date(now.getTime() - GIVE_UP_AFTER_MS) } },
      { $set: { status: 'failed', lastError: 'Not delivered in time' }, $unset: { payload: 1 } }
    )
  ).modifiedCount;

  const stuck = await DeliveryModel.find({ status: 'pending', createdAt: { $lte: new Date(now.getTime() - 60_000) } })
    .sort({ createdAt: 1 })
    .limit(SWEEP_BATCH)
    .select('_id')
    .lean();
  await Promise.all(stuck.map((d) => enqueueDelivery(String(d._id))));

  return { dispatched, requeued: stuck.length, gaveUp };
}
