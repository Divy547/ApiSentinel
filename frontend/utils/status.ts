import type { Monitor } from "@/services/apiConfig";
import type { MonitorLog } from "@/types/logs";

export type Status = "ok" | "slow" | "down" | "paused" | "unknown";

/** Slow is decided here only: up, but over the account's own limit. It is never stored. */
export function checkStatus(check: Pick<MonitorLog, "isUp" | "responseTime"> | null | undefined, slowThresholdMs: number): Status {
  if (!check) return "unknown";
  if (!check.isUp) return "down";
  return check.responseTime > slowThresholdMs ? "slow" : "ok";
}

export function monitorStatus(
  monitor: Pick<Monitor, "paused"> & { latest: MonitorLog | null },
  slowThresholdMs: number
): Status {
  return monitor.paused ? "paused" : checkStatus(monitor.latest, slowThresholdMs);
}

export const everyMinutes = (n = 5) => (n === 1 ? "Every minute" : `Every ${n} minutes`);
