import { apiClient } from "./apiClient";
import type { MonitorLog } from "@/types/logs";

export interface LogsPage {
  logs: MonitorLog[];
  /** Pass as `before` to get the next (older) page; null on the last page. */
  nextCursor: string | null;
  /** Everything the filters match, not just this page. */
  total: number;
}

export interface LogFilters {
  apiConfigId: string;
  limit?: number;
  before?: string;
  status?: "up" | "down";
  /** Slower than this many ms */
  minResponseMs?: number;
  /** No slower than this many ms */
  maxResponseMs?: number;
  /** ISO dates */
  from?: string;
  to?: string;
  /** Text to look for in the error message */
  q?: string;
}

/** One page of a monitor's check logs, newest first. The database does the filtering. */
export async function getLogsPage(filters: LogFilters): Promise<LogsPage> {
  const res = await apiClient.get<LogsPage>("/api/monitor/logs", { params: filters });
  return res.data;
}

/** The latest few logs, for sparklines. */
export async function getMonitorLogs(apiConfigId: string, limit = 50): Promise<MonitorLog[]> {
  return (await getLogsPage({ apiConfigId, limit })).logs;
}
