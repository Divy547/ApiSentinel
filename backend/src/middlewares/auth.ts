import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { resolveSession, SESSION_COOKIE } from '../services/session.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Requires a valid session cookie, and on state-changing methods a matching X-CSRF-Token
 * header. Responds 401 when logged out and 403 when the CSRF token is missing or wrong.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const auth = await resolveSession(req.cookies?.[SESSION_COOKIE]);
  if (!auth) return res.status(401).json({ message: 'Authentication required' });

  if (!SAFE_METHODS.has(req.method)) {
    const sent = req.get('x-csrf-token');
    if (!sent || !sameToken(sent, auth.csrfToken)) {
      return res.status(403).json({ message: 'Invalid or missing CSRF token' });
    }
  }

  req.auth = auth;
  next();
}

/**
 * Rejects state-changing requests that a browser marks as coming from another site.
 * Requests without an Origin header (curl, scripts) pass: they carry no ambient cookies,
 * and authenticated routes additionally require the CSRF token.
 */
export function originCheck(allowedOrigins: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin && !allowedOrigins.includes(origin.replace(/\/+$/, ''))) {
      return res.status(403).json({ message: 'Origin not allowed' });
    }
    next();
  };
}
