import { fillSlots, formatMs, formatSlot, formatUptime, uptimeColor } from "@/utils/history";
import type { HistoryPoint } from "@/services/stats";

interface Props {
  points: HistoryPoint[];
  from: string;
  to: string;
  resolution: "hour" | "day";
  range: "24h" | "7d" | "30d";
}

/** One bar per hour or day, coloured by that period's uptime. Grey means there were no checks. */
export default function UptimeStrip({ points, from, to, resolution, range }: Props) {
  const slots = fillSlots(points, from, to, resolution);
  return (
    <div>
      <div className="flex gap-px h-10" role="img" aria-label="Uptime for each period, oldest on the left">
        {slots.map(({ at, point }) => (
          <div
            key={at}
            className={`flex-1 min-w-px rounded-sm ${uptimeColor(point?.uptimePct ?? null)}`}
            title={
              point
                ? `${formatSlot(at, resolution, range)}: ${formatUptime(point.uptimePct)} up, ${point.checks} checks, ${formatMs(point.avgResponseMs)} average`
                : `${formatSlot(at, resolution, range)}: no checks`
            }
          />
        ))}
      </div>
      <div className="flex justify-between text-xs text-gray-500 mt-1">
        <span>{formatSlot(slots[0]?.at ?? from, resolution, range)}</span>
        <span>now</span>
      </div>
    </div>
  );
}
