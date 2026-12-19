import type { Request, Response } from 'express';
import { z } from 'zod';
import { DEMO_SESSION_TTL_MS, DEMO_USER_ID, demoUrl, isDemo } from '../config/demo.js';
import { UserModel } from '../models/user.model.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../services/password.service.js';
import {
  createSession,
  deleteSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '../services/session.service.js';
import { SettingsModel } from '../models/settings.models.js';
import { deleteAllSessions } from '../services/session.service.js';
import {
  consumeAuthToken,
  createAuthToken,
  RESET_PASSWORD_TTL_MS,
  VERIFY_EMAIL_TTL_MS,
} from '../services/authTokens.service.js';
import { isTimeZone, profileName, profileTimeZone } from '../validation/profile.js';
import { reportError } from '../utils/errorTracking.js';
import { queueAuthEmail, sentAuthEmailRecently } from '../services/notification.service.js';

/** Do not send a second email of the same kind to one account within this time. */
const AUTH_EMAIL_COOLDOWN_MS = 60_000;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

const newPassword = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters');

const signupSchema = z.object({
  name: profileName,
  email,
  password: newPassword,
  // Detected by the browser, not typed. One this server does not know must not stop the sign-up.
  timeZone: z.unknown().optional().transform((value) => (isTimeZone(value) ? value : undefined)),
});

const profileSchema = z
  .object({ name: profileName.optional(), timeZone: profileTimeZone.optional() })
  .refine((p) => p.name !== undefined || p.timeZone !== undefined, 'Nothing to change');

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(128),
});

function cookieOptions(maxAge = SESSION_TTL_MS) {
  return {
    httpOnly: true,
    // The browser only talks to the frontend origin (API calls are proxied through it),
    // so the cookie is first-party and Lax is enough.
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}

interface AccountFields {
  id: string;
  email: string;
  emailVerifiedAt?: Date | null;
  name?: string | null;
  timeZone?: string | null;
}

/** The account as every auth endpoint returns it. */
const accountView = (user: AccountFields) => ({
  id: user.id,
  email: user.email,
  emailVerified: Boolean(user.emailVerifiedAt),
  name: user.name ?? null,
  timeZone: user.timeZone ?? null,
  demo: isDemo(user.id),
});

async function startSession(res: Response, user: AccountFields, status: number, ttlMs = SESSION_TTL_MS) {
  const { token, csrfToken } = await createSession(user.id, ttlMs);
  res.cookie(SESSION_COOKIE, token, cookieOptions(ttlMs));
  res.status(status).json({ user: accountView(user), csrfToken });
}

async function sendVerificationEmail(userId: string) {
  const token = await createAuthToken(userId, 'verify_email', VERIFY_EMAIL_TTL_MS);
  await queueAuthEmail(userId, 'verify_email', token);
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid request';
}

export async function signup(req: Request, res: Response) {
  const parsed = signupSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed.error) });

  const { name, email, password, timeZone } = parsed.data;
  if (await UserModel.exists({ email })) {
    return res.status(409).json({ message: 'An account with this email already exists' });
  }

  let user;
  try {
    user = await UserModel.create({ name, email, timeZone, passwordHash: await hashPassword(password) });
  } catch (err: any) {
    // Two sign-ups with the same email racing past the check above hit the unique index.
    if (err?.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    throw err;
  }
  await SettingsModel.create({ userId: user.id });
  // Signing up must work even if the email provider is down, so a failure here is only logged.
  try {
    await sendVerificationEmail(user.id);
  } catch (err) {
    reportError('Could not queue the verification email', err);
  }
  await startSession(res, user, 201);
}

export async function login(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: 'Email and password are required' });

  const { email, password } = parsed.data;
  const user = await UserModel.findOne({ email });
  // The same answer for an unknown email and a wrong password.
  if (!user) {
    await verifyAgainstDummy(password);
    return res.status(401).json({ message: 'Invalid email or password' });
  }
  if (!(await verifyPassword(user.passwordHash, password))) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }
  await startSession(res, user, 200);
}

