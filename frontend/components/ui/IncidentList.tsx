"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import IncidentStatusBadge from "@/components/ui/IncidentStatusBadge";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useSettings } from "@/context/SettingsProvider";
import { useLive } from "@/context/LiveProvider";
import { useToast } from "@/hooks/useToast";
import { getIncidents } from "@/services/incidents";
import type { Incident, IncidentStatus } from "@/services/incidents";
import { formatDuration } from "@/utils/duration";
import { timeAgo } from "@/utils/timeAgo";

type Filter = "all" | IncidentStatus;
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
];

export default function IncidentList() {
  const { settings } = useSettings();
  const { refreshOn } = useLive();
  const { toast, show, close } = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [incidents, setIncidents] = useState<Incident[] | null>(null);

  useEffect(() => {
    let cancelled = false; // ignore a slow answer for a filter that is no longer selected

    async function load() {
      try {
        const data = await getIncidents(filter === "all" ? {} : { status: filter });
        if (!cancelled) setIncidents(data);
      } catch (err) {
        console.error(err);
        if (!cancelled) show("error", "Failed to load incidents.");
      }
    }

    load();
    // Open incidents change while the page is open: refetch when one opens or closes
    const stop = refreshOn(load, { pollSec: Math.max(5, settings.uiRefreshSec), kinds: ["incident"] });
    return () => {
      cancelled = true;
      stop();
    };
  }, [filter, settings.uiRefreshSec, show, refreshOn]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Incidents</h1>
        <p className="text-gray-600">
          An incident opens when a monitor keeps failing, and closes by itself once it answers correctly again.
        </p>
      </div>

      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => {
              if (f.value === filter) return;
              setIncidents(null); // show the loading state until the new list arrives
              setFilter(f.value);
            }}
            className={`px-4 py-1.5 text-sm font-medium rounded-md transition-colors ${
              filter === f.value ? "bg-indigo-600 text-white" : "text-gray-600 hover:text-gray-900"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        {incidents === null ? (
          <div className="p-6 space-y-3">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </div>
        ) : incidents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title={filter === "open" ? "No open incidents" : "No incidents"}
              description="When a monitor fails several checks in a row, it shows up here."
              icon={<CheckCircle2 className="w-6 h-6 text-indigo-600" />}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {["Status", "API", "Cause", "Started", "Duration"].map((h) => (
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
                {incidents.map((incident) => (
                  <tr key={incident.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4">
                      <IncidentStatusBadge status={incident.status} />
                    </td>
                    <td className="px-6 py-4">
                      <Link
                        href={`/dashboard/incidents/${incident.id}`}
                        className="font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        {incident.monitorName ?? "Deleted API"}
                      </Link>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm text-gray-700 truncate max-w-xs" title={incident.cause}>
                        {incident.cause}
                      </p>
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm text-gray-900">{timeAgo(incident.startedAt)}</p>
                      <p className="text-xs text-gray-500 font-mono">
                        {new Date(incident.startedAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-900">
                      {formatDuration(incident.durationMs)}
                      {incident.status === "open" && <span className="text-gray-500"> and counting</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Toast toast={toast} onClose={close} />
    </div>
  );
}
