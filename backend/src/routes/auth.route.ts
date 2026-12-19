import { Router } from 'express';
import { forgotPassword, login, logout, me, openDemo, updateMe, resendVerification, resetPassword, signup, verifyEmail } from '../controllers/auth.controller.js';
import { requireAuth } from '../middlewares/auth.js';
import { createAuthLimiters, DEFAULT_AUTH_LIMITS } from '../middlewares/rateLimit.js';
import type { AuthLimits } from '../middlewares/rateLimit.js';

export function createAuthRouter(limits: AuthLimits = DEFAULT_AUTH_LIMITS) {
  const limiters = createAuthLimiters(limits);
  const router = Router();

  router.post('/signup', limiters.signup, signup);
  router.post('/login', limiters.loginByIp, limiters.loginByEmail, login);
  router.post('/demo', limiters.demo, openDemo);
  router.post('/logout', requireAuth, logout);
  router.get('/me', requireAuth, me);
  router.patch('/me', requireAuth, updateMe);

  // Email verification and password reset. The token in the body is the proof of who is asking.
  router.post('/verify-email', limiters.tokenByIp, verifyEmail);
  router.post('/resend-verification', requireAuth, limiters.resend, resendVerification);
  router.post('/forgot-password', limiters.forgotByIp, limiters.forgotByEmail, forgotPassword);
  router.post('/reset-password', limiters.tokenByIp, resetPassword);

  return router;
}
