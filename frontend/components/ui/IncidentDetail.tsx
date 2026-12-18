"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import DeliveryBadge from "@/components/ui/DeliveryBadge";
import IncidentStatusBadge from "@/components/ui/IncidentStatusBadge";
import Skeleton from "@/components/ui/Skeleton";
import { useSettings } from "@/context/SettingsProvider";
import { useLive } from "@/context/LiveProvider";
import { getIncident } from "@/services/incidents";
import type { IncidentDetail as Detail, IncidentEvent } from "@/services/incidents";
import { formatDuration } from "@/utils/duration";

const EVENT_LABEL: Record<IncidentEvent["type"], { title: string; dot: string }> = {
  first_failure: { title: "First failed check", dot: "bg-amber-500" },
  opened: { title: "Incident opened", dot: "bg-red-500" },
  alert_sent: { title: "Alert sent", dot: "bg-indigo-500" },
  alert_failed: { title: "Alert not delivered", dot: "bg-orange-500" },
  alert_held: { title: "Alert held back", dot: "bg-gray-400" },
  recovered: { title: "Recovered", dot: "bg-green-500" },
};

const fmt = (iso: string) => new Date(iso).toLocaleString();

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{label}</p>
      <p className="text-sm text-gray-900 mt-1">{value}</p>
    </div>
  );
}

export default function IncidentDetail({ id }: { id: string }) {
  const { settings } = useSettings();
  const { refreshOn } = useLive();
  const [incident, setIncident] = useState<Detail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [failed, setFailed] = useState(false);

  const isOpen = incident?.status === "open";
  // Which monitor's checks belong to this incident, for the live refresh filter
  const monitorIdRef = useRef<string | undefined>(undefined);
  const incidentMonitorId = incident?.apiConfigId;
  useEffect(() => {
    monitorIdRef.current = incidentMonitorId;
  }, [incidentMonitorId]);
  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await getIncident(id);
        if (cancelled) return;
        setIncident(data);
        setFailed(false);
      } catch (err) {
        if (cancelled) return;
        if ((err as { response?: { status?: number } })?.response?.status === 404) setNotFound(true);
        else setFailed(true);
      }
    }

    load();
    // An open incident keeps changing (new checks, alerts, recovery); a closed one does not
    const stop = isOpen
      ? refreshOn(load, { pollSec: Math.max(5, settings.uiRefreshSec), monitorId: () => monitorIdRef.current })
      : undefined;
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [id, isOpen, settings.uiRefreshSec, refreshOn]);

  const back = (
    <Link
      href="/dashboard/incidents"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900"
    >
      <ArrowLeft className="w-4 h-4" />
      All incidents
    </Link>
  );

  if (notFound) {
    return (
      <div className="space-y-6">
        {back}
        <EmptyState title="Incident not found" description="It may have been removed together with its API." />
      </div>
    );
  }
  if (!incident) {
    return (
      <div className="space-y-6">
        {back}
        {failed ? (
          <EmptyState title="Could not load the incident" description="Try reloading the page." />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {back}

      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="text-2xl font-semibold text-gray-900">{incident.monitorName ?? "Deleted API"}</h1>
            <IncidentStatusBadge status={incident.status} />
          </div>
          <p className="text-gray-600">{incident.cause}</p>
          {incident.monitorUrl && <p className="text-xs text-gray-500 font-mono mt-1">{incident.monitorUrl}</p>}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label="Started" value={fmt(incident.startedAt)} />
        <Stat
          label={incident.status === "open" ? "Down for" : "Lasted"}
          value={formatDuration(incident.durationMs)}
        />
        <Stat label="Recovered" value={incident.resolvedAt ? fmt(incident.resolvedAt) : "Not yet"} />
        <Stat label="Failed checks" value={`${incident.failedChecks} of ${incident.totalChecks}`} />
      </div>

      <section className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Timeline</h2>
        <ol className="space-y-4">
          {incident.events.map((event, i) => {
            const label = EVENT_LABEL[event.type];
            return (
              <li key={`${event.type}-${i}`} className="flex gap-3">
                <span className={`mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 ${label.dot}`} />
                <div>
                  <p className="text-sm font-medium text-gray-900">{label.title}</p>
                  <p className="text-sm text-gray-600">{event.message}</p>
                  <p className="text-xs text-gray-500 font-mono mt-0.5">{fmt(event.at)}</p>
                </div>
              </li>
            );
          })}
          {incident.status === "open" && (
            <li className="flex gap-3">
              <span className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0 border-2 border-gray-300" />
              <p className="text-sm text-gray-500">Still failing. This closes after the monitor passes again.</p>
            </li>
          )}
        </ol>
      </section>

      <section className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Alerts</h2>
        {incident.alerts.length === 0 ? (
          <p className="text-sm text-gray-500">
            No alerts were sent for this incident.{" "}
            <Link href="/dashboard/alerts" className="text-indigo-600 hover:underline">
              Set up alert channels
            </Link>
          </p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {incident.alerts.map((alert) => (
              <li key={alert.id} className="py-2 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm text-gray-900">
                    {alert.kind === "incident_opened" ? "Down alert" : alert.kind === "incident_resolved" ? "Recovery alert" : alert.kind === "ssl_expiring" ? "Certificate warning" : "Test alert"}{" "}
                    to {alert.channelName}
                  </p>
                  {alert.error && <p className="text-xs text-gray-500">{alert.error}</p>}
                </div>
                <DeliveryBadge status={alert.status} attempts={alert.attempts} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Checks during the incident</h2>
          {incident.totalChecks > incident.checks.length && (
            <p className="text-sm text-gray-500">
              Showing the latest {incident.checks.length} of {incident.totalChecks}.
            </p>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                {["Result", "Status code", "Response time", "Checked", "Error"].map((h) => (
                  <th
                    key={h}
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {incident.checks.map((check) => (
                <tr key={check._id}>
                  <td className="px-6 py-3">
                    <span className={`text-sm font-medium ${check.isUp ? "text-green-700" : "text-red-700"}`}>
                      {check.isUp ? "Passed" : "Failed"}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-sm text-gray-900">{check.statusCode ?? "—"}</td>
                  <td className="px-6 py-3 text-sm text-gray-900">{check.responseTime} ms</td>
                  <td className="px-6 py-3 text-sm text-gray-600 font-mono">{fmt(check.checkedAt)}</td>
                  <td className="px-6 py-3 text-sm text-red-600 truncate max-w-xs" title={check.error ?? undefined}>
                    {check.error ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
