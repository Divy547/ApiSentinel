import { createHash, randomBytes } from 'node:crypto';
import { AuthTokenModel } from '../models/authToken.model.js';
import type { AuthTokenPurpose } from '../models/authToken.model.js';

export const VERIFY_EMAIL_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_PASSWORD_TTL_MS = 60 * 60 * 1000;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Makes a one-time token for an account. An earlier unused token of the same purpose stops working. */
export async function createAuthToken(userId: string, purpose: AuthTokenPurpose, ttlMs: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await AuthTokenModel.deleteMany({ userId, purpose });
  await AuthTokenModel.create({ userId, purpose, tokenHash: hash(token), expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

/**
 * Uses up a token and returns the account it belongs to, or null if it is unknown, expired,
 * already used, or made for another purpose. Deleting it is atomic, so two requests with the
 * same token cannot both succeed.
 */
export async function consumeAuthToken(token: unknown, purpose: AuthTokenPurpose): Promise<string | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 200) return null;
  const found = await AuthTokenModel.findOneAndDelete({
    tokenHash: hash(token),
    purpose,
    expiresAt: { $gt: new Date() },
  });
  return found ? String(found.userId) : null;
}