/** POST /api/auth/demo: opens the shared, read-only demo account. No password, and no login form leads to it. */
export async function openDemo(_req: Request, res: Response) {
  const user = demoUrl() ? await UserModel.findById(DEMO_USER_ID) : null;
  if (!user) return res.status(503).json({ message: 'The demo is not available right now' });
  await startSession(res, user, 200, DEMO_SESSION_TTL_MS);
}

export async function logout(req: Request, res: Response) {
  await deleteSession(req.cookies?.[SESSION_COOKIE]);
  const { maxAge: _maxAge, ...options } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
  res.json({ message: 'Logged out' });
}

export async function me(req: Request, res: Response) {
  const auth = req.auth!;
  res.json({
    user: { id: auth.userId, email: auth.email, emailVerified: auth.emailVerified, name: auth.name, timeZone: auth.timeZone, demo: isDemo(auth.userId) },
    csrfToken: auth.csrfToken,
  });
}

/** PATCH /api/auth/me { name?, timeZone? }: changes the signed-in account's profile. */
export async function updateMe(req: Request, res: Response) {
  const parsed = profileSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed.error) });
  const changes = Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => value !== undefined));
  const user = await UserModel.findByIdAndUpdate(req.auth!.userId, { $set: changes }, { new: true });
  if (!user) return res.status(404).json({ message: 'Account not found' });
  res.json({ user: accountView(user) });
}

/** POST /api/auth/verify-email { token }: confirms the address the token was sent to. */
export async function verifyEmail(req: Request, res: Response) {
  const userId = await consumeAuthToken(req.body?.token, 'verify_email');
  if (!userId) return res.status(400).json({ message: 'This link is invalid or has expired' });
  await UserModel.updateOne({ _id: userId, emailVerifiedAt: { $exists: false } }, { $set: { emailVerifiedAt: new Date() } });
  res.json({ message: 'Email verified' });
}

/** POST /api/auth/resend-verification: sends the verification email again to the signed-in account. */
export async function resendVerification(req: Request, res: Response) {
  const auth = req.auth!;
  if (auth.emailVerified) return res.json({ message: 'Your email is already verified' });
  if (await sentAuthEmailRecently(auth.userId, 'verify_email', AUTH_EMAIL_COOLDOWN_MS)) {
    return res.status(429).json({ message: 'An email was sent a moment ago. Check your inbox, or try again in a minute.' });
  }
  await sendVerificationEmail(auth.userId);
  res.json({ message: 'Verification email sent' });
}

const FORGOT_ANSWER = { message: 'If an account exists for this email, a reset link is on its way.' };

/** POST /api/auth/forgot-password { email }: always answers the same, so it cannot be used to find accounts. */
export async function forgotPassword(req: Request, res: Response) {
  const parsed = email.safeParse(req.body?.email);
  if (!parsed.success) return res.status(400).json({ message: 'Enter a valid email address' });

  const user = await UserModel.findOne({ email: parsed.data });
  if (user && !isDemo(user.id) && !(await sentAuthEmailRecently(user.id, 'password_reset', AUTH_EMAIL_COOLDOWN_MS))) {
    const token = await createAuthToken(user.id, 'reset_password', RESET_PASSWORD_TTL_MS);
    await queueAuthEmail(user.id, 'password_reset', token);
  }
  res.json(FORGOT_ANSWER);
}

/** POST /api/auth/reset-password { token, password }: sets a new password and signs the account out everywhere. */
export async function resetPassword(req: Request, res: Response) {
  // Check the password first, so a too-short one does not use up the link.
  const password = newPassword.safeParse(req.body?.password);
  if (!password.success) return res.status(400).json({ message: firstIssue(password.error) });

  const userId = await consumeAuthToken(req.body?.token, 'reset_password');
  if (!userId) return res.status(400).json({ message: 'This link is invalid or has expired' });

  const passwordHash = await hashPassword(password.data);
  // Having received the email proves the address is theirs.
  await UserModel.updateOne({ _id: userId }, { $set: { passwordHash } });
  await UserModel.updateOne({ _id: userId, emailVerifiedAt: { $exists: false } }, { $set: { emailVerifiedAt: new Date() } });
  await deleteAllSessions(userId);
  res.json({ message: 'Password changed. Sign in with the new password.' });
}
