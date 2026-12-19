import { apiClient } from "./apiClient";

export interface AuthUser {
  id: string;
  email: string;
  /** The owner of the address clicked the link in the verification email. Email alerts need it. */
  emailVerified: boolean;
  /** Accounts made before names existed have none until the owner adds one. */
  name: string | null;
  /** IANA name, for example "Asia/Kolkata". */
  timeZone: string | null;
  /** The shared demo account, which cannot change anything. */
  demo: boolean;
}

export interface SignupDetails {
  name: string;
  email: string;
  password: string;
  timeZone?: string;
}

export interface AuthResult {
  user: AuthUser;
  csrfToken: string;
}

export async function signup(details: SignupDetails): Promise<AuthResult> {
  return (await apiClient.post("/api/auth/signup", details)).data;
}

export async function login(email: string, password: string): Promise<AuthResult> {
  return (await apiClient.post("/api/auth/login", { email, password })).data;
}

export async function openDemo(): Promise<AuthResult> {
  return (await apiClient.post("/api/auth/demo")).data;
}

export async function logout(): Promise<void> {
  await apiClient.post("/api/auth/logout");
}

export async function fetchMe(): Promise<AuthResult> {
  return (await apiClient.get("/api/auth/me")).data;
}

export async function updateProfile(changes: { name?: string; timeZone?: string }): Promise<AuthUser> {
  return (await apiClient.patch<{ user: AuthUser }>("/api/auth/me", changes)).data.user;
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
