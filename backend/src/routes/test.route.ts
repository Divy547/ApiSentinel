import { Router } from "express";
import { testApiController } from "../controllers/test.controller.js";
import { requireAuth } from "../middlewares/auth.js";
import { apiRateLimiter } from "../middlewares/rateLimit.js";
const router = Router();

router.post('/test', requireAuth, apiRateLimiter, testApiController);

export default router;