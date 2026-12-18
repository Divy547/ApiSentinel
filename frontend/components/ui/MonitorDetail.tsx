"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import ChartCard from "@/components/ui/ChartCard";
import EmptyState from "@/components/ui/EmptyState";
import IncidentStatusBadge from "@/components/ui/IncidentStatusBadge";
import MethodBadge from "@/components/ui/MethodBadge";
import Skeleton from "@/components/ui/Skeleton";
import StatusBadge from "@/components/ui/StatusBadge";
import UptimeStrip from "@/components/ui/UptimeStrip";
import { useSettings } from "@/context/SettingsProvider";
import { useLive } from "@/context/LiveProvider";
import { getConfigsWithStatus } from "@/services/apiConfig";
import { getIncidents } from "@/services/incidents";
import type { Incident } from "@/services/incidents";
import { getMonitorStats } from "@/services/stats";
import type { MonitorStats, StatsRange } from "@/services/stats";
import { formatDuration } from "@/utils/duration";
import { formatMs, formatSlot, formatUptime, RANGE_LABEL } from "@/utils/history";
import { timeAgo } from "@/utils/timeAgo";

interface MonitorSummary {
  _id: string;
  name: string;
  method: string;
  url: string;
  paused?: boolean;
  intervalMin?: number;
  /** When the HTTPS certificate expires, as seen on the latest check. */
  sslExpiresAt?: string;
  latest?: { isUp: boolean; responseTime: number; checkedAt: string } | null;
}

const RANGES = Object.keys(RANGE_LABEL) as StatsRange[];

const DAY_MS = 24 * 60 * 60 * 1000;
const certDaysLeft = (iso: string) => Math.floor((new Date(iso).getTime() - Date.now()) / DAY_MS);

function certificateText(iso: string): string {
  const days = certDaysLeft(iso);
  const date = new Date(iso).toLocaleDateString();
  if (days < 0) return `HTTPS certificate expired on ${date}`;
  return `HTTPS certificate expires in ${days} day${days === 1 ? "" : "s"} (${date})`;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</p>
      <p className="text-2xl font-bold text-gray-900 mt-1">{value}</p>
      {hint && <p className="text-xs text-gray-500 mt-0.5">{hint}</p>}
    </div>
  );
}

