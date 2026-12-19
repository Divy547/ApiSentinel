type Sentry = typeof import("@sentry/browser");
let loading: Promise<Sentry> | null = null;

const withoutQuery = (url: string) => url.split(/[?#]/)[0];

/**
 * Reports unexpected errors of this site to Sentry when NEXT_PUBLIC_SENTRY_DSN is set; otherwise the
 * library is never downloaded. Addresses lose their query string (a reset link carries its token there),
 * and no user, cookie or breadcrumb is sent.
 */
export function startErrorTracking() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || loading) return;
  loading = import("@sentry/browser").then((Sentry) => {
    Sentry.init({
      dsn,
      environment: process.env.NODE_ENV,
      defaultIntegrations: false,
      integrations: [Sentry.globalHandlersIntegration(), Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      beforeSend(event) {
        event.request = { url: withoutQuery(window.location.href) };
        delete event.user;
        delete event.breadcrumbs;
        return event;
      },
    });
    return Sentry;
  });
  loading.catch(() => undefined); // an ad blocker may refuse it, which must not become an error of its own
}

export function reportError(error: unknown) {
  loading?.then((Sentry) => Sentry.captureException(error)).catch(() => undefined);
}
