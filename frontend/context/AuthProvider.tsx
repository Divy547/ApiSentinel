"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { setCsrfToken, setUnauthorizedHandler } from "@/services/apiClient";
import * as authApi from "@/services/auth";
import type { AuthUser, SignupDetails } from "@/services/auth";

type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthContextValue = {
  status: AuthStatus;
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (details: SignupDetails) => Promise<void>;
  /** Signs in to the shared, read-only demo account. */
  openDemo: () => Promise<void>;
  /** Saves the name or time zone. Throws when the server refuses. */
  updateProfile: (changes: { name?: string; timeZone?: string }) => Promise<void>;
  logout: () => Promise<void>;
  /** Reads the account again, for example after its email was verified in this browser. */
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const accept = useCallback((result: authApi.AuthResult) => {
    setCsrfToken(result.csrfToken);
    setUser(result.user);
    setStatus("authenticated");
  }, []);

  const clear = useCallback(() => {
    setCsrfToken(null);
    setUser(null);
    setStatus("unauthenticated");
  }, []);

  // Restore the session on page load.
  useEffect(() => {
    let cancelled = false;
    authApi
      .fetchMe()
      .then((result) => !cancelled && accept(result))
      .catch(() => !cancelled && clear());
    return () => {
      cancelled = true;
    };
  }, [accept, clear]);

  // Any data request that comes back 401 means the session ended elsewhere or expired.
  useEffect(() => {
    setUnauthorizedHandler(clear);
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  const refresh = useCallback(async () => {
    try {
      accept(await authApi.fetchMe());
    } catch {
      /* stay as we are: a data request will notice if the session is gone */
    }
  }, [accept]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      login: async (email, password) => accept(await authApi.login(email, password)),
      signup: async (details) => accept(await authApi.signup(details)),
      openDemo: async () => accept(await authApi.openDemo()),
      updateProfile: async (changes) => setUser(await authApi.updateProfile(changes)),
      refresh,
      logout: async () => {
        try {
          await authApi.logout();
        } finally {
          clear();
        }
      },
    }),
    [status, user, accept, clear, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
