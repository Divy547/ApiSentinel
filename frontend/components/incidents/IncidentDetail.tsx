"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { Bell, BellOff, BellRing, CircleCheck, CircleDashed, CircleX, Clock, TriangleAlert } from "lucide-react";
import { DeliveryList } from "@/components/alerts/DeliveryList";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadError } from "@/components/common/LoadError";
import { StatusBadge } from "@/components/common/StatusBadge";
import { PageCrumb } from "@/components/layout/PageCrumb";
import { ChecksTable } from "@/components/monitors/ChecksTable";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettings } from "@/context/SettingsProvider";
import { useDates } from "@/hooks/useDates";
import { useLiveData } from "@/hooks/useLiveData";
import { errorStatus } from "@/services/apiClient";
import { getIncident } from "@/services/incidents";
import type { IncidentDetail as Detail, IncidentEvent } from "@/services/incidents";
import { cn } from "@/lib/utils";
import { formatDuration } from "@/utils/duration";

const EVENT: Record<IncidentEvent["type"], { title: string; icon: React.ElementType; color: string }> = {
  first_failure: { title: "First check failed", icon: CircleX, color: "text-slow" },
  opened: { title: "Incident opened", icon: TriangleAlert, color: "text-down" },
  alert_sent: { title: "Alert sent", icon: BellRing, color: "text-link" },
  alert_failed: { title: "Alert not delivered", icon: BellOff, color: "text-down" },
  alert_held: { title: "Alert held back", icon: Clock, color: "text-muted-foreground" },
  recovered: { title: "Recovered", icon: CircleCheck, color: "text-ok" },
};

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold">{value}</dd>
    </div>
  );
}

export default function IncidentDetail({ id }: { id: string }) {
  const { settings } = useSettings();
  const dates = useDates();
  const [incident, setIncident] = useState<Detail | null>(null);
  const [state, setState] = useState<"loading" | "missing" | "failed">("loading");

  const isOpen = incident?.status === "open";

  const load = useCallback(async () => {
    try {
      setIncident(await getIncident(id));
    } catch (err) {
      setState(errorStatus(err) === 404 ? "missing" : "failed");
    }
  }, [id]);

  // An open incident keeps changing (new checks, alerts, recovery); a closed one does not
  useLiveData(load, isOpen ? { pollSec: settings.uiRefreshSec, monitorId: incident?.apiConfigId } : null);

  if (state === "missing") {
    return (
      <Card>
        <EmptyState icon={TriangleAlert} title="There is no incident here" description="It may have been removed together with its API.">
          <Button asChild>
            <Link href="/dashboard/incidents">See all incidents</Link>
          </Button>
        </EmptyState>
      </Card>
    );
  }
  if (!incident) {
    return state === "failed" ? <LoadError what="this incident" onRetry={load} /> : <Skeleton className="h-72" />;
  }

  const name = incident.monitorName ?? "Deleted API";
  return (
    <>
      <PageCrumb label={name} />
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold break-words">
            {name} {isOpen ? "is down" : "was down"}
          </h1>
          <StatusBadge status={isOpen ? "down" : "ok"} label={isOpen ? "Open" : "Resolved"} />
        </div>
        <p className="mt-1 break-words">{incident.cause}</p>
        {incident.monitorUrl && <p className="mt-1 font-mono text-sm break-words text-muted-foreground">{incident.monitorUrl}</p>}
      </div>

      <Card className="py-0">
        <dl className="grid grid-cols-2 lg:grid-cols-4 lg:divide-x">
          <Figure label="Started" value={dates.dateTime(incident.startedAt)} />
          <Figure label={isOpen ? "Down for" : "Lasted"} value={formatDuration(incident.durationMs)} />
          <Figure label="Recovered" value={incident.resolvedAt ? dates.dateTime(incident.resolvedAt) : "Not yet"} />
          <Figure label="Failed checks" value={`${incident.failedChecks} of ${incident.totalChecks}`} />
        </dl>
      </Card>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="gap-0 border-b px-4 py-4!">
            <CardTitle>What happened</CardTitle>
          </CardHeader>
          <CardContent className="px-4 py-5">
            <ol className="grid">
              {incident.events.map((event, i) => {
                const { title, icon: Icon, color } = EVENT[event.type];
                const last = i === incident.events.length - 1 && !isOpen;
                return (
                  <li key={i} className={cn("relative flex gap-3", !last && "pb-5")}>
                    {!last && <span aria-hidden className="absolute top-6 bottom-0.5 left-2.5 w-px bg-border" />}
                    <Icon className={cn("mt-0.5 size-5 shrink-0", color)} aria-hidden />
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold">{title}</p>
                      <p className="break-words">{event.message}</p>
                      <p className="text-muted-foreground">{dates.dateTime(event.at)}</p>
                    </div>
                  </li>
                );
              })}
              {isOpen && (
                <li className="flex gap-3 text-sm text-muted-foreground">
                  <CircleDashed className="mt-0.5 size-5 shrink-0" aria-hidden />
                  Still failing. This closes by itself once the API answers properly again.
                </li>
              )}
            </ol>
          </CardContent>
        </Card>

        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="gap-0 border-b px-4 py-4!">
            <CardTitle>Alerts</CardTitle>
          </CardHeader>
          {incident.alerts.length ? (
            <DeliveryList deliveries={incident.alerts} />
          ) : (
            <EmptyState icon={Bell} title="Nobody was told" description="No alert was sent for this incident. Set up a channel to hear about the next one.">
              <Button variant="outline" asChild>
                <Link href="/dashboard/alerts">Set up alerts</Link>
              </Button>
            </EmptyState>
          )}
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="gap-0 border-b px-4 py-4!">
          <CardTitle>Checks during the incident</CardTitle>
          {incident.totalChecks > incident.checks.length && (
            <CardDescription>
              The latest {incident.checks.length} of {incident.totalChecks}
            </CardDescription>
          )}
        </CardHeader>
        <ChecksTable checks={incident.checks.map((c) => ({ ...c, apiConfigId: incident.apiConfigId }))} />
      </Card>
    </>
  );
}
