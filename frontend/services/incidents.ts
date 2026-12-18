import { apiClient } from "./apiClient";
import type { Delivery } from "./alerts";

export type IncidentStatus = "open" | "resolved";

export interface Incident {
    id: string;
    apiConfigId: string;
    /** null when the monitor no longer exists */
    monitorName: string | null;
    monitorUrl: string | null;
    status: IncidentStatus;
    startedAt: string;
    openedAt: string;
    resolvedAt: string | null;
    durationMs: number;
    cause: string;
}

export interface IncidentEvent {
    type: "first_failure" | "opened" | "alert_sent" | "alert_failed" | "alert_held" | "recovered";
    at: string;
    message: string;
}

export interface IncidentCheck {
    _id: string;
    isUp: boolean;
    statusCode: number | null;
    responseTime: number;
    error: string | null;
    checkedAt: string;
}

export interface IncidentDetail extends Incident {
    events: IncidentEvent[];
    failedChecks: number;
    totalChecks: number;
    /** Newest first; at most 200. */
    checks: IncidentCheck[];
    /** The alerts sent about this incident, and what became of each. */
    alerts: Delivery[];
}

export async function getIncidents(params: { status?: IncidentStatus; apiConfigId?: string; limit?: number } = {}) {
    const res = await apiClient.get<Incident[]>("/api/incidents", { params });
    return res.data;
}

export async function getIncident(id: string) {
    const res = await apiClient.get<IncidentDetail>(`/api/incidents/${encodeURIComponent(id)}`);
    return res.data;
}
