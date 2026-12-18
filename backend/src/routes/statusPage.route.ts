import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  deleteMyStatusPage,
  getMyStatusPage,
  getPublicBadge,
  getPublicStatusPage,
  saveMyStatusPage,
} from '../controllers/statusPage.controller.js';
import { requireAuth } from '../middlewares/auth.js';

/** The account's own page settings: needs a login. Mounted at /api/status-page. */
export const statusPageRouter = Router();
statusPageRouter.get('/', requireAuth, getMyStatusPage);
statusPageRouter.put('/', requireAuth, saveMyStatusPage);
statusPageRouter.delete('/', requireAuth, deleteMyStatusPage);

/** What visitors can open: no login, rate limited per address. Mounted at /api/public/status. */
export function createPublicStatusRouter(limitPerMinute = 120) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: limitPerMinute,
      standardHeaders: true,
      legacyHeaders: false,
      message: { message: 'Too many requests. Please slow down.' },
    })
  );
  router.get('/:slug', getPublicStatusPage);
  router.get('/:slug/badge.svg', getPublicBadge);
  return router;
}
