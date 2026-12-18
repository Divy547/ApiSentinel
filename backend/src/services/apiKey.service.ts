import { createHash, randomBytes } from 'node:crypto';
import { ApiKeyModel } from '../models/apiKey.model.js';
import type { ApiKeyScope } from '../models/apiKey.model.js';
import { UserModel } from '../models/user.model.js';

export const MAX_API_KEYS_PER_USER = 10;

const KEY_PREFIX = 'asn_';
// 32 random bytes as base64url are 43 characters.
const KEY_PATTERN = /^asn_[A-Za-z0-9_-]{43}$/;
const PREFIX_LENGTH = KEY_PREFIX.length + 8;
// lastUsedAt is written at most this often per key, so a busy script does not cause a write per request.
const LAST_USED_EVERY_MS = 60 * 1000;

export interface ApiKeyAuth {
  userId: string;
  email: string;
  emailVerified: boolean;
  apiKey: { id: string; scope: ApiKeyScope };
}

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Creates a key. The returned `key` is the only time the full value exists outside the caller's hands. */
export async function createApiKey(userId: string, name: string, scope: ApiKeyScope) {
  const key = KEY_PREFIX + randomBytes(32).toString('base64url');
  const doc = await ApiKeyModel.create({
    userId,
    name,
    scope,
    keyHash: hashKey(key),
    prefix: key.slice(0, PREFIX_LENGTH),
  });
  return { doc, key };
}

/** The owner behind a key, or null when the key is malformed, unknown or revoked. */
export async function resolveApiKey(key: unknown): Promise<ApiKeyAuth | null> {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return null;

  const doc = await ApiKeyModel.findOne({ keyHash: hashKey(key) });
  if (!doc) return null;
  const user = await UserModel.findById(doc.userId).select('email emailVerifiedAt');
  if (!user) return null;

  const now = new Date();
  void ApiKeyModel.updateOne(
    { _id: doc._id, $or: [{ lastUsedAt: { $exists: false } }, { lastUsedAt: { $lt: new Date(now.getTime() - LAST_USED_EVERY_MS) } }] },
    { lastUsedAt: now }
  ).catch(() => {});

  return {
    userId: user.id,
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    apiKey: { id: doc.id, scope: doc.scope },
  };
}
