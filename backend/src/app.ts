import express from 'express';
import type { Application } from 'express';
import testRoute from './routes/test.route.js';
import apiConfigRoutes from './routes/apiConfig.route.js';
import apiMonitorRoutes from "./routes/apiMonitorLog.route.js";
import settingsRoute from "./routes/settings.route.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import cors from "cors";
import mongoose from "mongoose";

const app: Application = express();

// Browsers send Origin without a trailing slash, so strip any from the config.
const allowedOrigins = (process.env.CLIENT_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  })
);

app.use(express.json({ limit: '100kb' }));

// Liveness probe for hosts and uptime pingers. It answers 200 whenever the process
// is up, so a database outage does not make a host restart the service.
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    db: mongoose.connection.readyState === 1 ? "up" : "down",
    uptimeSec: Math.round(process.uptime()),
  });
});

app.use('/api', testRoute);
app.use("/api/settings", settingsRoute);
app.use('/api/configs', apiConfigRoutes);
app.use("/api/monitor", apiMonitorRoutes);
app.use(errorHandler);

export default app; 
