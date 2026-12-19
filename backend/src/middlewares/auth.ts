import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isDemo } from '../config/demo.js';
import { resolveSession, SESSION_COOKIE } from '../services/session.service.js';
import { resolveApiKey } from '../services/apiKey.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The only requests that may change something in a demo session: leaving it, and opening live updates. */
const DEMO_MAY_POST = new Set(['/api/auth/logout', '/api/events/ticket']);

/**
 * Requires a valid session cookie, and on state-changing methods a matching X-CSRF-Token
 * header. Responds 401 when logged out and 403 when the CSRF token is missing or wrong.
 * The demo account is read-only, and this is the one place that enforces it.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const auth = await resolveSession(req.cookies?.[SESSION_COOKIE]);
  if (!auth) return res.status(401).json({ message: 'Authentication required' });

  if (!SAFE_METHODS.has(req.method)) {
    const sent = req.get('x-csrf-token');
    if (!sent || !sameToken(sent, auth.csrfToken)) {
      return res.status(403).json({ message: 'Invalid or missing CSRF token' });
    }
    if (isDemo(auth.userId) && !DEMO_MAY_POST.has(req.baseUrl + req.path)) {
      return res.status(403).json({ message: 'The demo is read-only. Create an account to make changes.' });
    }
  }

  req.auth = auth;
  next();
}

const BEARER = /^Bearer\s+(\S+)\s*$/i;

/** True when the request carries an `Authorization: Bearer` header. */
export function hasBearer(req: Request): boolean {
  return /^Bearer\s/i.test(req.get('authorization') ?? '');
}

/** The API key in an `Authorization: Bearer <key>` header, or null when there is no such header. */
function bearerKey(req: Request): string | null {
  const header = req.get('authorization');
  if (!header) return null;
  const match = BEARER.exec(header);
  return match ? match[1]! : null;
}

/**
 * For the routes a script may call: accepts an API key (`Authorization: Bearer`) or a session
 * like requireAuth does. A request with a Bearer header is judged by the key alone and never falls
 * back to a cookie. Keys carry no cookie, so they need no CSRF token; a read key may only use GET.
 */
export async function requireSessionOrKey(req: Request, res: Response, next: NextFunction) {
  const key = bearerKey(req);
  if (key === null) return requireAuth(req, res, next);

  const found = await resolveApiKey(key);
  if (!found) {
    res.locals.apiKeyRejected = true; // counted by the failed-key limiter (see apiKeyLimiters)
    res.set('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ message: 'Invalid API key' });
  }
  if (found.apiKey.scope === 'read' && !SAFE_METHODS.has(req.method)) {
    return res.status(403).json({ message: 'This API key is read-only' });
  }

  req.auth = {
    userId: found.userId,
    email: found.email,
    emailVerified: found.emailVerified,
    name: null,
    timeZone: null,
    csrfToken: '',
    sessionId: '',
    apiKey: found.apiKey,
  };
  next();
}

/**
 * Rejects state-changing requests that a browser marks as coming from another site.
 * Requests without an Origin header (curl, scripts) pass: they carry no ambient cookies,
 * and authenticated routes additionally require the CSRF token.
 * `exempt` lets chosen requests through whatever their Origin. app.ts uses it for API-key requests
 * on the routes keys may reach: they are judged by the key, which a page on another site cannot know,
 * and it lets "Try it out" on the docs page work from the API's own address.
 */
export function originCheck(allowedOrigins: string[], exempt: (req: Request) => boolean = () => false) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method) || exempt(req)) return next();
    const origin = req.get('origin');
    if (origin && !allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
      return res.status(403).json({ message: 'Origin not allowed' });
    }
    next();
  };
}
