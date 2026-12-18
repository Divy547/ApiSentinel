import { Router } from 'express';
import {
  createChannel,
  deleteChannel,
  listChannels,
  listDeliveries,
  rotateSecret,
  testChannel,
  updateChannel,
} from '../controllers/alert.controller.js';
import { testAlertLimiter } from '../middlewares/rateLimit.js';

const router = Router();

router.get('/channels', listChannels);
router.post('/channels', createChannel);
router.put('/channels/:id', updateChannel);
router.delete('/channels/:id', deleteChannel);
router.post('/channels/:id/rotate-secret', rotateSecret);
router.post('/channels/:id/test', testAlertLimiter, testChannel);
router.get('/deliveries', listDeliveries);

export default router;
