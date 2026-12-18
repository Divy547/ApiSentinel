import { apiClient } from "./apiClient";

export type WindowState = "upcoming" | "active" | "ended";

export interface MaintenanceWindow {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  /** Empty means every monitor. */
  apiConfigIds: string[];
  state: WindowState;
  createdAt: string;
}

export interface MaintenancePayload {
  name: string;
  /** Omitted: starts now. */
  startsAt?: string;
  endsAt: string;
  apiConfigIds: string[];
}

export async function getMaintenanceWindows(): Promise<MaintenanceWindow[]> {
  return (await apiClient.get<MaintenanceWindow[]>("/api/maintenance")).data;
}

export async function createMaintenanceWindow(payload: MaintenancePayload): Promise<MaintenanceWindow> {
  return (await apiClient.post<MaintenanceWindow>("/api/maintenance", payload)).data;
}

export async function deleteMaintenanceWindow(id: string): Promise<void> {
  await apiClient.delete(`/api/maintenance/${id}`);
}
