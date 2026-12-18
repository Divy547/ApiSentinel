"use client";

import { useState } from "react";
import { CheckOption } from "@/components/common/CheckOption";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { FormError } from "@/components/common/FormError";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/services/apiClient";
import { importMonitors, INTERVAL_OPTIONS } from "@/services/apiConfig";
import type { ImportResult } from "@/services/apiConfig";
import { everyMinutes } from "@/utils/status";

const MAX_BYTES = 1_000_000; // the server accepts 1 MB
const INTERVALS = INTERVAL_OPTIONS.map((n) => ({ value: n as number, label: everyMinutes(n) }));
const apis = (n: number) => `${n} API${n === 1 ? "" : "s"}`;

interface Props {
  onClose: () => void;
  onImported: (created: number) => void;
}

/** Creates monitors from a Postman collection or an OpenAPI file, after showing what it would create. */
export default function ImportDialog({ onClose, onImported }: Props) {
  const [source, setSource] = useState("");
  const [includeUnsafe, setIncludeUnsafe] = useState(false);
  const [intervalMin, setIntervalMin] = useState(5);
  const [baseUrl, setBaseUrl] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Any change to the input makes the preview stale.
  const changed =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPreview(null);
      setError(null);
    };

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_BYTES) return setError("That file is larger than 1 MB, the most that can be imported.");
    changed(setSource)(await file.text());
  }

  async function run(dryRun: boolean) {
    setBusy(true);
    setError(null);
    try {
      const result = await importMonitors({ source, dryRun, includeUnsafeMethods: includeUnsafe, intervalMin, baseUrl: baseUrl.trim() || undefined });
      if (dryRun) setPreview(result);
      else onImported(result.monitors.length);
    } catch (err) {
      setError(errorMessage(err, "The file could not be imported"));
    } finally {
      setBusy(false);
    }
  }

  const count = preview?.monitors.length ?? 0;

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-6 py-5 text-left">
          <DialogTitle>Import APIs</DialogTitle>
          <DialogDescription>From a Postman collection (v2) or an OpenAPI / Swagger file. You see the list before anything is created.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-6 py-5">
          <Field>
            <FieldLabel htmlFor="import-file">File (JSON or YAML)</FieldLabel>
            <Input id="import-file" type="file" accept=".json,.yaml,.yml,application/json" onChange={(e) => handleFile(e.target.files?.[0])} />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="import-interval">Check them</FieldLabel>
              <ChoiceSelect id="import-interval" value={intervalMin} onChange={changed(setIntervalMin)} options={INTERVALS} />
            </Field>
            <Field>
              <FieldLabel htmlFor="import-base">Server address</FieldLabel>
              <Input id="import-base" type="url" value={baseUrl} onChange={(e) => changed(setBaseUrl)(e.target.value)} placeholder="https://api.example.com" className="font-mono" aria-describedby="import-base-hint" />
              <FieldDescription id="import-base-hint">Only for OpenAPI files that do not name one.</FieldDescription>
            </Field>
          </div>
          <CheckOption
            checked={includeUnsafe}
            onChange={changed(setIncludeUnsafe)}
            hint={`The request is sent on every check, so a DELETE would run ${everyMinutes(intervalMin).toLowerCase()}. Otherwise only GET requests are imported.`}
          >
            Also import POST, PUT and DELETE requests
          </CheckOption>

          {preview && (
            <div className="grid gap-3 text-sm" role="status">
              <p className="font-semibold">{count === 0 ? "There is nothing to import" : `${apis(count)} will be added`}</p>
              {count > 0 && (
                <ul tabIndex={0} aria-label="APIs to add" className="max-h-48 divide-y overflow-y-auto rounded-md border">
                  {preview.monitors.map((m, i) => (
                    <li key={i} className="grid px-3 py-2">
                      <span className="font-medium">{m.name}</span>
                      <span className="truncate text-muted-foreground">
                        {m.method} {m.url}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {preview.warnings.map((w, i) => (
                <p key={i} className="text-slow">
                  {w}
                </p>
              ))}
              {preview.skipped.length > 0 && (
                <details>
                  <summary className="w-fit cursor-pointer rounded-sm text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">{preview.skipped.length} skipped</summary>
                  <ul tabIndex={0} aria-label="Skipped requests" className="mt-2 grid max-h-40 gap-1 overflow-y-auto">
                    {preview.skipped.map((s, i) => (
                      <li key={i} className="text-muted-foreground">
                        <span className="text-foreground">{s.name}:</span> {s.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>
        <div className="grid gap-3 border-t px-6 py-4">
          <FormError>{error}</FormError>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            {count > 0 ? (
              <Button onClick={() => run(false)} disabled={busy}>
                {busy ? "Importing…" : `Import ${apis(count)}`}
              </Button>
            ) : (
              <Button onClick={() => run(true)} disabled={busy || !source}>
                {busy ? "Reading…" : "Preview"}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
