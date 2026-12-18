import * as cron from "node-cron";
import { ApiConfigModel } from "../models/apiConfig.models.js";
import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";
import { executeApiTest } from "./apiExecuter.js";

let task: cron.ScheduledTask | null = null;
let isRunning = false;

/** Up means any HTTP answer below 500, so 401 and 404 count as up. 5xx and no answer are down. */
export function isUpStatus(statusCode: number | null | undefined): boolean {
  return typeof statusCode === "number" && statusCode >= 200 && statusCode < 500;
}

/** Checks every configured API once and stores one log per API. Skips if the previous cycle is still running. */
export async function runMonitoringCycle(): Promise<void> {
  if (isRunning) {
    console.warn("⚠️ Previous monitoring cycle still running. Skipping...");
    return;
  }

  isRunning = true;
  console.log("⏱ Cron triggered at", new Date().toISOString());

  try {
    const apiConfigs = await ApiConfigModel.find();
    console.log("📦 API configs found:", apiConfigs.length);

    const resuljs = await Promise.allSettled(
      apiConfigs.map(async (config) => {
        const startedAt = Date.now();
        try {
          const result = await executeApiTest({
            method: config.method,
            url: config.url,
            headers: Object.fromEntries(config.headers || []),
            queryParams: Object.fromEntries(config.queryParams || []),
            body: config.body,
            timeOutMs: config.timeOutMs,
          });

          const statusCode = result.statusCode;
          const isUp = isUpStatus(statusCode);

          await ApiMonitorLogModel.create({
            apiConfigId: config._id,
            isUp,
            statusCode,
            responseTime: result.responseTime, // use executor timing
            error: result.error?.message || null,
            checkedAt: new Date(),
          });

          console.log(
            `✅ ${config.name} | ${statusCode} | up=${isUp} | ${result.responseTime}ms`
          );
        } catch (err: any) {
          await ApiMonitorLogModel.create({
            apiConfigId: config._id,
            isUp: false,
            statusCode: null,
            responseTime: Date.now() - startedAt,
            error: err.message || "Unknown error",
            checkedAt: new Date(),
          });

          console.log(`❌ ${config.name} | ERROR: ${err.message}`);
        }
      })
    );

    const rejected = resuljs.filter((r) => r.status === "rejected").length;
    if (rejected > 0) console.warn(`⚠️ ${rejected} monitoring tasks rejected`);

    console.log("✅ Monitoring cycle finished");
  } catch (err) {
    console.error("🔥 Monitoring cycle failed:", err);
  } finally {
    isRunning = false;
  }
}

export function startApiMonitoringService() {
  if (task) {
    console.warn("⚠️ Monitoring already started");
    return;
  }

  console.log("🟢 Starting API monitoring service");

  task = cron.schedule("* * * * *", runMonitoringCycle);
  task.start();
}
