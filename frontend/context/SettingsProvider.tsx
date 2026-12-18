"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { AppSettings } from "@/types/settings.type";
import { getSettings, saveSettings } from "@/services/settings";
import { useAuth } from "@/context/AuthProvider";

type SettingsContextValue = {
  settings: AppSettings;
  loading: boolean;
  refresh: () => Promise<void>;
  update: (patch: Partial<AppSettings>) => Promise<void>;
};

const defaultSettings: AppSettings = {
  slowThresholdMs: 2000,
  uiRefreshSec: 30,
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const { status } = useAuth();

  // Load settings from backend
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getSettings();
      setSettings({
        slowThresholdMs: data.slowThresholdMs ?? 2000,
        uiRefreshSec: data.uiRefreshSec ?? 30,
      });
    } catch (err) {
      console.error("Failed to load settings, using defaults:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Update settings on backend + sync local state
  const update = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await saveSettings(patch);
    setSettings((prev) => ({
      slowThresholdMs: next.slowThresholdMs ?? prev.slowThresholdMs,
      uiRefreshSec: next.uiRefreshSec ?? prev.uiRefreshSec,
    }));
  }, []);

  // Settings belong to the signed-in account, so load them once login is confirmed
  // and drop them on logout.
  useEffect(() => {
    if (status === "authenticated") {
      refresh();
    } else if (status === "unauthenticated") {
      setSettings(defaultSettings);
      setLoading(false);
    }
  }, [status, refresh]);

  const value = useMemo(
    () => ({
      settings,
      loading,
      refresh,
      update,
    }),
    [settings, loading, refresh, update]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used inside <SettingsProvider>");
  return ctx;
}
