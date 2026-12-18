"use client";

import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { UploadIcon } from "@/components/icons/upload";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useMonitors } from "@/hooks/useMonitors";
import { FirstMonitor } from "./FirstMonitor";
import { MonitorTable } from "./MonitorTable";

export default function MonitorsPage() {
  const { monitors, overview, failed, reload } = useMonitors();
  const { importFile } = useMonitorActions();
  return (
    <>
      <PageHeader
        title="APIs"
        actions={
          <Button variant="outline" onClick={importFile}>
            <UploadIcon size={16} />
            Import
          </Button>
        }
      >
        Each one is called on its own schedule. Open one for its history, or edit what counts as a good answer.
      </PageHeader>
      {failed && <LoadError what="your APIs" onRetry={reload} />}
      {monitors === null ? (
        !failed && <Skeleton className="h-96" />
      ) : monitors.length === 0 ? (
        <FirstMonitor />
      ) : (
        <MonitorTable monitors={monitors} overview={overview} title={`${monitors.length} API${monitors.length === 1 ? "" : "s"}`} />
      )}
    </>
  );
}
