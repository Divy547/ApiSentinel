import { apiClient } from "./apiClient";

export type ChannelType = "email" | "discord" | "slack" | "webhook";

export interface AlertChannel {
    id: string;
    type: ChannelType;
    name: string;
    enabled: boolean;
    /** The account address for email, the host for the others. The full address is never returned. */
    hint: string | null;
    /** Email only. */
    verified?: boolean;
    createdAt: string;
}

export interface NewChannel {
    type: Exclude<ChannelType, "email">;
    name: string;
    url: string;
}

export interface TestAlertResult {
    channelId: string;
    channelName: string;
    channelType: ChannelType;
    status: "sent" | "failed" | "skipped" | "pending" | "gone";
    error?: string;
}

export type DeliveryStatus = "pending" | "sent" | "failed" | "skipped";

export interface Delivery {
    id: string;
    kind: "incident_opened" | "incident_resolved" | "test_alert" | "ssl_expiring";
    channelType: ChannelType;
    channelName: string;
    incidentId: string | null;
    status: DeliveryStatus;
    attempts: number;
    error: string | null;
    createdAt: string;
    sentAt: string | null;
}

export async function getChannels() {
    return (await apiClient.get<AlertChannel[]>("/api/alerts/channels")).data;
}

/** A webhook comes back with its signing secret, which is shown only this once. */
export async function createChannel(channel: NewChannel) {
    return (await apiClient.post<AlertChannel & { signingSecret?: string }>("/api/alerts/channels", channel)).data;
}

export async function updateChannel(id: string, changes: { name?: string; enabled?: boolean; url?: string }) {
    return (await apiClient.put<AlertChannel>(`/api/alerts/channels/${id}`, changes)).data;
}

export async function deleteChannel(id: string) {
    await apiClient.delete(`/api/alerts/channels/${id}`);
}

export async function rotateSecret(id: string) {
    return (await apiClient.post<{ signingSecret: string }>(`/api/alerts/channels/${id}/rotate-secret`)).data;
}

export async function testChannel(id: string) {
    return (await apiClient.post<{ results: TestAlertResult[] }>(`/api/alerts/channels/${id}/test`)).data.results;
}

export async function testMonitorAlert(configId: string) {
    return (await apiClient.post<{ results: TestAlertResult[] }>(`/api/configs/${configId}/test-alert`)).data.results;
}

export async function getDeliveries(params: { incidentId?: string; limit?: number } = {}) {
    return (await apiClient.get<Delivery[]>("/api/alerts/deliveries", { params })).data;
}
