import { Router } from 'express';
import { createKey, listApiKeys, revokeKey } from '../controllers/apiKey.controller.js';

// Mounted behind requireAuth: keys are managed from a logged-in session only, never with a key.
const router = Router();
router.get('/', listApiKeys);
router.post('/', createKey);
router.delete('/:id', revokeKey);

export default router;
