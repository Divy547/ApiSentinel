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
import { errorHandler } from "./middlewares/errorHandler.js";
import cors from "cors";
import cookieParser from "cookie-parser";
import { createAuthRouter } from "./routes/auth.route.js";
import { originCheck, requireAuth } from "./middlewares/auth.js";
import { DEFAULT_AUTH_LIMITS } from "./middlewares/rateLimit.js";
import type { AuthLimits } from "./middlewares/rateLimit.js";
import mongoose from "mongoose";

// Browsers send Origin without a trailing slash, so strip any from the config.
const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

export interface AppOptions {
  /** Overrides the login and sign-up rate limits. Tests use this. */
  authLimits?: AuthLimits;
  /** Requests per minute and address for the public status pages. Tests use this. */
  publicStatusLimit?: number;
}

export function createApp(options: AppOptions = {}): Application {
  const app: Application = express();

  app.use(
    cors({
      origin: allowedOrigins,
      methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token"],
      credentials: true,
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(originCheck(allowedOrigins));

  // Liveness probe for hosts and uptime pingers. It answers 200 whenever the process
  // is up, so a database outage does not make a host restart the service.
  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      db: mongoose.connection.readyState === 1 ? "up" : "down",
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.use("/api/auth", createAuthRouter(options.authLimits ?? DEFAULT_AUTH_LIMITS));
  // Everything below needs a logged-in user, and every query is scoped to that user.
  app.use('/api', testRoute);
  app.use("/api/settings", requireAuth, settingsRoute);
  app.use('/api/configs', requireAuth, apiConfigRoutes);
  app.use("/api/monitor", requireAuth, apiMonitorRoutes);
  app.use("/api/incidents", requireAuth, incidentRoutes);
  app.use("/api/alerts", requireAuth, alertRoutes);
  app.use("/api/stats", requireAuth, statsRoutes);
  // Live updates: the ticket route checks the session itself; the stream is opened with a ticket.
  app.use("/api/events", eventsRoutes);
  app.use("/api/status-page", statusPageRouter);
  // Public status pages: no login, cacheable.
  app.use("/api/public/status", createPublicStatusRouter(options.publicStatusLimit));
  app.use(errorHandler);

  return app;
}

export default createApp();
