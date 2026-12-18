import { apiClient } from "./apiClient";

export type StatsRange = "24h" | "7d" | "30d";

export interface Stats {
  checks: number;
  failures: number;
  /** Percent of checks that were up. null when there were no checks. */
  uptimePct: number | null;
  /** Over checks that got an answer. null when none did. */
  avgResponseMs: number | null;
  p95ResponseMs: number | null;
  maxResponseMs: number | null;
}

export interface HistoryPoint extends Stats {
  /** Start of the hour or day (UTC), ISO. */
  at: string;
}

interface Window {
  range: StatsRange;
  from: string;
  to: string;
  resolution: "hour" | "day";
}

export interface MonitorStats extends Window {
  totals: Stats;
  points: HistoryPoint[];
}

export interface Overview extends Window {
  totals: Stats;
  monitors: ({ apiConfigId: string } & Stats)[];
  points: HistoryPoint[];
}

export async function getOverview(range: StatsRange = "24h") {
  return (await apiClient.get<Overview>("/api/stats/overview", { params: { range } })).data;
}

export async function getMonitorStats(id: string, range: StatsRange) {
  return (await apiClient.get<MonitorStats>(`/api/stats/monitors/${encodeURIComponent(id)}`, { params: { range } })).data;
}
