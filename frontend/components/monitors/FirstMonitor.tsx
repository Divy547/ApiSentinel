"use client";

import { Database, Plus } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { UploadIcon } from "@/components/icons/upload";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useMonitorActions } from "@/context/MonitorActionsProvider";

/** What an account with no monitors sees. */
export function FirstMonitor() {
  const { add, importFile } = useMonitorActions();
  return (
    <Card>
      <EmptyState
        icon={Database}
        title="Add the first API you want watched"
        description="Give it a name and an address. It is checked on the schedule you pick, and you get an alert when it stops answering properly."
      >
        <Button onClick={add}>
          <Plus />
          Add API
        </Button>
        <Button variant="outline" onClick={importFile}>
          <UploadIcon size={16} />
          Import from a file
        </Button>
      </EmptyState>
    </Card>
  );
}
