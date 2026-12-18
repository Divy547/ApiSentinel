"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Database, Pause, Pencil, Play, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadError } from "@/components/common/LoadError";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PlayIcon } from "@/components/icons/play";
import { IncidentTable } from "@/components/incidents/IncidentTable";
import { PageCrumb } from "@/components/layout/PageCrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useSettings } from "@/context/SettingsProvider";
import { useDates } from "@/hooks/useDates";
import { useLiveData } from "@/hooks/useLiveData";
import { getChannels } from "@/services/alerts";
import type { AlertChannel } from "@/services/alerts";
import { errorMessage, errorStatus } from "@/services/apiClient";
import { getConfigsWithStatus, testApi } from "@/services/apiConfig";
import type { MonitorWithStatus } from "@/services/apiConfig";
import { getIncidents } from "@/services/incidents";
import type { Incident } from "@/services/incidents";
import { getMonitorLogs } from "@/services/monitorLogs";
import { getMonitorStats } from "@/services/stats";
import type { MonitorStats, StatsRange } from "@/services/stats";
import type { MonitorLog } from "@/types/logs";
import { daysUntil } from "@/utils/dates";
import { formatDuration } from "@/utils/duration";
import { everyMinutes, monitorStatus } from "@/utils/status";
import { timeAgo } from "@/utils/timeAgo";
import { ChartPanel } from "./ChartPanel";
import { ChecksTable } from "./ChecksTable";

