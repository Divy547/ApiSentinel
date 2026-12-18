import { apiClient } from "./apiClient";

export interface StatusPageSettings {
  slug: string;
  title: string;
  enabled: boolean;
  monitors: Array<{ id: string; displayName: string | null }>;
  updatedAt: string;
}

export interface StatusPagePayload {
  slug: string;
  title: string;
  enabled: boolean;
  monitors: Array<{ id: string; displayName?: string }>;
}

export async function getMyStatusPage(): Promise<StatusPageSettings | null> {
  return (await apiClient.get("/api/status-page")).data;
}

export async function saveMyStatusPage(payload: StatusPagePayload): Promise<StatusPageSettings> {
  return (await apiClient.put("/api/status-page", payload)).data;
}

export async function deleteMyStatusPage(): Promise<void> {
  await apiClient.delete("/api/status-page");
}

export type MonitorState = "operational" | "outage" | "unknown";
export type OverallState = "operational" | "partial_outage" | "outage" | "unknown";

/** What the public endpoint returns. It holds no URL, header, error text or id. */
export interface PublicStatus {
  title: string;
  overall: OverallState;
  generatedAt: string;
  monitors: Array<{
    name: string;
    state: MonitorState;
    uptimePct: number | null;
    days: Array<{ date: string; uptimePct: number | null }>;
  }>;
  incidents: Array<{
    monitor: string;
    status: "open" | "resolved";
    startedAt: string;
    resolvedAt: string | null;
  }>;
}
