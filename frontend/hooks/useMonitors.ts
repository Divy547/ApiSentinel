"use client";

import { useCallback, useState } from "react";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useSettings } from "@/context/SettingsProvider";
import { useLiveData } from "@/hooks/useLiveData";
import { getConfigsWithStatus } from "@/services/apiConfig";
import type { MonitorWithStatus } from "@/services/apiConfig";
import { getOverview } from "@/services/stats";
import type { Overview } from "@/services/stats";

/** The account's monitors and their last 24 hours, kept up to date. */
export function useMonitors() {
  const { settings } = useSettings();
  const [monitors, setMonitors] = useState<MonitorWithStatus[] | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const [list, stats] = await Promise.allSettled([getConfigsWithStatus(), getOverview("24h")]);
    if (list.status === "fulfilled") setMonitors(list.value);
    setFailed(list.status === "rejected"); // what was loaded before stays on the screen
    if (stats.status === "fulfilled") setOverview(stats.value);
  }, []);

  useLiveData(load, { pollSec: settings.uiRefreshSec });
  useMonitorActions(load);

  return { monitors, overview, failed, reload: load };
}
