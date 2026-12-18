import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import { ApiConfigModel } from '../models/apiConfig.models.js';
import { MAX_STATUS_PAGE_MONITORS, StatusPageModel } from '../models/statusPage.model.js';
import {
  CACHE_SECONDS,
  clearStatusCache,
  getPublicStatus,
  renderBadge,
  SLUG_PATTERN,
} from '../services/statusPage.service.js';

function serialize(page: InstanceType<typeof StatusPageModel>) {
  return {
    slug: page.slug,
    title: page.title,
    enabled: page.enabled,
    monitors: page.monitors.map((m) => ({ id: String(m.apiConfigId), displayName: m.displayName ?? null })),
    updatedAt: (page as unknown as { updatedAt: Date }).updatedAt,
  };
}

/** GET /api/status-page: the account's page, or null when it has none. */
export async function getMyStatusPage(req: Request, res: Response) {
  const page = await StatusPageModel.findOne({ userId: req.auth!.userId });
  res.json(page ? serialize(page) : null);
}

type Parsed =
  | { ok: true; slug: string; title: string; enabled: boolean; monitors: Array<{ apiConfigId: Types.ObjectId; displayName?: string }> }
  | { ok: false; message: string };

async function parseBody(userId: string, body: any): Promise<Parsed> {
  const slug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  if (!SLUG_PATTERN.test(slug)) {
    return { ok: false, message: 'The address must be 3-40 characters: lowercase letters, digits and hyphens, not starting or ending with a hyphen' };
  }
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (title.length < 1 || title.length > 80) return { ok: false, message: 'The title must be 1-80 characters' };
  if (body?.enabled !== undefined && typeof body.enabled !== 'boolean') return { ok: false, message: 'enabled must be true or false' };
  const enabled = body?.enabled ?? true;

  const input = body?.monitors;
  if (!Array.isArray(input) || input.length > MAX_STATUS_PAGE_MONITORS) {
    return { ok: false, message: `monitors must be a list of at most ${MAX_STATUS_PAGE_MONITORS}` };
  }
  if (enabled && input.length === 0) return { ok: false, message: 'Choose at least one monitor to publish' };

  const monitors: Array<{ apiConfigId: Types.ObjectId; displayName?: string }> = [];
  const seen = new Set<string>();
  for (const item of input) {
    const id = item?.id;
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) return { ok: false, message: 'A monitor id is invalid' };
    if (seen.has(id)) return { ok: false, message: 'A monitor is listed twice' };
    seen.add(id);
    let displayName: string | undefined;
    if (item.displayName != null && item.displayName !== '') {
      if (typeof item.displayName !== 'string' || item.displayName.trim().length > 60) {
        return { ok: false, message: 'A display name must be at most 60 characters' };
      }
      displayName = item.displayName.trim() || undefined;
    }
    monitors.push({ apiConfigId: new Types.ObjectId(id), displayName });
  }
  // Another account's monitor is refused like one that does not exist.
  const owned = await ApiConfigModel.countDocuments({ _id: { $in: monitors.map((m) => m.apiConfigId) }, userId });
  if (owned !== monitors.length) return { ok: false, message: 'A monitor does not exist' };
  return { ok: true, slug, title, enabled, monitors };
}

/** PUT /api/status-page: creates or replaces the account's page. */
export async function saveMyStatusPage(req: Request, res: Response) {
  const userId = req.auth!.userId;
  const parsed = await parseBody(userId, req.body);
  if (!parsed.ok) return res.status(400).json({ message: parsed.message });
  const { ok: _ok, ...fields } = parsed;

  const existing = await StatusPageModel.findOne({ userId });
  try {
    const page = await StatusPageModel.findOneAndUpdate(
      { userId },
      { $set: fields, $setOnInsert: { userId } },
      { upsert: true, new: true, runValidators: true }
    );
    clearStatusCache(fields.slug);
    if (existing) clearStatusCache(existing.slug);
    res.json(serialize(page));
  } catch (err: any) {
    if (err?.code === 11000) return res.status(409).json({ message: 'That address is already taken' });
    throw err;
  }
}

/** DELETE /api/status-page */
export async function deleteMyStatusPage(req: Request, res: Response) {
  const page = await StatusPageModel.findOneAndDelete({ userId: req.auth!.userId });
  if (!page) return res.status(404).json({ message: 'You have no status page' });
  clearStatusCache(page.slug);
  res.json({ message: 'Deleted' });
}

const notFound = (res: Response) => res.status(404).json({ message: 'Status page not found' });

/** GET /api/public/status/:slug: no login. See PublicStatus for what it may contain. */
export async function getPublicStatusPage(req: Request, res: Response) {
  const slug = String(req.params.slug ?? '');
  if (!SLUG_PATTERN.test(slug)) return notFound(res);
  const status = await getPublicStatus(slug);
  if (!status) return notFound(res);
  res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS * 2}`);
  res.json(status);
}

/** GET /api/public/status/:slug/badge.svg */
export async function getPublicBadge(req: Request, res: Response) {
  const slug = String(req.params.slug ?? '');
  if (!SLUG_PATTERN.test(slug)) return notFound(res);
  const status = await getPublicStatus(slug);
  if (!status) return notFound(res);
  res.set({
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
  res.send(renderBadge(status.overall));
}