const RANGES: Record<StatsRange, string> = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" };
const CERT_WARN_DAYS = 14;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Setup({ monitor, channels }: { monitor: MonitorWithStatus; channels: AlertChannel[] | null }) {
  const dates = useDates();
  const ids = monitor.alertChannelIds;
  const used = channels?.filter((c) => c.enabled && (c.type !== "email" || c.verified) && (!ids || ids.includes(c.id)));
  const rules = [
    monitor.rules?.expectedStatus?.length && `status ${monitor.rules.expectedStatus.join(" or ")}`,
    monitor.rules?.maxResponseTimeMs && `within ${monitor.rules.maxResponseTimeMs.toLocaleString("en-US")} ms`,
    monitor.rules?.bodyContains && "text in the body",
    monitor.rules?.json?.length && `${monitor.rules.json.length} JSON value${monitor.rules.json.length === 1 ? "" : "s"}`,
  ].filter(Boolean);
  const certDays = monitor.sslExpiresAt ? daysUntil(monitor.sslExpiresAt) : null;

  const rows: [string, React.ReactNode][] = [
    ["Checked", monitor.paused ? "Paused" : everyMinutes(monitor.intervalMin)],
    ["Good answer", rules.length ? capitalize(rules.join(", ")) : "Any status from 200 to 499"],
    ["Incident opens", `After ${monitor.failuresToOpen ?? 3} failed check${monitor.failuresToOpen === 1 ? "" : "s"}`],
    ["Incident closes", `After ${monitor.successesToClose ?? 2} good check${monitor.successesToClose === 1 ? "" : "s"}`],
    ["Alerts go to", monitor.alertsEnabled === false ? "Nobody, they are off" : !used ? "…" : used.length ? used.map((c) => c.name).join(", ") : "Nobody yet"],
  ];
  if (certDays !== null && monitor.sslExpiresAt) {
    rows.push([
      "Certificate",
      <span key="cert" className={certDays <= CERT_WARN_DAYS ? "text-slow" : undefined}>
        {certDays < 0 ? "Expired on" : `${certDays} day${certDays === 1 ? "" : "s"} left, until`} {dates.date(monitor.sslExpiresAt)}
      </span>,
    ]);
  }
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle>Setup</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm">
          {rows.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="text-right break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function MonitorDetail({ id }: { id: string }) {
  const { settings } = useSettings();
  const dates = useDates();
  const router = useRouter();
  const [range, setRange] = useState<StatsRange>("24h");
  const [monitor, setMonitor] = useState<MonitorWithStatus | null>(null);
  const [stats, setStats] = useState<MonitorStats | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [checks, setChecks] = useState<MonitorLog[]>([]);
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [all, history, recent, latest] = await Promise.all([
        getConfigsWithStatus(),
        getMonitorStats(id, range),
        getIncidents({ apiConfigId: id, limit: 5 }),
        getMonitorLogs(id, 25),
      ]);
      const found = all.find((m) => m._id === id);
      if (!found) return setState("missing");
      setMonitor(found);
      setStats((prev) => (history.range === range ? history : prev));
      setIncidents(recent);
      setChecks(latest);
      setState("ready");
    } catch (err) {
      const status = errorStatus(err);
      setState((prev) => (status === 404 || status === 400 ? "missing" : prev === "ready" ? prev : "failed"));
    }
  }, [id, range]);

  useLiveData(load, { pollSec: settings.uiRefreshSec, monitorId: id });
  const { edit, togglePause, remove } = useMonitorActions(load);

  useEffect(() => {
    getChannels()
      .then(setChannels)
      .catch(() => setChannels([]));
  }, []);

  if (state === "missing") {
    return (
      <Card>
        <EmptyState icon={Database} title="There is no API here" description="It may have been deleted, or the address is wrong.">
          <Button asChild>
            <Link href="/dashboard/api-management">See all APIs</Link>
          </Button>
        </EmptyState>
      </Card>
    );
  }
  if (!monitor || !stats) {
    return state === "failed" ? (
      <LoadError what="this API" onRetry={load} />
    ) : (
      <div className="grid gap-5" role="status" aria-label="Loading">
        <Skeleton className="h-14 max-w-md" />
        <Skeleton className="h-88" />
      </div>
    );
  }

  async function testNow() {
    if (!monitor) return;
    setTesting(true);
    try {
      const result = await testApi({
        method: monitor.method,
        url: monitor.url,
        headers: monitor.headers ?? {},
        queryParams: monitor.queryParams ?? {},
        body: monitor.body,
        rules: monitor.rules,
        configId: monitor._id,
      });
      const time = `${result.responseTime.toLocaleString("en-US")} ms`;
      if (result.isUp) toast.success(`Good answer: status ${result.statusCode} in ${time}`);
      else toast.error(`Not a good answer: ${result.failures[0]?.message ?? result.error?.message ?? `status ${result.statusCode}`}`);
    } catch (err) {
      toast.error(errorMessage(err, "The test request failed"));
    } finally {
      setTesting(false);
    }
  }

  const openIncident = incidents.find((i) => i.status === "open");
  const status = monitorStatus(monitor, settings.slowThresholdMs);

  return (
    <>
      <PageCrumb label={monitor.name} />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-80">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold break-words">{monitor.name}</h1>
            <StatusBadge status={openIncident ? "down" : status} label={openIncident ? `Down for ${formatDuration(openIncident.durationMs)}` : undefined} />
          </div>
          <p className="mt-1 font-mono text-sm break-words text-muted-foreground">
            {monitor.method} {monitor.url}
          </p>
          {monitor.latest && <p className="mt-1 text-sm text-muted-foreground">Last checked {timeAgo(monitor.latest.checkedAt)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={testNow} disabled={testing}>
            <PlayIcon size={14} />
            {testing ? "Testing…" : "Test now"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void togglePause(monitor)}>
            {monitor.paused ? <Play /> : <Pause />}
            {monitor.paused ? "Resume" : "Pause"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => edit(monitor)}>
            <Pencil />
            Edit
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              if (await remove(monitor)) router.push("/dashboard/api-management");
            }}
          >
            <Trash2 />
            Delete
          </Button>
        </div>
      </div>

      <Tabs defaultValue="overview" className="gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="checks">Checks</TabsTrigger>
          </TabsList>
          <ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={(v) => v && setRange(v as StatsRange)} aria-label="Time range">
            {Object.entries(RANGES).map(([value, label]) => (
              <ToggleGroupItem key={value} value={value} className="px-3">
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <TabsContent value="overview" className="grid gap-5">
          <ChartPanel history={stats} timeZone={dates.timeZone} showP95 />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Card className="gap-0 overflow-hidden py-0">
              <CardHeader className="gap-0 px-4 py-4">
                <CardTitle>Latest incidents</CardTitle>
              </CardHeader>
              {incidents.length ? <IncidentTable incidents={incidents} /> : <p className="px-4 pb-5 text-sm text-muted-foreground">None so far.</p>}
            </Card>
            <Setup monitor={monitor} channels={channels} />
          </div>
        </TabsContent>
        <TabsContent value="checks" className="grid gap-4">
          <Card className="overflow-hidden py-0">
            {checks.length ? <ChecksTable checks={checks} /> : <EmptyState title="No checks yet" description="The first one runs soon." />}
          </Card>
          {checks.length > 0 && (
            <Button variant="outline" className="justify-self-start" asChild>
              <Link href={`/dashboard/logs?api=${monitor._id}`}>See every check in the logs</Link>
            </Button>
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
