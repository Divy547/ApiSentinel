import { createHash, randomBytes } from 'node:crypto';
import { SessionModel } from '../models/session.model.js';
import { isDemo } from '../config/demo.js';
import { UserModel } from '../models/user.model.js';

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// A session in use is extended once less than half of its lifetime is left.
const RENEW_BELOW_MS = SESSION_TTL_MS / 2;

export interface AuthContext {
  userId: string;
  email: string;
  emailVerified: boolean;
  /** Null for accounts that have not given them yet, and for requests made with an API key. */
  name: string | null;
  timeZone: string | null;
  csrfToken: string;
  sessionId: string;
  /** Set only when the request was authenticated with an API key (then csrfToken and sessionId are empty). */
  apiKey?: { id: string; scope: 'read' | 'write' };
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function createSession(userId: string, ttlMs = SESSION_TTL_MS) {
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMs);
  await SessionModel.create({ tokenHash: hashToken(token), userId, csrfToken, expiresAt });
  return { token, csrfToken, expiresAt };
}

/** Returns the signed-in user for a cookie value, or null if it is unknown or expired. */
export async function resolveSession(token: unknown): Promise<AuthContext | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 200) return null;

  const session = await SessionModel.findOne({ tokenHash: hashToken(token) });
  if (!session) return null;
  // The TTL index removes expired sessions only about once a minute, so check here too.
  if (session.expiresAt.getTime() <= Date.now()) return null;

  const user = await UserModel.findById(session.userId).select('email emailVerifiedAt name timeZone');
  if (!user) {
    await session.deleteOne();
    return null;
  }

  if (!isDemo(user.id) && session.expiresAt.getTime() - Date.now() < RENEW_BELOW_MS) {
    session.expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await session.save();
  }

  return {
    userId: user.id,
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    name: user.name ?? null,
    timeZone: user.timeZone ?? null,
    csrfToken: session.csrfToken,
    sessionId: session.id,
  };
}

/** Ends every session of an account, for example after its password was reset. */
export async function deleteAllSessions(userId: string): Promise<void> {
  await SessionModel.deleteMany({ userId });
}

export async function deleteSession(token: unknown): Promise<void> {
  if (typeof token !== 'string') return;
  await SessionModel.deleteOne({ tokenHash: hashToken(token) });
}
