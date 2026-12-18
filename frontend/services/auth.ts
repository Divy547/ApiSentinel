import { apiClient } from "./apiClient";

export interface AuthUser {
  id: string;
  email: string;
  /** The owner of the address clicked the link in the verification email. Email alerts need it. */
  emailVerified: boolean;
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

export async function verifyEmail(token: string): Promise<void> {
  await apiClient.post("/api/auth/verify-email", { token });
}

export async function resendVerification(): Promise<{ message: string }> {
  return (await apiClient.post("/api/auth/resend-verification")).data;
}

export async function forgotPassword(email: string): Promise<void> {
  await apiClient.post("/api/auth/forgot-password", { email });
}

export async function resetPassword(token: string, password: string): Promise<void> {
  await apiClient.post("/api/auth/reset-password", { token, password });
}
