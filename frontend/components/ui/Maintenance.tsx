"use client";

import { useEffect, useState } from "react";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import { errorMessage } from "@/services/apiClient";
import { getConfigsWithStatus } from "@/services/apiConfig";
import {
  createMaintenanceWindow,
  deleteMaintenanceWindow,
  getMaintenanceWindows,
} from "@/services/maintenance";
import type { MaintenanceWindow, WindowState } from "@/services/maintenance";

const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

type Monitor = { _id: string; name: string };

const STATE_STYLE: Record<WindowState, string> = {
  active: "bg-amber-100 text-amber-800",
  upcoming: "bg-indigo-100 text-indigo-800",
  ended: "bg-gray-100 text-gray-600",
};

/** A Date as the value of a datetime-local input, in the browser's time zone. */
function localInput(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

export default function Maintenance() {
  const { toast, show, close } = useToast();
  const [windows, setWindows] = useState<MaintenanceWindow[] | null>(null);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [failed, setFailed] = useState(false);

  const [name, setName] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState(() => localInput(new Date(Date.now() + 60 * 60_000)));
  const [allMonitors, setAllMonitors] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getMaintenanceWindows(), getConfigsWithStatus() as Promise<Monitor[]>])
      .then(([list, configs]) => {
        if (cancelled) return;
        setWindows(list);
        setMonitors(configs);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const monitorName = (id: string) => monitors.find((m) => m._id === id)?.name ?? "a deleted monitor";

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!allMonitors && chosen.size === 0) {
      setFormError("Choose at least one monitor, or tick all monitors");
      return;
    }
    setSaving(true);
    try {
      const created = await createMaintenanceWindow({
        name: name.trim(),
        startsAt: startsAt ? new Date(startsAt).toISOString() : undefined,
        endsAt: new Date(endsAt).toISOString(),
        apiConfigIds: allMonitors ? [] : [...chosen],
      });
      setWindows((prev) => [created, ...(prev ?? [])]);
      setName("");
      setStartsAt("");
      show("success", created.state === "active" ? "Maintenance started. Down alerts are held back." : "Maintenance scheduled");
    } catch (err) {
      setFormError(errorMessage(err, "Could not save the window"));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(w: MaintenanceWindow) {
    try {
      await deleteMaintenanceWindow(w.id);
      setWindows((prev) => (prev ?? []).filter((x) => x.id !== w.id));
      show("success", w.state === "ended" ? "Removed" : "Window cancelled. Held alerts are sent within a minute.");
    } catch (err) {
      show("error", errorMessage(err, "Could not cancel the window"));
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Maintenance</h1>
        <p className="text-gray-600">
          Planned work you do not want alerts for. While a window is open, monitors are still checked and an outage is
          still recorded, but its &quot;down&quot; alert is held back. If the outage is still going on when the window ends, the
          alert is sent then. An outage that is already over is never alerted.
        </p>
      </div>

      <form onSubmit={handleCreate} className="bg-white border border-gray-200 rounded-lg p-6 space-y-4">
        <p className="text-sm font-medium text-gray-900">Plan maintenance</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-sm font-medium text-gray-700">
            What
            <input
              className={`${inputClass} mt-1`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Database upgrade"
              required
              maxLength={80}
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Starts <span className="font-normal text-gray-500">(empty: now)</span>
            <input type="datetime-local" className={`${inputClass} mt-1`} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Ends
            <input type="datetime-local" className={`${inputClass} mt-1`} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} required />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700 mb-1">Monitors</legend>
          <label className="flex items-center gap-2 text-sm text-gray-900">
            <input type="checkbox" checked={allMonitors} onChange={(e) => setAllMonitors(e.target.checked)} />
            All monitors
          </label>
          {!allMonitors &&
            monitors.map((m) => (
              <label key={m._id} className="flex items-center gap-2 text-sm text-gray-900 ml-6">
                <input
                  type="checkbox"
                  checked={chosen.has(m._id)}
                  onChange={(e) =>
                    setChosen((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(m._id);
                      else next.delete(m._id);
                      return next;
                    })
                  }
                />
                {m.name}
              </label>
            ))}
        </fieldset>

        {formError && (
          <p role="alert" className="text-sm text-red-700">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
        >
          {saving ? "Saving…" : "Start or schedule"}
        </button>
      </form>

      {failed && <p className="text-sm text-red-700">Could not load your maintenance windows. Reload the page to try again.</p>}
      {!failed && windows === null && <Skeleton className="h-32 w-full" />}
      {windows && windows.length === 0 && <p className="text-sm text-gray-600">No maintenance planned.</p>}

      {windows && windows.length > 0 && (
        <ul className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-200">
          {windows.map((w) => (
            <li key={w.id} className="p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <div className="min-w-[12rem] flex-1">
                <p className="font-medium text-gray-900">{w.name}</p>
                <p className="text-gray-500">
                  {new Date(w.startsAt).toLocaleString()} to {new Date(w.endsAt).toLocaleString()}
                </p>
                <p className="text-gray-500">
                  {w.apiConfigIds.length === 0 ? "All monitors" : w.apiConfigIds.map(monitorName).join(", ")}
                </p>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${STATE_STYLE[w.state]}`}>{w.state}</span>
              <button type="button" onClick={() => handleDelete(w)} className="font-medium text-gray-600 hover:text-red-700">
                {w.state === "ended" ? "Remove" : "Cancel"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Toast toast={toast} onClose={close} />
    </div>
  );
}
