import { apiClient } from "./apiClient";
import type { RulesPayload } from "@/utils/rulesForm";

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

export type KVPair = [string, string];
type KVObj = Record<string, string>;


export interface ApiConfigPayload {
    name: string;
    method: HttpMethod;
    url: string;
    headers: KVObj;
    queryParams: KVObj;
    body?: any;
    /** Minutes between checks: 1, 5, 15 or 30. */
    intervalMin?: number;
    /** Response checks. `{}` clears them. */
    rules?: RulesPayload;
}

export const INTERVAL_OPTIONS = [1, 5, 15, 30] as const;

export async function createApiConfig(payload: ApiConfigPayload) {
    return (await apiClient.post("/api/configs", payload)).data;
}

export async function updateApiConfig(id: string, payload: ApiConfigPayload) {
    return (await apiClient.put(`/api/configs/${id}`, payload)).data;
}

export async function deleteApiConfig(id: string) {
    return (await apiClient.delete(`/api/configs/${id}`)).data;
}


export async function getConfigsWithStatus() {
    const res = await apiClient.get("/api/configs/with-status");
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
    body?: any;
    rules?: RulesPayload;
    /** For a saved monitor: lets "********" headers stand for their saved values. */
    configId?: string;
}

/** Runs the request once, without saving anything, and reports what a monitor would conclude. */
export async function testApi(request: TestRequest): Promise<TestResult> {
    return (await apiClient.post("/api/test", request)).data;
}
