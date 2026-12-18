"use client";

import { useEffect, useState } from "react";
import { CheckOption } from "@/components/common/CheckOption";
import { BellIcon } from "@/components/icons/bell";
import { Button } from "@/components/ui/button";
import { getChannels, testMonitorAlert } from "@/services/alerts";
import type { AlertChannel, TestAlertResult } from "@/services/alerts";
import { errorMessage } from "@/services/apiClient";
import { cn } from "@/lib/utils";

interface Props {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  /** null means every channel that is turned on. */
  selected: string[] | null;
  onSelectedChange: (ids: string[] | null) => void;
  /** Set for a saved monitor: a test alert can be sent. */
  monitorId?: string;
}

function channelNote(c: AlertChannel): string {
  const notes = [c.type === "email" ? "email" : c.type === "webhook" ? "webhook" : c.type === "slack" ? "Slack" : "Discord"];
  if (!c.enabled) notes.push("turned off");
  if (c.type === "email" && !c.verified) notes.push("not confirmed");
  return notes.join(", ");
}

/** Whether a monitor sends alerts, and to which channels. */
export function AlertOptions({ enabled, onEnabledChange, selected, onSelectedChange, monitorId }: Props) {
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [results, setResults] = useState<TestAlertResult[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getChannels()
      .then((list) => !cancelled && setChannels(list))
      .catch(() => !cancelled && setChannels([])); // saving still works without the list
    return () => {
      cancelled = true;
    };
  }, []);

  function toggle(id: string) {
    // Start from "all that are on" the first time one is unticked.
    const current = selected ?? (channels ?? []).filter((c) => c.enabled).map((c) => c.id);
    onSelectedChange(current.includes(id) ? current.filter((c) => c !== id) : [...current, id]);
  }

  async function sendTest() {
    if (!monitorId) return;
    setError(null);
    setResults(null);
    setTesting(true);
    try {
      setResults(await testMonitorAlert(monitorId));
    } catch (err) {
      setError(errorMessage(err, "The test alert could not be sent"));
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="grid gap-3">
      <CheckOption checked={enabled} onChange={onEnabledChange}>
        Send an alert when it goes down, and another when it recovers
      </CheckOption>
      {enabled && (
        <div className="ml-6.5 grid gap-3">
          {channels === null && <p className="text-sm text-muted-foreground">Loading your channels</p>}
          {channels?.map((c) => (
            <CheckOption key={c.id} checked={selected ? selected.includes(c.id) : c.enabled} onChange={() => toggle(c.id)}>
              <span className="break-words">
                {c.name} <span className="text-muted-foreground">({channelNote(c)})</span>
              </span>
            </CheckOption>
          ))}
          <div className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {selected ? "Only the ticked channels are used." : "Every channel that is turned on is used."}
            {selected && (
              <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => onSelectedChange(null)}>
                Use all of them
              </Button>
            )}
          </div>
          {monitorId && (
            <div className="grid justify-items-start gap-2">
              <Button type="button" variant="outline" size="sm" onClick={sendTest} disabled={testing}>
                <BellIcon size={14} />
                {testing ? "Sending…" : "Send test alert"}
              </Button>
              <p className="text-sm text-muted-foreground">Goes to the channels as they were last saved.</p>
              {error && <p role="alert" className="text-sm text-down">{error}</p>}
              {results && (
                <ul role="status" className="grid gap-1 text-sm">
                  {results.map((r) => (
                    <li key={r.channelId} className={cn(r.status === "sent" ? "text-ok" : "text-down")}>
                      {r.channelName}: {r.status === "sent" ? "sent" : (r.error ?? r.status)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
