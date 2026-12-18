import { Router } from 'express';
import { createWindow, deleteWindow, listWindows, updateWindow } from '../controllers/maintenance.controller.js';

const router = Router();
router.get('/', listWindows);
router.post('/', createWindow);
router.put('/:id', updateWindow);
router.delete('/:id', deleteWindow);

export default router;
