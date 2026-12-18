"use client";

import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useOpenIncidents } from "@/context/IncidentsProvider";
import { useSettings } from "@/context/SettingsProvider";
import type { MonitorWithStatus } from "@/services/apiConfig";
import { formatDuration } from "@/utils/duration";
import { monitorStatus } from "@/utils/status";

const MAX_SHOWN = 3;

/** What is wrong now: down APIs first, then slow ones. */
export function Attention({ monitors }: { monitors: MonitorWithStatus[] }) {
  const { settings } = useSettings();
  const incidents = useOpenIncidents() ?? [];

  const items = monitors.flatMap((monitor) => {
    const status = monitorStatus(monitor, settings.slowThresholdMs);
    const incident = incidents.find((i) => i.apiConfigId === monitor._id);
    if (!incident && status !== "down" && status !== "slow") return [];
    return [{ monitor, status, incident }];
  });
  const rank = (i: (typeof items)[number]) => (i.incident ? 0 : i.status === "down" ? 1 : 2);
  items.sort((a, b) => rank(a) - rank(b));

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>Needs attention</CardTitle>
        {items.length > 0 && (
          <CardDescription>
            {items.length} of {monitors.length} APIs
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="grid flex-1 content-start gap-5">
        {items.length === 0 && (
          <div className="grid h-full content-center justify-items-center gap-2 py-6 text-center">
            <CircleCheck className="size-8 text-ok" aria-hidden />
            <p className="font-semibold">All quiet</p>
            <p className="text-sm text-muted-foreground">Nothing is down or slow right now.</p>
          </div>
        )}
        {items.slice(0, MAX_SHOWN).map(({ monitor, status, incident }) => (
          <div key={monitor._id} className="border-t pt-5 first:border-t-0 first:pt-0">
            <StatusBadge
              status={incident ? "down" : status}
              label={incident ? `Down for ${formatDuration(incident.durationMs)}` : status === "down" ? "Last check failed" : undefined}
            />
            <p className="mt-2 font-semibold break-words">{monitor.name}</p>
            <p className="text-sm break-words text-muted-foreground">
              {incident
                ? incident.cause
                : status === "down"
                  ? `${monitor.latest?.error ?? "It did not answer properly"}. No incident yet.`
                  : `Took ${monitor.latest?.responseTime.toLocaleString("en-US")} ms. You marked anything over ${settings.slowThresholdMs.toLocaleString("en-US")} ms as slow.`}
            </p>
            {incident && (
              <Button size="sm" className="mt-3" asChild>
                <Link href={`/dashboard/incidents/${incident.id}`}>View incident</Link>
              </Button>
            )}
          </div>
        ))}
        {items.length > MAX_SHOWN && <p className="border-t pt-4 text-sm text-muted-foreground">And {items.length - MAX_SHOWN} more in the list below.</p>}
      </CardContent>
    </Card>
  );
}
