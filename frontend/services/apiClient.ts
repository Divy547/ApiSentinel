import axios from "axios";

// Same-origin: Next rewrites /api/* to the backend (see next.config.ts), so the
// session cookie is first-party and no CORS is involved.
export const apiClient = axios.create({ baseURL: "" });

let csrfToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

/** Set by the auth provider after login or when the session is restored. */
export function setCsrfToken(token: string | null) {
  csrfToken = token;
}

/** Called when a data request gets 401, meaning the session ended. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

apiClient.interceptors.request.use((config) => {
  const method = (config.method ?? "get").toLowerCase();
  if (csrfToken && method !== "get" && method !== "head") {
    config.headers.set("X-CSRF-Token", csrfToken);
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const url: string = error?.config?.url ?? "";
    // A 401 from the login form itself just means a wrong password.
    if (error?.response?.status === 401 && !url.startsWith("/api/auth/")) {
      onUnauthorized?.();
    }
    return Promise.reject(error);
  }
);

/** The message the backend sent, or a fallback. */
export function errorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.message;
    if (typeof message === "string" && message) return message;
    if (!error.response) return "Cannot reach the server";
  }
  return fallback;
}

/** The HTTP status of a failed request, when there was an answer. */
export function errorStatus(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}
