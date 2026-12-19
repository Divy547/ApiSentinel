import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { DEMO_APIS } from '../services/demoApis.js';

/** The other end of the demo: the sample APIs its monitors call, and the address its alerts go to. Public, and holds no data. */
export function createDemoRouter(): Router {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: { message: 'Too many requests. Please slow down.' },
    })
  );

  router.get('/apis/:key', (req, res) => {
    const api = DEMO_APIS.find((a) => a.key === req.params.key);
    if (!api) return res.status(404).json({ message: 'No such sample API' });
    const { status, body, delayMs } = api.answer(Date.now());
    const timer = setTimeout(() => res.status(status).set('Cache-Control', 'no-store').json(body), delayMs);
    res.on('close', () => clearTimeout(timer));
  });
  router.post('/hook', (_req, res) => {
    res.status(204).end();
  });
  return router;
}
