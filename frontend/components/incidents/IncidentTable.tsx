"use client";

import Link from "next/link";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDates } from "@/hooks/useDates";
import type { Incident } from "@/services/incidents";
import { formatDuration } from "@/utils/duration";

/** Incidents, newest first. `showApi` names the API on pages that list more than one. */
export function IncidentTable({ incidents, showApi }: { incidents: Incident[]; showApi?: boolean }) {
  const dates = useDates();
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-4">{showApi ? "API and cause" : "Cause"}</TableHead>
          <TableHead>State</TableHead>
          <TableHead className="hidden sm:table-cell">Started</TableHead>
          <TableHead className="pr-4 text-right">Lasted</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {incidents.map((incident) => (
          <TableRow key={incident.id}>
            <TableCell className="w-full py-3 pl-4 whitespace-normal">
              <Link
                href={`/dashboard/incidents/${incident.id}`}
                className="rounded-sm font-medium break-words outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {showApi ? (incident.monitorName ?? "Deleted API") : incident.cause}
              </Link>
              {showApi && <span className="block text-sm break-words text-muted-foreground">{incident.cause}</span>}
              <span className="block text-sm text-muted-foreground sm:hidden">{dates.dateTime(incident.startedAt)}</span>
            </TableCell>
            <TableCell>
              <StatusBadge status={incident.status === "open" ? "down" : "ok"} label={incident.status === "open" ? "Open" : "Resolved"} />
            </TableCell>
            <TableCell className="hidden text-muted-foreground sm:table-cell">{dates.dateTime(incident.startedAt)}</TableCell>
            <TableCell className="pr-4 text-right">{formatDuration(incident.durationMs)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
