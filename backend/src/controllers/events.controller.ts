import type { Request, Response } from 'express';
import { DEMO_MAX_STREAMS, isDemo } from '../config/demo.js';
import { getActiveLiveEventBus, TICKET_TTL_SECONDS } from '../services/liveEvents.service.js';
import { getActiveSseHub } from '../services/sseHub.js';

/** POST /api/events/ticket: a one-time ticket for opening the event stream. */
export async function createStreamTicket(req: Request, res: Response) {
  const bus = getActiveLiveEventBus();
  if (!bus) return res.status(503).json({ message: 'Live updates are not available' });
  try {
    const ticket = await bus.issueTicket(req.auth!.userId);
    res.json({ ticket, expiresInSec: TICKET_TTL_SECONDS });
  } catch {
    res.status(503).json({ message: 'Live updates are not available' });
  }
}

/**
 * GET /api/events/stream?ticket=...: the account's live events as Server-Sent Events.
 * The browser calls this address directly, so it has no session cookie: the ticket, issued
 * to a logged-in browser a moment earlier and good for one use, says who it is.
 */
export async function openStream(req: Request, res: Response) {
  const bus = getActiveLiveEventBus();
  const hub = getActiveSseHub();
  if (!bus || !hub) return res.status(503).json({ message: 'Live updates are not available' });

  let userId: string | null;
  try {
    userId = await bus.redeemTicket(req.query.ticket);
  } catch {
    return res.status(503).json({ message: 'Live updates are not available' });
  }
  if (!userId) return res.status(401).json({ message: 'Invalid or expired ticket' });
  // Every demo visitor is the same account, so it gets more room than a normal one.
  if (!hub.attach(userId, req, res, isDemo(userId) ? DEMO_MAX_STREAMS : undefined)) {
    return res.status(429).json({ message: 'Too many open live connections' });
  }
}
