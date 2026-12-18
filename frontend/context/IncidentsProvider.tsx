"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { useLive } from "@/context/LiveProvider";
import { useSettings } from "@/context/SettingsProvider";
import { getIncidents } from "@/services/incidents";
import type { Incident } from "@/services/incidents";

// null until the first answer
const OpenIncidentsContext = createContext<Incident[] | null>(null);

/** The open incidents, for the menu badge and the dashboard. */
export function IncidentsProvider({ children }: { children: React.ReactNode }) {
  const { refreshOn } = useLive();
  const { settings } = useSettings();
  const [open, setOpen] = useState<Incident[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const list = await getIncidents({ status: "open" });
        if (!cancelled) setOpen(list);
      } catch {
        /* keep what was shown; the pages report their own errors */
      }
    };
    void load();
    const stop = refreshOn(load, { pollSec: Math.max(5, settings.uiRefreshSec), kinds: ["incident"] });
    return () => {
      cancelled = true;
      stop();
    };
  }, [refreshOn, settings.uiRefreshSec]);

  return <OpenIncidentsContext.Provider value={open}>{children}</OpenIncidentsContext.Provider>;
}

export const useOpenIncidents = () => useContext(OpenIncidentsContext);
