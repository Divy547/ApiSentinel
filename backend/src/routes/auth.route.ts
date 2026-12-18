import { Router } from 'express';
import { login, logout, me, signup } from '../controllers/auth.controller.js';
import { requireAuth } from '../middlewares/auth.js';
import { createAuthLimiters, DEFAULT_AUTH_LIMITS } from '../middlewares/rateLimit.js';
import type { AuthLimits } from '../middlewares/rateLimit.js';

export function createAuthRouter(limits: AuthLimits = DEFAULT_AUTH_LIMITS) {
  const limiters = createAuthLimiters(limits);
  const router = Router();

  router.post('/signup', limiters.signup, signup);
  router.post('/login', limiters.loginByIp, limiters.loginByEmail, login);
  router.post('/logout', requireAuth, logout);
  router.get('/me', requireAuth, me);

  return router;
}
