"use client";

import { LoadError } from "@/components/common/LoadError";
import { Skeleton } from "@/components/ui/skeleton";
import { useDates } from "@/hooks/useDates";
import { useMonitors } from "@/hooks/useMonitors";
import { Attention } from "./Attention";
import { ChartPanel } from "./ChartPanel";
import { FirstMonitor } from "./FirstMonitor";
import { MonitorTable } from "./MonitorTable";

export default function Dashboard() {
  const { timeZone } = useDates();
  const { monitors, overview, failed, reload } = useMonitors();

  return (
    <>
      <h1 className="sr-only">Dashboard</h1>
      {failed && <LoadError what="your APIs" onRetry={reload} />}
      {monitors === null ? (
        !failed && (
          <div className="grid gap-5" role="status" aria-label="Loading">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <Skeleton className="h-88" />
              <Skeleton className="h-88" />
            </div>
            <Skeleton className="h-80" />
          </div>
        )
      ) : monitors.length === 0 ? (
        <FirstMonitor />
      ) : (
        <>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
            {overview ? <ChartPanel history={overview} timeZone={timeZone} suffix=", 24 h" /> : <Skeleton className="h-88" />}
            <Attention monitors={monitors} />
          </div>
          <MonitorTable monitors={monitors} overview={overview} title="Your APIs" />
        </>
      )}
    </>
  );
}
