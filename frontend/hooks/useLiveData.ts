"use client";

import { useEffect } from "react";
import { useLive } from "@/context/LiveProvider";
import type { RefreshOptions } from "@/context/LiveProvider";

/**
 * Loads now, and again whenever something relevant happens. `load` and `monitorId` must keep
 * their identity between renders (useCallback). Pass null to load once and then leave it.
 */
export function useLiveData(load: () => Promise<void>, options: RefreshOptions | null) {
  const { refreshOn } = useLive();
  const { pollSec, monitorId, kind } = { pollSec: options?.pollSec, monitorId: options?.monitorId, kind: options?.kinds?.join() };

  useEffect(() => {
    void load();
    if (pollSec === undefined) return;
    return refreshOn(load, { pollSec: Math.max(5, pollSec), monitorId, kinds: kind ? (kind.split(",") as RefreshOptions["kinds"]) : undefined });
  }, [load, refreshOn, pollSec, monitorId, kind]);
}
