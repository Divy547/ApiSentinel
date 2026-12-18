"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import { errorMessage } from "@/services/apiClient";
import { getConfigsWithStatus } from "@/services/apiConfig";
import { deleteMyStatusPage, getMyStatusPage, saveMyStatusPage } from "@/services/statusPage";

const MAX_MONITORS = 10;
const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

type Monitor = { _id: string; name: string };

export default function StatusPageSettings() {
  const { toast, show, close } = useToast();
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [exists, setExists] = useState(false);

  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [enabled, setEnabled] = useState(true);
  // monitor id -> display name ("" = use the monitor's own name); absent = not on the page
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getConfigsWithStatus() as Promise<Monitor[]>, getMyStatusPage()])
      .then(([list, page]) => {
        if (cancelled) return;
        setMonitors(list);
        if (page) {
          setExists(true);
          setSlug(page.slug);
          setTitle(page.title);
          setEnabled(page.enabled);
          setChosen(Object.fromEntries(page.monitors.map((m) => [m.id, m.displayName ?? ""])));
        }
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const count = Object.keys(chosen).length;
  const publicPath = `/status/${slug}`;

  function toggle(id: string, on: boolean) {
    setChosen((prev) => {
      const next = { ...prev };
      if (on) next[id] = "";
      else delete next[id];
      return next;
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await saveMyStatusPage({
        slug: slug.trim().toLowerCase(),
        title: title.trim(),
        enabled,
        // Keep the list in the order the monitors are shown here
        monitors: (monitors ?? [])
          .filter((m) => m._id in chosen)
          .map((m) => ({ id: m._id, displayName: chosen[m._id]?.trim() || undefined })),
      });
      setExists(true);
      show("success", enabled ? "Status page saved" : "Saved. The page is not public.");
    } catch (err) {
      setFormError(errorMessage(err, "Could not save the page"));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    try {
      await deleteMyStatusPage();
      setExists(false);
      setSlug("");
      setTitle("");
      setChosen({});
      setConfirmRemove(false);
      show("success", "Status page removed");
    } catch (err) {
      show("error", errorMessage(err, "Could not remove the page"));
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Status page</h1>
        <p className="text-gray-600">
          A public page anyone can open without an account. It shows each chosen monitor&apos;s state, its uptime over 90
          days and recent incidents, and only that: never the address, headers or error messages of a monitor.
        </p>
      </div>

      {failed && <p className="text-sm text-red-700">Could not load your monitors. Reload the page to try again.</p>}
      {!failed && monitors === null && <Skeleton className="h-64 w-full" />}

      {monitors && monitors.length === 0 && (
        <p className="text-sm text-gray-600">
          Add a monitor on the{" "}
          <Link href="/dashboard/api-management" className="text-indigo-600 underline">
            APIs page
          </Link>{" "}
          first.
        </p>
      )}

      {monitors && monitors.length > 0 && (
        <form onSubmit={handleSave} className="bg-white border border-gray-200 rounded-lg p-6 space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-gray-700">
              Address
              <div className="mt-1 flex items-center gap-1 text-gray-500 font-normal">
                <span className="text-sm">/status/</span>
                <input
                  className={inputClass}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="my-app"
                  required
                  maxLength={40}
                />
              </div>
              <span className="block text-xs text-gray-500 font-normal mt-1">
                Lowercase letters, digits and hyphens, 3 to 40 characters.
              </span>
            </label>
            <label className="block text-sm font-medium text-gray-700">
              Title
              <input
                className={`${inputClass} mt-1`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="My App status"
                required
                maxLength={80}
              />
            </label>
          </div>

          <fieldset>
            <legend className="text-sm font-medium text-gray-700 mb-2">
              Monitors to show ({count} of {MAX_MONITORS} at most)
            </legend>
            <ul className="space-y-2">
              {monitors.map((m) => {
                const on = m._id in chosen;
                return (
                  <li key={m._id} className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm text-gray-900 min-w-[12rem]">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!on && count >= MAX_MONITORS}
                        onChange={(e) => toggle(m._id, e.target.checked)}
                      />
                      {m.name}
                    </label>
                    {on && (
                      <input
                        className={`${inputClass} max-w-xs`}
                        value={chosen[m._id] ?? ""}
                        onChange={(e) => setChosen((prev) => ({ ...prev, [m._id]: e.target.value }))}
                        placeholder="Name shown to visitors (optional)"
                        maxLength={60}
                        aria-label={`Name shown to visitors for ${m.name}`}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>

          <label className="flex items-center gap-2 text-sm text-gray-900">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Public (visitors can open the page)
          </label>

          {formError && (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          )}

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? "Saving…" : exists ? "Save changes" : "Create page"}
            </button>
            {exists &&
              (confirmRemove ? (
                <span className="text-sm text-gray-700">
                  Remove the page for good?{" "}
                  <button type="button" onClick={handleRemove} className="font-medium text-red-700 underline">
                    Yes, remove
                  </button>{" "}
                  <button type="button" onClick={() => setConfirmRemove(false)} className="underline">
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="text-sm font-medium text-gray-600 hover:text-red-700"
                >
                  Remove page
                </button>
              ))}
          </div>
        </form>
      )}

      {exists && enabled && (
        <div className="bg-white border border-gray-200 rounded-lg p-6 space-y-3 text-sm">
          <p className="font-medium text-gray-900">Your public page</p>
          <a
            href={publicPath}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-indigo-600 hover:underline"
          >
            {origin}
            {publicPath} <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <p className="font-medium text-gray-900 pt-2">Badge (Markdown)</p>
          <code className="block bg-gray-50 border border-gray-200 rounded px-3 py-2 font-mono text-xs break-all select-all">
            {`[![status](${origin}/api/public/status/${slug}/badge.svg)](${origin}${publicPath})`}
          </code>
        </div>
      )}
      <Toast toast={toast} onClose={close} />
    </div>
  );
}
