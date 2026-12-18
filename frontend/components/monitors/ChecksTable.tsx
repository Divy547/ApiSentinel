"use client";

import { StatusBadge } from "@/components/common/StatusBadge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSettings } from "@/context/SettingsProvider";
import { useDates } from "@/hooks/useDates";
import type { MonitorLog } from "@/types/logs";
import { checkStatus } from "@/utils/status";

/** Single checks, newest first. A check without an answer has no meaningful time, so none is shown. */
export function ChecksTable({ checks, dimmed }: { checks: MonitorLog[]; dimmed?: boolean }) {
  const { settings } = useSettings();
  const dates = useDates();
  return (
    <div className="@container/checks">
    <Table className={dimmed ? "opacity-60" : undefined}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="pl-4">Time</TableHead>
          <TableHead>Result</TableHead>
          <TableHead className="hidden text-right @md/checks:table-cell">Status</TableHead>
          <TableHead className="text-right">Response</TableHead>
          <TableHead className="hidden pr-4 @2xl/checks:table-cell">Problem</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {checks.map((check) => {
          const status = checkStatus(check, settings.slowThresholdMs);
          return (
            <TableRow key={check._id}>
              <TableCell className="py-2.5 pl-4 align-top whitespace-normal @2xl/checks:whitespace-nowrap">
                {dates.dateTime(check.checkedAt)}
                {check.error && <span className="mt-0.5 block text-sm break-words text-muted-foreground @2xl/checks:hidden">{check.error}</span>}
              </TableCell>
              <TableCell className="align-top">
                <StatusBadge status={status} label={status === "ok" ? "Up" : undefined} />
              </TableCell>
              <TableCell className="hidden text-right align-top @md/checks:table-cell">{check.statusCode ?? "None"}</TableCell>
              <TableCell className="text-right align-top">{check.statusCode != null ? `${check.responseTime.toLocaleString("en-US")} ms` : "No answer"}</TableCell>
              <TableCell className="hidden w-full pr-4 align-top whitespace-normal text-muted-foreground @2xl/checks:table-cell">{check.error}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
    </div>
  );
}
