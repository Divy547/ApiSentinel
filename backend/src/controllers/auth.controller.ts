import type { Request, Response } from 'express';
import { z } from 'zod';
import { UserModel } from '../models/user.model.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../services/password.service.js';
import {
  createSession,
  deleteSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '../services/session.service.js';
import { SettingsModel } from '../models/settings.models.js';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

const signupSchema = z.object({
  email,
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128, 'Password must be at most 128 characters'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(128),
});

function cookieOptions() {
  return {
    httpOnly: true,
    // The browser only talks to the frontend origin (API calls are proxied through it),
    // so the cookie is first-party and Lax is enough.
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

async function startSession(res: Response, user: { id: string; email: string }, status: number) {
  const { token, csrfToken } = await createSession(user.id);
  res.cookie(SESSION_COOKIE, token, cookieOptions());
  res.status(status).json({ user: { id: user.id, email: user.email }, csrfToken });
}

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'Invalid request';
}

export async function signup(req: Request, res: Response) {
  const parsed = signupSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ message: firstIssue(parsed.error) });

  const { email, password } = parsed.data;
  if (await UserModel.exists({ email })) {
    return res.status(409).json({ message: 'An account with this email already exists' });
  }

  let user;
  try {
    user = await UserModel.create({ email, passwordHash: await hashPassword(password) });
  } catch (err: any) {
    // Two sign-ups with the same email racing past the check above hit the unique index.
    if (err?.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    throw err;
  }
  await SettingsModel.create({ userId: user.id });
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

export async function logout(req: Request, res: Response) {
  await deleteSession(req.cookies?.[SESSION_COOKIE]);
  const { maxAge: _maxAge, ...options } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, options);
  res.json({ message: 'Logged out' });
}

export async function me(req: Request, res: Response) {
  const auth = req.auth!;
  res.json({ user: { id: auth.userId, email: auth.email }, csrfToken: auth.csrfToken });
}
