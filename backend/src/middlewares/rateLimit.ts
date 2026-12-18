import rateLimit from "express-rate-limit";
import type { Request } from "express";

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

export interface AuthLimits {
  /** Sign-ups per IP per hour. */
  signupPerHour: number;
  /** Login attempts per IP per 15 minutes. */
  loginPerIp: number;
  /** Failed-or-not login attempts per email per 15 minutes. */
  loginPerEmail: number;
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
