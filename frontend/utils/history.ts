import type { HistoryPoint } from "@/services/stats";

export const RANGE_LABEL = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" } as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * One slot per hour (or day) from `from` to `to`, with the matching point where there is one.
 * A slot with no point is a time with no checks (paused, or before the monitor existed), which
 * is not the same as 0% uptime, so the uptime strip must be able to show it differently.
 */
export function fillSlots(
  points: HistoryPoint[],
  from: string,
  to: string,
  resolution: "hour" | "day"
): { at: string; point: HistoryPoint | null }[] {
  const size = resolution === "day" ? DAY_MS : HOUR_MS;
  const byTime = new Map(points.map((p) => [new Date(p.at).getTime(), p]));
  const slots: { at: string; point: HistoryPoint | null }[] = [];
  const start = Math.floor(new Date(from).getTime() / size) * size;
  const end = new Date(to).getTime();
  for (let t = start; t <= end; t += size) {
    slots.push({ at: new Date(t).toISOString(), point: byTime.get(t) ?? null });
  }
  return slots;
}

/** Colour classes for one slot of the uptime strip. */
export function uptimeColor(pct: number | null): string {
  if (pct === null) return "bg-gray-200";
  if (pct >= 99.9) return "bg-green-500";
  if (pct >= 99) return "bg-green-300";
  if (pct >= 95) return "bg-amber-400";
  return "bg-red-500";
}

/** "99.95%", or a dash when there were no checks. */
export function formatUptime(pct: number | null): string {
  return pct === null ? "—" : `${pct}%`;
}

export function formatMs(ms: number | null): string {
  return ms === null ? "—" : `${ms} ms`;
}

/** The label of a point on the time axis. */
export function formatSlot(at: string, resolution: "hour" | "day", range: "24h" | "7d" | "30d"): string {
  const d = new Date(at);
  if (resolution === "day") return d.toLocaleDateString([], { month: "short", day: "numeric" });
  if (range === "24h") return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
