import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createStreamTicket, openStream } from '../controllers/events.controller.js';
import { isDemo } from '../config/demo.js';
import { requireAuth } from '../middlewares/auth.js';

const router = Router();

// A browser asks for a ticket on every (re)connect; this stops a loop from hammering Redis.
const ticketLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  // Demo visitors share an account, so they are told apart by address.
  keyGenerator: (req) => (isDemo(req.auth?.userId) ? undefined : req.auth?.userId) ?? req.ip ?? 'unknown',
  validate: { keyGeneratorIpFallback: false },
  message: { message: 'Too many requests. Please slow down.' },
});

// The stream itself is opened with a ticket, not a cookie, so it has no requireAuth.
const streamLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests. Please slow down.' },
});

router.get('/stream', streamLimiter, openStream);
router.post('/ticket', requireAuth, ticketLimiter, createStreamTicket);

export default router;
