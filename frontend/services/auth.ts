import { apiClient } from "./apiClient";

export interface AuthUser {
  id: string;
  email: string;
}

export interface AuthResult {
  user: AuthUser;
  csrfToken: string;
}

export async function signup(email: string, password: string): Promise<AuthResult> {
  return (await apiClient.post("/api/auth/signup", { email, password })).data;
}

export async function login(email: string, password: string): Promise<AuthResult> {
  return (await apiClient.post("/api/auth/login", { email, password })).data;
}

export async function logout(): Promise<void> {
  await apiClient.post("/api/auth/logout");
}

export async function fetchMe(): Promise<AuthResult> {
  return (await apiClient.get("/api/auth/me")).data;
}
