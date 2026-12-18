"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { errorMessage } from "@/services/apiClient";
import { importMonitors, INTERVAL_OPTIONS } from "@/services/apiConfig";
import type { ImportResult } from "@/services/apiConfig";
import MethodBadge from "./MethodBadge";

const MAX_BYTES = 1_000_000; // the server accepts 1 MB
const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

interface Props {
  onClose: () => void;
  onImported: (created: number) => void;
}

export default function ImportModal({ onClose, onImported }: Props) {
  const [fileName, setFileName] = useState("");
  const [source, setSource] = useState("");
  const [includeUnsafe, setIncludeUnsafe] = useState(false);
  const [intervalMin, setIntervalMin] = useState<number>(5);
  const [baseUrl, setBaseUrl] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Any change to the input makes the preview stale.
  const changed = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPreview(null);
    setError(null);
  };

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError("That file is larger than 1 MB, the most that can be imported.");
      return;
    }
    setFileName(file.name);
    changed(setSource)(await file.text());
  }

  async function run(dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      const result = await importMonitors({
        source,
        dryRun,
        includeUnsafeMethods: includeUnsafe,
        intervalMin,
        baseUrl: baseUrl.trim() || undefined,
      });
      if (dryRun) setPreview(result);
      else onImported(result.monitors.length);
    } catch (err) {
      setError(errorMessage(err, "The import failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-label="Import monitors" className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-xl font-semibold text-gray-900">Import APIs</h2>
          <button onClick={onClose} aria-label="Close" className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto text-sm">
          <p className="text-gray-600">
            Upload a Postman collection (v2) or an OpenAPI / Swagger file, in JSON or YAML. You see what would be created before anything is.
          </p>

          <label className="block font-medium text-gray-700">
            File
            <input
              type="file"
              accept=".json,.yaml,.yml,application/json"
              onChange={(e) => handleFile(e.target.files?.[0])}
              className="mt-1 block w-full text-sm text-gray-700"
            />
            {fileName && <span className="text-xs font-normal text-gray-500">{fileName}</span>}
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block font-medium text-gray-700">
              Check every
              <select className={`${inputClass} mt-1`} value={intervalMin} onChange={(e) => changed(setIntervalMin)(Number(e.target.value))}>
                {INTERVAL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} minute{m === 1 ? "" : "s"}
                  </option>
                ))}
              </select>
            </label>
            <label className="block font-medium text-gray-700">
              Base URL <span className="font-normal text-gray-500">(OpenAPI files without a server address)</span>
              <input className={`${inputClass} mt-1`} value={baseUrl} onChange={(e) => changed(setBaseUrl)(e.target.value)} placeholder="https://api.example.com" />
            </label>
          </div>

          <label className="flex items-start gap-2 text-gray-800">
            <input type="checkbox" checked={includeUnsafe} onChange={(e) => changed(setIncludeUnsafe)(e.target.checked)} className="mt-1" />
            <span>
              Also import POST, PUT and DELETE requests.
              <span className="block text-xs text-gray-500">
                A monitor sends its request on every check, so a DELETE would run every {intervalMin} minutes. Only GET requests are imported otherwise.
              </span>
            </span>
          </label>

          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}

          {preview && (
            <div className="space-y-3">
              <p className="font-medium text-gray-900">
                {preview.monitors.length === 0
                  ? "Nothing to import."
                  : `${preview.monitors.length} monitor${preview.monitors.length === 1 ? "" : "s"} will be created`}
              </p>
              {preview.monitors.length > 0 && (
                <ul className="border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-48 overflow-y-auto">
                  {preview.monitors.map((m, i) => (
                    <li key={i} className="px-3 py-2 flex items-center gap-2">
                      <MethodBadge method={m.method} />
                      <span className="text-gray-900">{m.name}</span>
                      <span className="text-xs text-gray-500 font-mono truncate">{m.url}</span>
                    </li>
                  ))}
                </ul>
              )}
              {preview.warnings.map((w, i) => (
                <p key={i} className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {w}
                </p>
              ))}
              {preview.skipped.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-gray-700">{preview.skipped.length} skipped</summary>
                  <ul className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                    {preview.skipped.map((s, i) => (
                      <li key={i} className="text-gray-600">
                        <span className="font-medium text-gray-800">{s.name}</span>: {s.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg">
            Cancel
          </button>
          {preview && preview.monitors.length > 0 ? (
            <button
              onClick={() => run(false)}
              disabled={busy}
              className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
            >
              {busy ? "Importing…" : `Import ${preview.monitors.length}`}
            </button>
          ) : (
            <button
              onClick={() => run(true)}
              disabled={busy || !source}
              className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
            >
              {busy ? "Reading…" : "Preview"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
