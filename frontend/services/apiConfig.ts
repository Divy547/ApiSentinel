import { apiClient } from "./apiClient";
import type { RulesPayload } from "@/utils/rulesForm";
import type { MonitorLog } from "@/types/logs";

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

type KVObj = Record<string, string>;


/** A monitor as the API returns it. Header values arrive as "********". */
export interface Monitor {
    _id: string;
    name: string;
    method: HttpMethod;
    url: string;
    headers?: KVObj;
    queryParams?: KVObj;
    body?: unknown;
    rules?: RulesPayload;
    paused?: boolean;
    intervalMin?: number;
    failuresToOpen?: number;
    successesToClose?: number;
    alertsEnabled?: boolean;
    sslWarnings?: boolean;
    alertChannelIds?: string[] | null;
    /** When the HTTPS certificate expires, as seen on the latest check. */
    sslExpiresAt?: string;
}

export interface MonitorWithStatus extends Monitor {
    /** The newest check; null before the first one. */
    latest: MonitorLog | null;
}

export interface ApiConfigPayload {
    name: string;
    method: HttpMethod;
    url: string;
    headers: KVObj;
    queryParams: KVObj;
    body?: unknown;
    /** Minutes between checks: 1, 5, 15 or 30. */
    intervalMin?: number;
    /** Failed checks in a row that open an incident (1 to 10, default 3). */
    failuresToOpen?: number;
    /** Good checks in a row that close it again (1 to 10, default 2). */
    successesToClose?: number;
    /** Whether alerts are sent for this monitor. */
    alertsEnabled?: boolean;
    /** Warn before the HTTPS certificate expires (default true). */
    sslWarnings?: boolean;
    /** The channels to use; null means every enabled channel of the account. */
    alertChannelIds?: string[] | null;
    /** Response checks. `{}` clears them. */
    rules?: RulesPayload;
}

export const INTERVAL_OPTIONS = [1, 5, 15, 30] as const;
export const THRESHOLD_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export async function createApiConfig(payload: ApiConfigPayload) {
    return (await apiClient.post("/api/configs", payload)).data;
}

export async function updateApiConfig(id: string, payload: ApiConfigPayload) {
    return (await apiClient.put(`/api/configs/${id}`, payload)).data;
}

export async function deleteApiConfig(id: string) {
    return (await apiClient.delete(`/api/configs/${id}`)).data;
}


export async function getConfigsWithStatus(): Promise<MonitorWithStatus[]> {
    const res = await apiClient.get<MonitorWithStatus[]>("/api/configs/with-status");
    return res.data;
}

export async function pauseApiConfig(id: string) {
    return (await apiClient.post(`/api/configs/${id}/pause`)).data;
}

export async function resumeApiConfig(id: string) {
    return (await apiClient.post(`/api/configs/${id}/resume`)).data;
}

export interface TestFailure {
    rule: string;
    expected: string;
    actual: string;
    message: string;
}

export interface TestResult {
    success: boolean;
    statusCode: number | null;
    responseTime: number;
    data: unknown;
    bodyTruncated: boolean;
    error: null | { type: string; message: string };
    isUp: boolean;
    failures: TestFailure[];
}

export interface TestRequest {
    method: HttpMethod;
    url: string;
    headers: KVObj;
    queryParams: KVObj;
    body?: unknown;
    rules?: RulesPayload;
    /** For a saved monitor: lets "********" headers stand for their saved values. */
    configId?: string;
}

/** Runs the request once, without saving anything, and reports what a monitor would conclude. */
export async function testApi(request: TestRequest): Promise<TestResult> {
    return (await apiClient.post("/api/test", request)).data;
}

export interface ImportPayload {
    /** The file's text (JSON or YAML). */
    source: string;
    dryRun: boolean;
    includeUnsafeMethods: boolean;
    intervalMin: number;
    baseUrl?: string;
}

export interface ImportResult {
    format: "postman" | "openapi";
    dryRun: boolean;
    monitors: { id?: string; name: string; method: HttpMethod; url: string }[];
    skipped: { name: string; reason: string }[];
    warnings: string[];
}

/** Creates monitors from a Postman collection or an OpenAPI file; with dryRun only says what it would create. */
export async function importMonitors(payload: ImportPayload): Promise<ImportResult> {
    return (await apiClient.post<ImportResult>("/api/configs/import", payload)).data;
}
