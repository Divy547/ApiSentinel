import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { MAX_CHANNELS_PER_USER } from '../config/notifyConfig.js';
import { AlertChannelModel } from '../models/alertChannel.model.js';
import type { ChannelType } from '../models/alertChannel.model.js';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { DeliveryModel } from '../models/delivery.model.js';
import { UserModel } from '../models/user.model.js';
import { channelContext, ensureEmailChannel, sendTestAlerts } from '../services/notification.service.js';
import { encryptValue } from '../services/secrets.service.js';
import { assertSafeUrl, BlockedUrlError } from '../utils/urlGuards.js';
import { isValidUrl } from '../utils/validator.js';

const MAX_URL_LENGTH = 2048;
const MAX_NAME_LENGTH = 60;
const DEFAULT_DELIVERIES = 50;
const MAX_DELIVERIES = 200;

// Only the real webhook hosts, so a Discord or Slack channel cannot be pointed at something else.
const DISCORD_URL = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const SLACK_URL = /^https:\/\/hooks\.slack\.com\/services\/[\w/-]+$/;

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

/** Checks the address for a channel. Custom webhooks must also resolve to a public address. */
async function checkTargetUrl(type: ChannelType, raw: unknown): Promise<Result<string>> {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, message: 'url is required' };
  const url = raw.trim();
  if (url.length > MAX_URL_LENGTH) return { ok: false, message: 'url is too long' };

  if (type === 'discord') {
    return DISCORD_URL.test(url) ? { ok: true, value: url } : { ok: false, message: 'That is not a Discord webhook URL (https://discord.com/api/webhooks/…)' };
  }
  if (type === 'slack') {
    return SLACK_URL.test(url) ? { ok: true, value: url } : { ok: false, message: 'That is not a Slack webhook URL (https://hooks.slack.com/services/…)' };
  }
  if (!isValidUrl(url)) return { ok: false, message: 'url must start with http:// or https://' };
  try {
    await assertSafeUrl(url);
  } catch (err) {
    if (err instanceof BlockedUrlError) return { ok: false, message: err.message };
    return { ok: false, message: 'Could not look up that address' };
  }
  return { ok: true, value: url };
}

function checkName(raw: unknown): Result<string> {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, message: 'name is required' };
  if (raw.trim().length > MAX_NAME_LENGTH) return { ok: false, message: `name must be at most ${MAX_NAME_LENGTH} characters` };
  return { ok: true, value: raw.trim() };
}

const hintFor = (url: string) => `${new URL(url).host}/…`;
const newSigningSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** The form of a channel that is safe to return: never the address or the signing secret. */
function serializeChannel(channel: InstanceType<typeof AlertChannelModel>, user?: { email: string; emailVerifiedAt?: Date | null }) {
  return {
    id: String(channel._id),
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    hint: channel.type === 'email' ? (user?.email ?? null) : (channel.hint ?? null),
    ...(channel.type === 'email' ? { verified: Boolean(user?.emailVerifiedAt) } : {}),
    createdAt: channel.createdAt,
  };
}

async function findOwned(req: Request) {
  const id = req.params.id;
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) return null;
  return AlertChannelModel.findOne({ _id: id, userId: req.auth!.userId });
}

/** GET /api/alerts/channels */
export async function listChannels(req: Request, res: Response) {
  const userId = req.auth!.userId;
  await ensureEmailChannel(userId);
  const [channels, user] = await Promise.all([
    AlertChannelModel.find({ userId }).sort({ createdAt: 1 }),
    UserModel.findById(userId).select('email emailVerifiedAt').lean(),
  ]);
  res.json(channels.map((c) => serializeChannel(c, user ?? undefined)));
}

/** POST /api/alerts/channels { type: discord|slack|webhook, name, url }. A webhook's signing secret is returned once. */
export async function createChannel(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const { type } = req.body ?? {};
  if (type !== 'discord' && type !== 'slack' && type !== 'webhook') {
    return res.status(400).json({ message: 'type must be discord, slack or webhook' });
  }
  const name = checkName(req.body?.name);
  if (!name.ok) return res.status(400).json({ message: name.message });
  const url = await checkTargetUrl(type, req.body?.url);
  if (!url.ok) return res.status(400).json({ message: url.message });

  if ((await AlertChannelModel.countDocuments({ userId })) >= MAX_CHANNELS_PER_USER) {
    return res.status(403).json({ message: `You can have at most ${MAX_CHANNELS_PER_USER} channels` });
  }

  // The id is chosen first because it is part of what the encryption authenticates.
  const _id = new Types.ObjectId();
  const secret = type === 'webhook' ? newSigningSecret() : undefined;
  const channel = await AlertChannelModel.create({
    _id,
    userId,
    type,
    name: name.value,
    target: encryptValue(url.value, channelContext(_id)),
    signingSecret: secret ? encryptValue(secret, channelContext(_id)) : undefined,
    hint: hintFor(url.value),
  });
  res.status(201).json({ ...serializeChannel(channel), ...(secret ? { signingSecret: secret } : {}) });
}

