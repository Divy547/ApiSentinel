import type { AuthContext } from '../services/session.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth. */
      auth?: AuthContext;
    }
  }
}

export {};
