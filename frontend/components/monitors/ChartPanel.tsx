"use client";

import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { cn } from "@/lib/utils";
import type { HistoryPoint, Stats, StatsRange } from "@/services/stats";
import { fillSlots, formatSlot, formatUptime } from "@/utils/history";

interface History {
  range: StatsRange;
  from: string;
  to: string;
  resolution: "hour" | "day";
  totals: Stats;
  points: HistoryPoint[];
}

type View = "response" | "uptime";

const axis = { tickLine: false, axisLine: false, tick: { fill: "var(--muted-foreground)" } } as const;

/** Where the uptime axis starts: close to 100 when all is well, so a small dip is visible. */
function uptimeFloor(values: (number | null)[]): number {
  const low = Math.min(100, ...values.filter((v): v is number => v !== null));
  if (low >= 98) return 98;
  if (low >= 90) return 90;
  return Math.max(0, Math.floor(low / 10) * 10 - 10);
}

/** Response time and uptime over time. The two figures are the switch: pick one and the chart shows it. */
export function ChartPanel({ history, timeZone, showP95 = false, suffix = "", className }: { history: History; timeZone?: string; showP95?: boolean; suffix?: string; className?: string }) {
  const [view, setView] = useState<View>("response");
  const { totals, resolution, range } = history;
  // Hours and days without checks stay in, as gaps
  const data = fillSlots(history.points, history.from, history.to, resolution).map(({ at, point }) => ({
    label: formatSlot(at, resolution, range, timeZone),
    avg: point?.avgResponseMs ?? null,
    p95: point?.p95ResponseMs ?? null,
    uptime: point?.uptimePct ?? null,
  }));
  const floor = uptimeFloor(data.map((d) => d.uptime));
  // A lone point has no line to sit on, so it gets a dot
  const dots = data.filter((d) => d.avg !== null).length < 3 ? { r: 3 } : false;

  const figures = [
    { key: "response" as const, label: `Average response${suffix}`, value: totals.avgResponseMs?.toLocaleString("en-US") ?? "—", unit: totals.avgResponseMs === null ? "" : "ms" },
    { key: "uptime" as const, label: `Uptime${suffix}`, value: formatUptime(totals.uptimePct), unit: "" },
  ];

  return (
    <Card className={cn("flex flex-col gap-0 overflow-hidden py-0", className)}>
      <CardHeader className="flex gap-0 border-b p-0! [.border-b]:pb-0">
        {figures.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={view === f.key}
            onClick={() => setView(f.key)}
            className="flex flex-1 flex-col gap-0.5 border-r px-5 py-4 text-left outline-none last:border-r-0 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-accent sm:max-w-60"
          >
            <span className="text-sm text-muted-foreground">{f.label}</span>
            <span className="text-2xl font-semibold">
              {f.value}
              {f.unit && <span className="ml-1 text-sm font-medium text-muted-foreground">{f.unit}</span>}
            </span>
          </button>
        ))}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col px-2 pt-5 pb-3 sm:px-4">
        {totals.checks === 0 ? (
          <p className="grid min-h-60 flex-1 place-items-center px-6 text-center text-muted-foreground">
            No checks in this period. The chart fills in within a minute or two of the first one.
          </p>
        ) : view === "response" ? (
          <ChartContainer
            className="aspect-auto min-h-60 w-full flex-1"
            config={{ avg: { label: "Average (ms)", color: "var(--chart-1)" }, p95: { label: "95th percentile (ms)", color: "var(--chart-2)" } }}
          >
            <ComposedChart data={data} margin={{ left: 0, right: 12, top: 6 }}>
              <CartesianGrid vertical={false} />
              <XAxis {...axis} dataKey="label" tickMargin={8} minTickGap={44} />
              <YAxis {...axis} width={48} tickCount={4} />
              <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
              <Area dataKey="avg" type="linear" stroke="var(--color-avg)" strokeWidth={2} fill="var(--color-avg)" fillOpacity={0.1} dot={dots} isAnimationActive={false} />
              {showP95 && <Line dataKey="p95" type="linear" stroke="var(--color-p95)" strokeWidth={2} dot={dots} isAnimationActive={false} />}
              {showP95 && <ChartLegend content={<ChartLegendContent />} />}
            </ComposedChart>
          </ChartContainer>
        ) : (
          <ChartContainer className="aspect-auto min-h-60 w-full flex-1" config={{ uptime: { label: "Uptime (%)", color: "var(--chart-1)" } }}>
            <AreaChart data={data} margin={{ left: 0, right: 12, top: 6 }}>
              <CartesianGrid vertical={false} />
              <XAxis {...axis} dataKey="label" tickMargin={8} minTickGap={44} />
              <YAxis {...axis} width={48} domain={[floor, 100]} ticks={[floor, (floor + 100) / 2, 100]} tickFormatter={(v) => `${v}%`} />
              <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
              <Area dataKey="uptime" type="linear" stroke="var(--color-uptime)" strokeWidth={2} fill="var(--color-uptime)" fillOpacity={0.1} dot={dots} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