/** PUT /api/alerts/channels/:id { name?, enabled?, url? } */
export async function updateChannel(req: Request, res: Response) {
  const channel = await findOwned(req);
  if (!channel) return res.status(404).json({ message: 'Channel not found' });

  const body = req.body ?? {};
  if ('name' in body) {
    if (channel.type === 'email') return res.status(400).json({ message: 'The email channel cannot be renamed' });
    const name = checkName(body.name);
    if (!name.ok) return res.status(400).json({ message: name.message });
    channel.name = name.value;
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return res.status(400).json({ message: 'enabled must be true or false' });
    channel.enabled = body.enabled;
  }
  if ('url' in body) {
    if (channel.type === 'email') return res.status(400).json({ message: 'The email channel has no address to change' });
    const url = await checkTargetUrl(channel.type, body.url);
    if (!url.ok) return res.status(400).json({ message: url.message });
    channel.target = encryptValue(url.value, channelContext(channel._id));
    channel.hint = hintFor(url.value);
  }
  await channel.save();
  const user = channel.type === 'email' ? await UserModel.findById(req.auth!.userId).select('email emailVerifiedAt').lean() : null;
  res.json(serializeChannel(channel, user ?? undefined));
}

/** DELETE /api/alerts/channels/:id. The email channel can be turned off but not deleted. */
export async function deleteChannel(req: Request, res: Response) {
  const channel = await findOwned(req);
  if (!channel) return res.status(404).json({ message: 'Channel not found' });
  if (channel.type === 'email') return res.status(400).json({ message: 'The email channel cannot be deleted. Turn it off instead.' });
  await channel.deleteOne();
  // A monitor that listed this channel must not keep pointing at nothing.
  await ApiConfigModel.updateMany({ userId: req.auth!.userId, alertChannelIds: channel._id }, { $pull: { alertChannelIds: channel._id } });
  res.json({ message: 'Deleted', id: String(channel._id) });
}

/** POST /api/alerts/channels/:id/rotate-secret: a new signing secret for a webhook, returned once. */
export async function rotateSecret(req: Request, res: Response) {
  const channel = await findOwned(req);
  if (!channel) return res.status(404).json({ message: 'Channel not found' });
  if (channel.type !== 'webhook') return res.status(400).json({ message: 'Only custom webhooks are signed' });
  const secret = newSigningSecret();
  channel.signingSecret = encryptValue(secret, channelContext(channel._id));
  await channel.save();
  res.json({ signingSecret: secret });
}

/** POST /api/alerts/channels/:id/test: sends a test message to one channel now. */
export async function testChannel(req: Request, res: Response) {
  const channel = await findOwned(req);
  if (!channel) return res.status(404).json({ message: 'Channel not found' });
  const results = await sendTestAlerts(req.auth!.userId, [channel]);
  res.json({ results });
}

const serializeDelivery = (d: any) => ({
  id: String(d._id),
  kind: d.kind,
  channelType: d.channelType,
  channelName: d.channelName,
  incidentId: d.incidentId ? String(d.incidentId) : null,
  status: d.status,
  attempts: d.attempts,
  error: d.lastError ?? null,
  createdAt: d.createdAt,
  sentAt: d.sentAt ?? null,
});

export { serializeDelivery };

/** GET /api/alerts/deliveries?incidentId=&limit=: what was sent, and what happened to each message. */
export async function listDeliveries(req: Request, res: Response) {
  const { incidentId, limit } = req.query;
  const filter: Record<string, unknown> = {
    userId: new Types.ObjectId(req.auth!.userId),
    // Verification and reset emails are not alerts.
    kind: { $in: ['incident_opened', 'incident_resolved', 'test_alert', 'ssl_expiring'] },
  };
  if (incidentId !== undefined) {
    if (typeof incidentId !== 'string' || !Types.ObjectId.isValid(incidentId)) {
      return res.status(400).json({ message: 'incidentId is not valid' });
    }
    filter.incidentId = new Types.ObjectId(incidentId);
  }
  const parsed = Math.trunc(Number(limit));
  const safeLimit = parsed > 0 ? Math.min(parsed, MAX_DELIVERIES) : DEFAULT_DELIVERIES;
  const deliveries = await DeliveryModel.find(filter, { payload: 0 }).sort({ createdAt: -1, _id: -1 }).limit(safeLimit).lean();
  res.json(deliveries.map(serializeDelivery));
}
