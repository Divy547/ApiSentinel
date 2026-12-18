import { apiClient } from "./apiClient";

export type ApiKeyScope = "read" | "write";

export interface ApiKey {
  id: string;
  name: string;
  scope: ApiKeyScope;
  /** The first characters of the key, to tell keys apart. */
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

/** The only response that contains the full key. */
export interface CreatedApiKey extends ApiKey {
  key: string;
}

export async function getApiKeys(): Promise<ApiKey[]> {
  return (await apiClient.get<ApiKey[]>("/api/keys")).data;
}

export async function createApiKey(name: string, scope: ApiKeyScope): Promise<CreatedApiKey> {
  return (await apiClient.post<CreatedApiKey>("/api/keys", { name, scope })).data;
}

export async function revokeApiKey(id: string): Promise<void> {
  await apiClient.delete(`/api/keys/${id}`);
}
