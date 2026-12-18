import type { HistoryPoint, StatsRange } from "@/services/stats";

export const RANGE_LABEL = { "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days" } as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * One slot per hour (or day) from `from` to `to`, with the matching point where there is one.
 * A slot with no point is a time with no checks (paused, or before the monitor existed), which
 * is not the same as 0% uptime, so the chart shows a gap there.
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

/** "99.95%", or a dash when there were no checks. */
export function formatUptime(pct: number | null): string {
  return pct === null ? "—" : `${pct}%`;
}

export function formatMs(ms: number | null): string {
  return ms === null ? "—" : `${ms.toLocaleString("en-US")} ms`;
}

/** The label of a point on the time axis. Days are UTC days, so they are named in UTC. */
export function formatSlot(at: string, resolution: "hour" | "day", range: StatsRange, timeZone?: string): string {
  const d = new Date(at);
  if (resolution === "day") return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  if (range === "24h") return time;
  return `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}, ${time}`;
}
