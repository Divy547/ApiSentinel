"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Ellipsis, Pause, Pencil, Play, Search, Trash2 } from "lucide-react";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useSettings } from "@/context/SettingsProvider";
import { useSparks } from "@/hooks/useSparks";
import type { MonitorWithStatus } from "@/services/apiConfig";
import type { Overview } from "@/services/stats";
import { formatUptime } from "@/utils/history";
import { monitorStatus } from "@/utils/status";
import type { Status } from "@/utils/status";
import { timeAgo } from "@/utils/timeAgo";

const FILTERS = { all: "All", problems: "Problems", paused: "Paused" } as const;
type Filter = keyof typeof FILTERS;

const matches = (filter: Filter, status: Status) =>
  filter === "all" || (filter === "paused" ? status === "paused" : status === "down" || status === "slow");

function Spark({ values, slow }: { values: number[]; slow: boolean }) {
  if (values.length < 2) return <span className="text-sm text-muted-foreground">Too few checks</span>;
  const low = Math.min(...values);
  const high = Math.max(...values, low * 1.5, low + 1);
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 92 + 3).toFixed(1)},${(24 - ((v - low) / (high - low)) * 18).toFixed(1)}`);
  return (
    <svg viewBox="0 0 98 28" className="h-7 w-24" role="img" aria-label={`Response time from ${low} to ${Math.max(...values)} ms`}>
      <polyline points={points.join(" ")} fill="none" stroke={slow ? "var(--slow)" : "var(--muted-foreground)"} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function latestText(monitor: MonitorWithStatus): string {
  const { latest } = monitor;
  if (!latest) return "None yet";
  if (!latest.isUp) return latest.statusCode ? `Status ${latest.statusCode}` : "No answer";
  return `${latest.responseTime.toLocaleString("en-US")} ms`;
}

function RowMenu({ monitor }: { monitor: MonitorWithStatus }) {
  const { edit, togglePause, remove } = useMonitorActions();
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${monitor.name}`}>
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => router.push(`/dashboard/monitors/${monitor._id}`)}>
          <ArrowUpRight />
          Open
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => edit(monitor)}>
          <Pencil />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void togglePause(monitor)}>
          {monitor.paused ? <Play /> : <Pause />}
          {monitor.paused ? "Resume" : "Pause"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void remove(monitor)}>
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Every monitor, with a filter and its actions. A narrow table keeps the name, state and menu; the rest is on the monitor's page. */
export function MonitorTable({ monitors, overview, title }: { monitors: MonitorWithStatus[]; overview: Overview | null; title: string }) {
  const { settings } = useSettings();
  const [filter, setFilter] = useState<Filter>("all");
  const [text, setText] = useState("");
  const sparks = useSparks(useMemo(() => monitors.map((m) => m._id), [monitors]));
  const uptime = useMemo(() => new Map(overview?.monitors.map((m) => [m.apiConfigId, m.uptimePct])), [overview]);

  const wanted = text.trim().toLowerCase();
  const rows = monitors
    .map((monitor) => ({ monitor, status: monitorStatus(monitor, settings.slowThresholdMs) }))
    .filter((r) => matches(filter, r.status) && `${r.monitor.name} ${r.monitor.url}`.toLowerCase().includes(wanted));

  return (
    <Card className="@container/table gap-0 overflow-hidden py-0">
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <h2 className="mr-auto font-sans font-semibold">{title}</h2>
        <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} aria-label="Filter by status">
          {Object.entries(FILTERS).map(([value, label]) => (
            <ToggleGroupItem key={value} value={value} className="px-3">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <InputGroup className="h-8 w-full sm:w-56">
          <InputGroupInput type="search" placeholder="Filter APIs" aria-label="Filter APIs by name or address" value={text} onChange={(e) => setText(e.target.value)} />
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
        </InputGroup>
      </div>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">API</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden @2xl/table:table-cell">Response, 24 h</TableHead>
            <TableHead className="hidden text-right @xl/table:table-cell">Latest</TableHead>
            <TableHead className="hidden text-right @xl/table:table-cell">Uptime, 24 h</TableHead>
            <TableHead className="hidden text-right @3xl/table:table-cell">Checked</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ monitor, status }) => (
            <TableRow key={monitor._id}>
              <TableCell className="w-full max-w-0 py-2.5 pl-4 @xl/table:w-[38%]">
                <Link
                  href={`/dashboard/monitors/${monitor._id}`}
                  className="block max-w-full truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {monitor.name}
                </Link>
                <span className="block truncate text-sm text-muted-foreground" title={monitor.url}>
                  {monitor.method} {monitor.url.replace(/^https?:\/\//, "")}
                </span>
              </TableCell>
              <TableCell>
                <StatusBadge status={status} />
              </TableCell>
              <TableCell className="hidden @2xl/table:table-cell">
                <Spark values={sparks[monitor._id] ?? []} slow={status === "slow"} />
              </TableCell>
              <TableCell className="hidden text-right @xl/table:table-cell">{latestText(monitor)}</TableCell>
              <TableCell className="hidden text-right @xl/table:table-cell">{formatUptime(uptime.get(monitor._id) ?? null)}</TableCell>
              <TableCell className="hidden text-right text-muted-foreground @3xl/table:table-cell">
                {monitor.latest ? timeAgo(monitor.latest.checkedAt) : "Not yet"}
              </TableCell>
              <TableCell className="pr-3">
                <RowMenu monitor={monitor} />
              </TableCell>
            </TableRow>
          ))}
          {rows.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={7} className="h-28 text-center whitespace-normal text-muted-foreground">
                {filter === "problems" && !wanted ? "Nothing is down or slow." : filter === "paused" && !wanted ? "Nothing is paused." : "No API matches. Clear the filter to see them all."}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
