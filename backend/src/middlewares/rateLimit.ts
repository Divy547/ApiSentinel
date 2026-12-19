import rateLimit from "express-rate-limit";
import type { Request } from "express";
import { hasBearer } from "./auth.js";

export const apiRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 30, // limit each caller to 30 test requests per window
    standardHeaders: true,
    legacyHeaders: false,
    // Keyed by account when logged in (requireAuth runs first), so one user cannot spend
    // another's allowance, and a shared office IP does not share one.
    keyGenerator: (req: Request) => req.auth?.userId ?? req.ip ?? "unknown",
    validate: { keyGeneratorIpFallback: false },
    message: {
        success: false,
        error: 'Too many API test requests. Please slow down.'
    }
});

/** Importing reads and parses a large file, so it is limited per account (or per key owner). */
export const importLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.auth?.userId ?? req.ip ?? "unknown",
    validate: { keyGeneratorIpFallback: false },
    message: { message: 'Too many imports. Please slow down.' }
});

/** "Send test alert" buttons: each one sends real messages to real services. */
export const testAlertLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.auth?.userId ?? req.ip ?? "unknown",
    validate: { keyGeneratorIpFallback: false },
    message: { message: 'Too many test alerts. Please slow down.' }
});

export interface AuthLimits {
  /** Sign-ups per IP per hour. */
  signupPerHour: number;
  /** Login attempts per IP per 15 minutes. */
  loginPerIp: number;
  /** Failed-or-not login attempts per email per 15 minutes. */
  loginPerEmail: number;
  /** Demo sessions opened per IP per 15 minutes. */
  demoPerIp?: number;
  /** Password reset requests per IP per hour. */
  forgotPerIp?: number;
  /** Password reset requests per email address per hour. */
  forgotPerEmail?: number;
  /** Attempts to use an emailed token (verify or reset) per IP per 15 minutes. */
  tokenPerIp?: number;
  /** "Send the verification email again" requests per account per hour. */
  resendPerHour?: number;
}

export const DEFAULT_AUTH_LIMITS: AuthLimits = {
  signupPerHour: 10,
  loginPerIp: 30,
  loginPerEmail: 10,
};

const tooMany = { message: 'Too many attempts. Try again later.' };

export function createAuthLimiters(limits: AuthLimits = DEFAULT_AUTH_LIMITS) {
  return {
    signup: rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: limits.signupPerHour,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
    }),
    loginByIp: rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: limits.loginPerIp,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
    }),
    demo: rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: limits.demoPerIp ?? 20,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
    }),
    forgotByIp: rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: limits.forgotPerIp ?? 10,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
    }),
    // Stops one inbox being flooded with reset emails from many addresses.
    forgotByEmail: rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: limits.forgotPerEmail ?? 3,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
      keyGenerator: (req: Request) => {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        return email || req.ip || 'unknown';
      },
      validate: { keyGeneratorIpFallback: false },
    }),
    tokenByIp: rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: limits.tokenPerIp ?? 30,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
    }),
    resend: rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: limits.resendPerHour ?? 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
      keyGenerator: (req: Request) => req.auth?.userId ?? req.ip ?? 'unknown',
      validate: { keyGeneratorIpFallback: false },
    }),
    // Stops one account being guessed at from many addresses.
    loginByEmail: rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: limits.loginPerEmail,
      standardHeaders: true,
      legacyHeaders: false,
      message: tooMany,
      keyGenerator: (req: Request) => {
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        return email || req.ip || 'unknown';
      },
      validate: { keyGeneratorIpFallback: false },
    }),
  };
}

export interface ApiKeyLimits {
  /** Requests per minute for one API key. */
  perKeyPerMinute: number;
  /** Rejected keys per address per 15 minutes, before that address is blocked for the rest of the window. */
  failedPerIp: number;
}

export const DEFAULT_API_KEY_LIMITS: ApiKeyLimits = { perKeyPerMinute: 60, failedPerIp: 30 };

/**
 * Limits for requests made with an API key. `failed` runs before the key is checked and counts only
 * rejected keys (requireSessionOrKey marks them), so it slows down guessing without touching honest use;
 * `perKey` runs after it and is keyed by the key, so a script cannot use up another key's allowance.
 * Both ignore requests that use a session.
 */
export function createApiKeyLimiters(limits: ApiKeyLimits = DEFAULT_API_KEY_LIMITS) {
  const usesKey = hasBearer;
  return {
    failed: rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: limits.failedPerIp,
      standardHeaders: true,
      legacyHeaders: false,
      skipSuccessfulRequests: true,
      skip: (req) => !usesKey(req),
      requestWasSuccessful: (_req, res) => !res.locals.apiKeyRejected,
      message: tooMany,
    }),
    perKey: rateLimit({
      windowMs: 60 * 1000,
      limit: limits.perKeyPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => !req.auth?.apiKey,
      keyGenerator: (req: Request) => req.auth!.apiKey!.id,
      validate: { keyGeneratorIpFallback: false },
      message: { message: 'Too many requests for this API key. Please slow down.' },
    }),
  };
}
