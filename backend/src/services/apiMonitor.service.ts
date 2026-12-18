import { ApiConfigModel } from "../models/apiConfig.models.js";
import { ApiMonitorLogModel } from "../models/apiMonitorLog.model.js";
import { executeApiTest } from "./apiExecuter.js";

/** Up means any HTTP answer below 500, so 401 and 404 count as up. 5xx and no answer are down. */
export function isUpStatus(statusCode: number | null | undefined): boolean {
  return typeof statusCode === "number" && statusCode >= 200 && statusCode < 500;
}

export type CheckOutcome =
  | { status: "skipped"; reason: "missing" | "paused" }
  | { status: "duplicate" }
  | { status: "recorded"; isUp: boolean; statusCode: number | null; responseTime: number };

/**
 * Checks one monitor once and stores one log. `slot` is the scheduled time of this check:
 * a second check for the same slot (a retry, or another worker) is dropped by the unique index.
 * Throws only for unexpected failures such as a database error, so the job can be retried.
 */
export async function checkMonitor(configId: string, slot?: Date): Promise<CheckOutcome> {
  const config = await ApiConfigModel.findById(configId);
  if (!config) return { status: "skipped", reason: "missing" };
  if (config.paused) return { status: "skipped", reason: "paused" };

  const startedAt = Date.now();
  let statusCode: number | null;
  let responseTime: number;
  let error: string | null;
  try {
    const result = await executeApiTest({
      method: config.method,
      url: config.url,
      headers: Object.fromEntries(config.headers || []),
      queryParams: Object.fromEntries(config.queryParams || []),
      body: config.body,
      timeOutMs: config.timeOutMs,
    });
    statusCode = result.statusCode;
    responseTime = result.responseTime; // executor timing
    error = result.error?.message || null;
  } catch (err: any) {
    statusCode = null;
    responseTime = Date.now() - startedAt;
    error = err?.message || "Unknown error";
  }

  const isUp = isUpStatus(statusCode);
  try {
    await ApiMonitorLogModel.create({
      apiConfigId: config._id,
      isUp,
      statusCode,
      responseTime,
      error,
      checkedAt: new Date(),
      slot,
    });
  } catch (err: any) {
    if (err?.code === 11000) return { status: "duplicate" };
    throw err;
  }
  return { status: "recorded", isUp, statusCode, responseTime };
}
