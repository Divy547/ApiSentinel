import { Router } from 'express';
import { getMonitorStats, getOverview } from '../controllers/stats.controller.js';

const router = Router();

router.get('/overview', getOverview);
router.get('/monitors/:id', getMonitorStats);

export default router;
