"use client";

import { useEffect, useState } from "react";
import { getMonitorStats } from "@/services/stats";

// The figures are hourly, so asking on every check would only repeat them.
const REFRESH_MS = 5 * 60_000;

/** The last 24 hourly response times of each monitor, for the small lines in the table. */
export function useSparks(ids: string[]): Record<string, number[]> {
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const key = ids.join(",");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const load = async () => {
      const entries = await Promise.all(
        key.split(",").map(async (id) => {
          try {
            const { points } = await getMonitorStats(id, "24h");
            return [id, points.flatMap((p) => (p.avgResponseMs === null ? [] : [p.avgResponseMs]))] as const;
          } catch {
            return [id, []] as const; // the row just has no line
          }
        })
      );
      if (!cancelled) setSparks(Object.fromEntries(entries));
    };
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [key]);

  return sparks;
}
