import { errorText, log } from './logger.js';
import { redact } from './redact.js';

// Problems in API Sentinel itself (never a monitored API being down) are logged and, when SENTRY_DSN is set,
// sent to Sentry. Only the error is sent: no request, header, cookie, user or breadcrumb.

const REPEAT_AFTER_MS = 10 * 60 * 1000;
const MAX_REMEMBERED = 500;

type Sentry = typeof import('@sentry/node');
let sentry: Sentry | null = null;
const lastSent = new Map<string, number>();

/** Loads the Sentry library only when it is wanted: it takes memory a small server can use better. */
export async function initErrorTracking(dsn: string | undefined, environment = process.env.NODE_ENV): Promise<void> {
  if (!dsn) return;
  const library = await import('@sentry/node');
  library.init({
    dsn,
    environment: environment || 'development',
    release: process.env.RENDER_GIT_COMMIT,
    defaultIntegrations: false,
    integrations: [library.linkedErrorsIntegration()],
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    beforeSend(event) {
      for (const value of event.exception?.values ?? []) if (value.value) value.value = redact(value.value);
      delete event.request;
      delete event.user;
      delete event.breadcrumbs;
      delete event.server_name;
      return event;
    },
  });
  sentry = library;
}

/** True when this error should be sent now: the same one at most every 10 minutes, so an outage cannot use up the quota. */
export function shouldSend(key: string, now = Date.now()): boolean {
  const last = lastSent.get(key);
  if (last !== undefined && now - last < REPEAT_AFTER_MS) return false;
  if (lastSent.size >= MAX_REMEMBERED) lastSent.clear();
  lastSent.set(key, now);
  return true;
}

/** Logs an unexpected error and reports it. `msg` says what failed and is also how repeats are recognised. */
export function reportError(msg: string, err: unknown, fields: Record<string, string | number | undefined> = {}): void {
  log.error(msg, { ...fields, err });
  if (sentry && shouldSend(`${msg}|${errorText(err)}`)) {
    sentry.captureException(err instanceof Error ? err : new Error(String(err)), { tags: { area: msg }, extra: fields });
  }
}

/** Waits for reports that are still being sent, before the process ends. */
export async function flushErrors(): Promise<void> {
  await sentry?.flush(2000).catch(() => false);
}
