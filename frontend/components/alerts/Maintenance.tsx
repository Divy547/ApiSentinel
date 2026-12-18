"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { CheckOption } from "@/components/common/CheckOption";
import { useConfirm } from "@/components/common/ConfirmProvider";
import { EmptyState } from "@/components/common/EmptyState";
import { FormError } from "@/components/common/FormError";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { WrenchIcon } from "@/components/icons/wrench";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useDates } from "@/hooks/useDates";
import { useLiveData } from "@/hooks/useLiveData";
import { errorMessage } from "@/services/apiClient";
import { getConfigsWithStatus } from "@/services/apiConfig";
import type { Monitor } from "@/services/apiConfig";
import { createMaintenanceWindow, deleteMaintenanceWindow, getMaintenanceWindows } from "@/services/maintenance";
import type { MaintenanceWindow, WindowState } from "@/services/maintenance";
import { cn } from "@/lib/utils";
import { zoneLabel } from "@/utils/dates";

const STATE: Record<WindowState, { label: string; color: string }> = {
  active: { label: "Running now", color: "text-slow" },
  upcoming: { label: "Planned", color: "text-link" },
  ended: { label: "Over", color: "text-muted-foreground" },
};
const HOUR_MS = 60 * 60_000;

function PlanForm({ monitors, onCreated }: { monitors: Monitor[]; onCreated: (w: MaintenanceWindow) => void }) {
  const dates = useDates();
  const [name, setName] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState(() => dates.toInput(new Date(Date.now() + HOUR_MS)));
  const [all, setAll] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!all && chosen.length === 0) return setError("Pick at least one API, or all of them.");
    setSaving(true);
    try {
      const created = await createMaintenanceWindow({
        name: name.trim(),
        startsAt: startsAt ? dates.fromInput(startsAt).toISOString() : undefined,
        endsAt: dates.fromInput(endsAt).toISOString(),
        apiConfigIds: all ? [] : chosen,
      });
      setName("");
      setStartsAt("");
      toast.success(created.state === "active" ? "Maintenance started. Down alerts are held back." : "Maintenance planned");
      onCreated(created);
    } catch (err) {
      setError(errorMessage(err, "Could not save it"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plan maintenance</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-5">
          <div className="grid gap-4 md:grid-cols-3">
            <Field>
              <FieldLabel htmlFor="window-name">What you are doing</FieldLabel>
              <Input id="window-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Database upgrade" required maxLength={80} />
            </Field>
            <Field>
              <FieldLabel htmlFor="window-start">Starts (empty means now)</FieldLabel>
              <Input id="window-start" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="window-end">Ends</FieldLabel>
              <Input id="window-end" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} required />
            </Field>
          </div>
          {dates.timeZone && <p className="-mt-2 text-sm text-muted-foreground">Times are in {zoneLabel(dates.timeZone)}.</p>}
          <fieldset className="grid gap-2.5">
            <legend className="mb-2.5 text-sm font-medium">APIs</legend>
            <CheckOption checked={all} onChange={setAll}>
              All of them, including ones you add later
            </CheckOption>
            {!all &&
              monitors.map((m) => (
                <CheckOption key={m._id} checked={chosen.includes(m._id)} onChange={(on) => setChosen((prev) => (on ? [...prev, m._id] : prev.filter((id) => id !== m._id)))}>
                  {m.name}
                </CheckOption>
              ))}
          </fieldset>
          <FormError>{error}</FormError>
          <Button type="submit" disabled={saving} className="justify-self-start">
            {saving ? "Saving…" : startsAt ? "Plan maintenance" : "Start maintenance"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function Maintenance() {
  const confirm = useConfirm();
  const dates = useDates();
  const [windows, setWindows] = useState<MaintenanceWindow[] | null>(null);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, configs] = await Promise.all([getMaintenanceWindows(), getConfigsWithStatus()]);
      setWindows(list);
      setMonitors(configs);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useLiveData(load, null);

  const monitorName = (id: string) => monitors.find((m) => m._id === id)?.name ?? "a deleted API";

  async function remove(w: MaintenanceWindow) {
    if (w.state !== "ended") {
      const sure = await confirm({
        title: w.state === "active" ? `End ${w.name} now?` : `Cancel ${w.name}?`,
        description:
          w.state === "active"
            ? "Alerts work normally again. If something is still down, you are told within a minute."
            : "The window is removed, and alerts are not held back at that time.",
        confirmLabel: w.state === "active" ? "End maintenance" : "Cancel maintenance",
        cancelLabel: "Keep it",
      });
      if (!sure) return;
    }
    try {
      await deleteMaintenanceWindow(w.id);
      setWindows((prev) => (prev ?? []).filter((x) => x.id !== w.id));
      toast.success(w.state === "active" ? `${w.name} ended` : w.state === "upcoming" ? `${w.name} cancelled` : `${w.name} removed from the list`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not change the maintenance"));
    }
  }

  return (
    <>
      <PageHeader title="Maintenance">
        During planned work, checks go on and outages are recorded, but down alerts are held back. If something is still down when the window ends, the alert is sent then.
      </PageHeader>
      {failed && <LoadError what="your maintenance windows" onRetry={load} />}
      {windows === null ? (
        !failed && <Skeleton className="h-80" />
      ) : (
        <>
          <PlanForm monitors={monitors} onCreated={(w) => setWindows((prev) => [w, ...(prev ?? [])])} />
          <Card className="gap-0 overflow-hidden py-0">
            <CardHeader className="gap-0 border-b px-4 py-4!">
              <CardTitle>Windows</CardTitle>
            </CardHeader>
            {windows.length === 0 ? (
              <EmptyState icon={WrenchIcon} title="Nothing planned" description="Windows stay listed for 30 days after they end." />
            ) : (
              <ul className="divide-y">
                {windows.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
                    <div className="min-w-0 flex-1 basis-60 text-sm">
                      <p className="font-medium break-words">{w.name}</p>
                      <p className="text-muted-foreground">
                        {dates.dateTime(w.startsAt)} to {dates.dateTime(w.endsAt)}
                      </p>
                      <p className="break-words text-muted-foreground">{w.apiConfigIds.length === 0 ? "All APIs" : w.apiConfigIds.map(monitorName).join(", ")}</p>
                    </div>
                    <Badge variant="outline" className={cn(STATE[w.state].color)}>
                      {STATE[w.state].label}
                    </Badge>
                    <Button variant="outline" size="sm" onClick={() => void remove(w)} aria-label={`${w.state === "active" ? "End" : w.state === "upcoming" ? "Cancel" : "Remove"} ${w.name}`}>
                      {w.state === "active" ? "End now" : w.state === "upcoming" ? "Cancel" : "Remove"}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
