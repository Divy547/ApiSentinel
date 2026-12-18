"use client";

import { useCallback, useState } from "react";
import { CircleCheck } from "lucide-react";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useSettings } from "@/context/SettingsProvider";
import { useLiveData } from "@/hooks/useLiveData";
import { getIncidents } from "@/services/incidents";
import type { Incident, IncidentStatus } from "@/services/incidents";
import { IncidentTable } from "./IncidentTable";

const FILTERS = { all: "All", open: "Open", resolved: "Resolved" } as const;
type Filter = "all" | IncidentStatus;

const EMPTY: Record<Filter, string> = {
  all: "No incidents so far",
  open: "Nothing is down",
  resolved: "No resolved incidents",
};

export default function IncidentList() {
  const { settings } = useSettings();
  const [filter, setFilter] = useState<Filter>("all");
  // The filter is kept with the answer, so a slow answer for an earlier one is not shown
  const [loaded, setLoaded] = useState<{ filter: Filter; incidents: Incident[] } | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const incidents = await getIncidents(filter === "all" ? {} : { status: filter });
      setLoaded({ filter, incidents });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [filter]);

  useLiveData(load, { pollSec: settings.uiRefreshSec, kinds: ["incident"] });

  const incidents = loaded?.filter === filter ? loaded.incidents : null;

  return (
    <>
      <PageHeader title="Incidents">An incident opens when an API keeps failing, and closes by itself once it answers properly again.</PageHeader>
      <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as Filter)} aria-label="Filter incidents" className="bg-card">
        {Object.entries(FILTERS).map(([value, label]) => (
          <ToggleGroupItem key={value} value={value} className="px-4">
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {failed && <LoadError what="your incidents" onRetry={load} />}
      {incidents === null ? (
        !failed && <Skeleton className="h-72" />
      ) : (
        <Card className="overflow-hidden py-0">
          {incidents.length === 0 ? (
            <EmptyState icon={CircleCheck} title={EMPTY[filter]} description="When an API fails several checks in a row, it shows up here." />
          ) : (
            <IncidentTable incidents={incidents} showApi />
          )}
        </Card>
      )}
    </>
  );
}
