"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/ConfirmProvider";
import ImportDialog from "@/components/monitors/ImportDialog";
import MonitorFormDialog from "@/components/monitors/MonitorFormDialog";
import { errorMessage } from "@/services/apiClient";
import { deleteApiConfig, pauseApiConfig, resumeApiConfig } from "@/services/apiConfig";
import type { Monitor } from "@/services/apiConfig";

interface MonitorActions {
  add: () => void;
  edit: (monitor: Monitor) => void;
  importFile: () => void;
  togglePause: (monitor: Monitor) => Promise<void>;
  /** Asks first. Resolves to true when the monitor is gone. */
  remove: (monitor: Monitor) => Promise<boolean>;
  subscribe: (listener: () => void) => () => void;
}

const Context = createContext<MonitorActions | null>(null);

/**
 * Adding, editing, importing, pausing and deleting monitors, for every page that offers it.
 * Pages that show monitors pass `useMonitorActions` a function that loads them again.
 */
export function MonitorActionsProvider({ children }: { children: React.ReactNode }) {
  const confirm = useConfirm();
  // undefined: closed. null: adding. A monitor: editing it.
  const [form, setForm] = useState<Monitor | null | undefined>(undefined);
  const [importing, setImporting] = useState(false);
  const listeners = useRef(new Set<() => void>());

  const changed = useCallback(() => listeners.current.forEach((listener) => listener()), []);
  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  const togglePause = useCallback(
    async (monitor: Monitor) => {
      try {
        await (monitor.paused ? resumeApiConfig : pauseApiConfig)(monitor._id);
        toast.success(`${monitor.name} ${monitor.paused ? "resumed" : "paused"}`);
        changed();
      } catch (err) {
        toast.error(errorMessage(err, `Could not ${monitor.paused ? "resume" : "pause"} ${monitor.name}`));
      }
    },
    [changed]
  );

  const remove = useCallback(
    async (monitor: Monitor) => {
      const sure = await confirm({
        title: `Delete ${monitor.name}?`,
        description: "Its checks stop, and its logs and incidents are deleted. This cannot be undone.",
        confirmLabel: "Delete API",
        cancelLabel: "Keep it",
        destructive: true,
      });
      if (!sure) return false;
      try {
        await deleteApiConfig(monitor._id);
        toast.success(`${monitor.name} deleted`);
        changed();
        return true;
      } catch (err) {
        toast.error(errorMessage(err, `Could not delete ${monitor.name}`));
        return false;
      }
    },
    [confirm, changed]
  );

  const value = useMemo<MonitorActions>(
    () => ({
      add: () => setForm(null),
      edit: (monitor) => setForm(monitor),
      importFile: () => setImporting(true),
      togglePause,
      remove,
      subscribe,
    }),
    [togglePause, remove, subscribe]
  );

  return (
    <Context.Provider value={value}>
      {children}
      {form !== undefined && (
        <MonitorFormDialog
          monitor={form}
          onClose={() => setForm(undefined)}
          onSaved={(name) => {
            toast.success(form ? `${name} saved` : `${name} added. The first check runs soon.`);
            setForm(undefined);
            changed();
          }}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImported={(created) => {
            toast.success(`Imported ${created} API${created === 1 ? "" : "s"}`);
            setImporting(false);
            changed();
          }}
        />
      )}
    </Context.Provider>
  );
}

/** `onChange` runs after any of the actions changed something, whoever started it. */
export function useMonitorActions(onChange?: () => void) {
  const actions = useContext(Context);
  if (!actions) throw new Error("useMonitorActions must be used inside <MonitorActionsProvider>");
  const { subscribe } = actions;
  useEffect(() => (onChange ? subscribe(onChange) : undefined), [subscribe, onChange]);
  return actions;
}
