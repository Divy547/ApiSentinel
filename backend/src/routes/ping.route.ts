import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { pingEmail } from '../config/notifyConfig.js';
import { DeliveryError } from '../services/deliveryError.js';
import { sendEmail } from '../services/mail.service.js';
import { log } from '../utils/logger.js';

export interface PingLimits {
  /** Pings per address per hour. */
  perIpPerHour: number;
  /** Emails per 24 hours, from everyone together. Keeps the provider's free quota for sign-ups and alerts. */
  emailsPerDay: number;
}

export const DEFAULT_PING_LIMITS: PingLimits = { perIpPerHour: 3, emailsPerDay: 20 };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Emails the owner of this server when a page on another site is opened. Off unless PING_EMAIL is set.
 * Any site may call it and nothing in the request is read, so a caller decides neither the text nor the
 * recipient. The answer is always the same: it does not say whether an email was sent.
 */
export function createPingRouter(limits: PingLimits = DEFAULT_PING_LIMITS): Router {
  const router = Router();
  let sent: number[] = [];

  router.use((_req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    next();
  });
  router.post(
    '/',
    rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: limits.perIpPerHour,
      standardHeaders: false,
      legacyHeaders: false,
      handler: (_req, res) => void res.status(204).end(),
    }),
    async (_req, res) => {
      res.status(204).end();
      const to = pingEmail();
      if (!to) return;
      const now = Date.now();
      sent = sent.filter((at) => now - at < DAY_MS);
      if (sent.length >= limits.emailsPerDay) return log.warn('Page ping not sent: daily limit reached');
      sent.push(now);
      const at = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(now);
      const subject = 'Someone opened your hidden page';
      const text = `${subject}, at ${at} IST.`;
      const email = { to, subject, text, html: `<p>${text}</p>` };
      try {
        await sendEmail(email).catch((err) => {
          if (err instanceof DeliveryError && err.retryable) return sendEmail(email);
          throw err;
        });
      } catch (err) {
        log.warn('Page ping not sent', { err });
      }
    }
  );
  return router;
}