export default function MonitorDetail({ id }: { id: string }) {
  const { settings } = useSettings();
  const { refreshOn } = useLive();
  const [range, setRange] = useState<StatsRange>("24h");
  const [monitor, setMonitor] = useState<MonitorSummary | null>(null);
  const [stats, setStats] = useState<MonitorStats | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [all, history, recent] = await Promise.all([
          getConfigsWithStatus() as Promise<MonitorSummary[]>,
          getMonitorStats(id, range),
          getIncidents({ apiConfigId: id, limit: 5 }),
        ]);
        if (cancelled) return;
        const found = all.find((m) => m._id === id);
        if (!found) return setNotFound(true);
        setMonitor(found);
        setStats(history);
        setIncidents(recent);
        setFailed(false);
      } catch (err) {
        if (cancelled) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 404 || status === 400) setNotFound(true);
        else setFailed(true);
      }
    }

    load();
    const stop = refreshOn(load, { pollSec: Math.max(5, settings.uiRefreshSec), monitorId: id });
    return () => {
      cancelled = true;
      stop();
    };
  }, [id, range, settings.uiRefreshSec, refreshOn]);

  const chartData = useMemo(
    () =>
      stats?.points.map((p) => ({
        label: formatSlot(p.at, stats.resolution, stats.range),
        avg: p.avgResponseMs,
        p95: p.p95ResponseMs,
      })) ?? [],
    [stats]
  );

  const back = (
    <Link href="/dashboard/api-management" className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900">
      <ArrowLeft className="w-4 h-4" />
      All APIs
    </Link>
  );

  if (notFound) {
    return (
      <div className="space-y-6">
        {back}
        <EmptyState title="API not found" description="It may have been deleted." />
      </div>
    );
  }
  if (!monitor || !stats) {
    return (
      <div className="space-y-6">
        {back}
        {failed ? <EmptyState title="Could not load this API" description="Try reloading the page." /> : <Skeleton className="h-40 w-full" />}
      </div>
    );
  }

  const latest = monitor.latest;
  const status = !latest ? "unknown" : !latest.isUp ? "down" : latest.responseTime > settings.slowThresholdMs ? "slow" : "healthy";
  const totals = stats.totals;

  return (
    <div className="space-y-6">
      {back}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="text-2xl font-semibold text-gray-900">{monitor.name}</h1>
            <MethodBadge method={monitor.method} />
            {monitor.paused ? (
              <span className="inline-flex items-center px-2.5 py-1 text-xs font-medium rounded-full bg-gray-100 text-gray-600">Paused</span>
            ) : (
              <StatusBadge status={status} slowThresholdMs={settings.slowThresholdMs} />
            )}
          </div>
          <p className="text-xs text-gray-500 font-mono">{monitor.url}</p>
          <p className="text-xs text-gray-500 mt-1">
            {monitor.paused ? "Paused" : `Checked every ${monitor.intervalMin ?? 5} min`}
            {latest?.checkedAt ? ` · last check ${timeAgo(latest.checkedAt)}` : ""}
          </p>
          {monitor.sslExpiresAt && (
            <p className={`text-xs mt-1 ${certDaysLeft(monitor.sslExpiresAt) <= 14 ? "text-amber-700 font-medium" : "text-gray-500"}`}>
              {certificateText(monitor.sslExpiresAt)}
            </p>
          )}
        </div>

        <div role="tablist" aria-label="Time range" className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
          {RANGES.map((r) => (
            <button
              key={r}
              role="tab"
              aria-selected={range === r}
              onClick={() => setRange(r)}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors ${
                range === r ? "bg-indigo-600 text-white" : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Uptime" value={formatUptime(totals.uptimePct)} hint={`${totals.failures} of ${totals.checks} checks failed`} />
        <Stat label="Average response" value={formatMs(totals.avgResponseMs)} hint="Checks that got an answer" />
        <Stat label="95th percentile" value={formatMs(totals.p95ResponseMs)} hint="95% of answers were faster" />
        <Stat label="Slowest" value={formatMs(totals.maxResponseMs)} />
      </div>

      <ChartCard title={`Response time · ${RANGE_LABEL[range]}`}>
        {chartData.length === 0 ? (
          <EmptyState title="No history yet" description="History appears after the first checks have been summarised, within a minute or two." />
        ) : (
          <div style={{ width: "100%", height: 260, minHeight: 260 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fill: "#6B7280", fontSize: 12 }} axisLine={{ stroke: "#E5E7EB" }} minTickGap={32} />
                <YAxis tick={{ fill: "#6B7280", fontSize: 12 }} axisLine={{ stroke: "#E5E7EB" }} unit=" ms" width={70} />
                <Tooltip contentStyle={{ backgroundColor: "#fff", border: "1px solid #E5E7EB", borderRadius: "8px", fontSize: "12px" }} />
                <Legend />
                <Line type="monotone" dataKey="avg" name="Average" stroke="#4F46E5" strokeWidth={2} dot={false} connectNulls={false} />
                <Line type="monotone" dataKey="p95" name="95th percentile" stroke="#F59E0B" strokeWidth={2} strokeDasharray="5 3" dot={false} connectNulls={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </ChartCard>

      <ChartCard title={`Uptime by ${stats.resolution}`}>
        <UptimeStrip points={stats.points} from={stats.from} to={stats.to} resolution={stats.resolution} range={stats.range} />
        <p className="text-xs text-gray-500 mt-3">Green is fully up, red is mostly down, grey means no checks in that period.</p>
      </ChartCard>

      <section className="bg-white rounded-lg border border-gray-200">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Recent incidents</h2>
          <Link href="/dashboard/logs" className="text-sm text-indigo-600 hover:underline">
            View check logs
          </Link>
        </div>
        {incidents.length === 0 ? (
          <p className="px-6 py-4 text-sm text-gray-500">No incidents for this API.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {incidents.map((incident) => (
              <li key={incident.id}>
                <Link href={`/dashboard/incidents/${incident.id}`} className="flex items-center justify-between gap-4 px-6 py-3 hover:bg-gray-50">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900 truncate">{incident.cause}</p>
                    <p className="text-xs text-gray-500">
                      {timeAgo(incident.startedAt)} · {incident.status === "open" ? "down for" : "lasted"} {formatDuration(incident.durationMs)}
                    </p>
                  </div>
                  <IncidentStatusBadge status={incident.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
