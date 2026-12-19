import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { log } from '../utils/logger.js';

// Asked for all day by machines; a line for each would bury everything else.
const QUIET = ['/health', '/api/demo/'];

/**
 * Gives every request an id, returned as X-Request-Id, and logs one line when it ends. The query string is
 * left out on purpose: it can hold a stream ticket or a search text.
 */
export function requestLog(req: Request, res: Response, next: NextFunction) {
  const started = performance.now();
  const path = req.originalUrl.split('?')[0]!;
  const id = randomUUID();
  res.locals.requestId = id;
  res.set('X-Request-Id', id);
  res.on('close', () => {
    if (QUIET.some((prefix) => path.startsWith(prefix))) return;
    log[res.statusCode >= 500 ? 'warn' : 'info']('request', {
      requestId: id,
      method: req.method,
      path,
      status: res.statusCode,
      ms: Math.round(performance.now() - started),
      userId: req.auth?.userId,
    });
  });
  next();
}
