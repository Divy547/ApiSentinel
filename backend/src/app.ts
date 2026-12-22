import express from 'express';
import type { Application } from 'express';
import testRoute from './routes/test.route.js';
import apiConfigRoutes from './routes/apiConfig.route.js';
import apiMonitorRoutes from "./routes/apiMonitorLog.route.js";
import settingsRoute from "./routes/settings.route.js";
import incidentRoutes from "./routes/incident.route.js";
import alertRoutes from "./routes/alert.route.js";
import statsRoutes from "./routes/stats.route.js";
import eventsRoutes from "./routes/events.route.js";
import { createPublicStatusRouter, statusPageRouter } from "./routes/statusPage.route.js";
import { createPingRouter } from "./routes/ping.route.js";
import type { PingLimits } from "./routes/ping.route.js";
import { requestLog } from "./middlewares/requestLog.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createAuthRouter } from "./routes/auth.route.js";
import { hasBearer, originCheck, requireAuth, requireSessionOrKey } from "./middlewares/auth.js";
import { createApiKeyLimiters, DEFAULT_API_KEY_LIMITS, DEFAULT_AUTH_LIMITS, importLimiter } from "./middlewares/rateLimit.js";
import type { ApiKeyLimits, AuthLimits } from "./middlewares/rateLimit.js";
import apiKeyRoutes from "./routes/apiKey.route.js";
import { createDemoRouter } from "./routes/demo.route.js";
import maintenanceRoutes from "./routes/maintenance.route.js";
import { createDocsRouter } from "./routes/docs.route.js";
import { importMonitors } from "./controllers/import.controller.js";
import mongoose from "mongoose";

// Browsers send Origin without a trailing slash, so strip any from the config.
const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

// The routes an API key may use. Everything else needs a login session.
const KEY_ROUTE_PREFIXES = ["/api/configs", "/api/monitor", "/api/incidents", "/api/stats", "/api/maintenance"];
const isKeyRoute = (path: string) => KEY_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

/** The most an import request may carry (a Postman collection or OpenAPI file). */
const IMPORT_BODY_LIMIT = "1mb";

export interface AppOptions {
  /** Overrides the login and sign-up rate limits. Tests use this. */
  authLimits?: AuthLimits;
  /** Requests per minute and address for the public status pages. Tests use this. */
  publicStatusLimit?: number;
  /** Overrides the limits for requests made with an API key. Tests use this. */
  apiKeyLimits?: ApiKeyLimits;
  /** Overrides the limits for page pings. Tests use this. */
  pingLimits?: PingLimits;
}

export function createApp(options: AppOptions = {}): Application {
  const app: Application = express();
  app.use(requestLog);

  // Called by pages on other sites, so it comes before the CORS and origin rules. It uses no cookie and no input.
  app.use("/api/public/ping", createPingRouter(options.pingLimits));

  app.use(
    cors({
      origin: allowedOrigins,
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
      credentials: true,
    })
  );

  const keyLimiters = createApiKeyLimiters(options.apiKeyLimits ?? DEFAULT_API_KEY_LIMITS);
  const sessionOrKey = [keyLimiters.failed, requireSessionOrKey, keyLimiters.perKey];
  const originGuard = originCheck(allowedOrigins, (req) => hasBearer(req) && isKeyRoute(req.path));

  // Importing takes a whole Postman or OpenAPI file, which is larger than any other request, so it has its own
  // body limit. It is mounted before the general parser and checks the login first: a stranger cannot make
  // the server read a megabyte.
  app.post(
    "/api/configs/import",
    cookieParser(),
    originGuard,
    ...sessionOrKey,
    importLimiter,
    express.json({ limit: IMPORT_BODY_LIMIT }),
    importMonitors
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(originGuard);

  // Liveness probe for hosts and uptime pingers. It answers 200 whenever the process
  // is up, so a database outage does not make a host restart the service.
  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      db: mongoose.connection.readyState === 1 ? "up" : "down",
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // The API description and its docs page: public.
  app.use("/api", createDocsRouter());
  app.use("/api/demo", createDemoRouter());
  app.use("/api/auth", createAuthRouter(options.authLimits ?? DEFAULT_AUTH_LIMITS));
  // Everything below needs a logged-in user, and every query is scoped to that user.
  app.use('/api', testRoute);
  app.use("/api/settings", requireAuth, settingsRoute);
  app.use("/api/alerts", requireAuth, alertRoutes);
  // API keys are created and revoked from a session only; a key can never manage keys.
  app.use("/api/keys", requireAuth, apiKeyRoutes);
  // The routes a script may also call with an API key: monitors, their checks, incidents, statistics and maintenance windows.
  app.use('/api/configs', sessionOrKey, apiConfigRoutes);
  app.use("/api/monitor", sessionOrKey, apiMonitorRoutes);
  app.use("/api/incidents", sessionOrKey, incidentRoutes);
  app.use("/api/stats", sessionOrKey, statsRoutes);
  app.use("/api/maintenance", sessionOrKey, maintenanceRoutes);
  // Live updates: the ticket route checks the session itself; the stream is opened with a ticket.
  app.use("/api/events", eventsRoutes);
  app.use("/api/status-page", statusPageRouter);
  // Public status pages: no login, cacheable.
  app.use("/api/public/status", createPublicStatusRouter(options.publicStatusLimit));
  app.use(errorHandler);

  return app;
}

export default createApp();
