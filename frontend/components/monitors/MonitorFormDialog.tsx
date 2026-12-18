"use client";

import { useState } from "react";
import { CheckOption } from "@/components/common/CheckOption";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { FormError } from "@/components/common/FormError";
import { PlayIcon } from "@/components/icons/play";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/services/apiClient";
import { createApiConfig, INTERVAL_OPTIONS, testApi, THRESHOLD_OPTIONS, updateApiConfig } from "@/services/apiConfig";
import type { HttpMethod, Monitor, TestRequest, TestResult } from "@/services/apiConfig";
import { formToRules, rulesToForm } from "@/utils/rulesForm";
import { everyMinutes } from "@/utils/status";
import { AlertOptions } from "./AlertOptions";
import { PairsEditor } from "./PairsEditor";
import type { Pair } from "./PairsEditor";
import ResponseRulesEditor from "./ResponseRulesEditor";
import TestResultPanel from "./TestResultPanel";

interface Props {
  /** The monitor to edit; null adds a new one. */
  monitor: Monitor | null;
  onClose: () => void;
  onSaved: (name: string) => void;
}

type Section = "request" | "rules" | "alerts";
type Problem = { message: string; section?: Section };

const METHODS = (["GET", "POST", "PUT", "DELETE"] as const).map((m) => ({ value: m, label: m }));
const INTERVALS = INTERVAL_OPTIONS.map((n) => ({ value: n as number, label: everyMinutes(n) }));
const FAILURES = THRESHOLD_OPTIONS.map((n) => ({ value: n as number, label: n === 1 ? "1 failed check" : `${n} failed checks in a row` }));
const SUCCESSES = THRESHOLD_OPTIONS.map((n) => ({ value: n as number, label: n === 1 ? "1 good check" : `${n} good checks in a row` }));

// The API keeps headers and query parameters as an object; the form edits rows.
const toPairs = (data?: Record<string, string>): Pair[] => Object.entries(data ?? {}).map(([key, value]) => ({ key, value: String(value) }));
const toObject = (pairs: Pair[]): Record<string, string> =>
  Object.fromEntries(pairs.filter((p) => p.key.trim()).map((p) => [p.key.trim(), p.value]));

/** Mount only while open: the fields are filled from `monitor` on mount. */
export default function MonitorFormDialog({ monitor, onClose, onSaved }: Props) {
  const [name, setName] = useState(monitor?.name ?? "");
  const [method, setMethod] = useState<HttpMethod>(monitor?.method ?? "GET");
  const [url, setUrl] = useState(monitor?.url ?? "");
  const [intervalMin, setIntervalMin] = useState(monitor?.intervalMin ?? 5);
  const [failuresToOpen, setFailuresToOpen] = useState(monitor?.failuresToOpen ?? 3);
  const [successesToClose, setSuccessesToClose] = useState(monitor?.successesToClose ?? 2);
  const [headers, setHeaders] = useState(() => toPairs(monitor?.headers));
  const [queryParams, setQueryParams] = useState(() => toPairs(monitor?.queryParams));
  const [body, setBody] = useState(() => (monitor?.body != null ? JSON.stringify(monitor.body, null, 2) : ""));
  const [rules, setRules] = useState(() => rulesToForm(monitor?.rules));
  const [alertsEnabled, setAlertsEnabled] = useState(monitor?.alertsEnabled ?? true);
  const [sslWarnings, setSslWarnings] = useState(monitor?.sslWarnings ?? true);
  const [channelIds, setChannelIds] = useState<string[] | null>(monitor?.alertChannelIds ?? null);

  // Sections that already hold something start open
  const [open, setOpen] = useState<string[]>(() => [
    ...(headers.length || queryParams.length || body ? ["request"] : []),
    ...(monitor?.rules && Object.keys(monitor.rules).length ? ["rules"] : []),
  ]);
  const [busy, setBusy] = useState<"test" | "save" | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Reads the form into a request, or says what is wrong and where.
  function buildRequest(): { problem: Problem } | { request: Omit<TestRequest, "configId"> } {
    if (!url.trim()) return { problem: { message: "Enter the address to call." } };

    let parsedBody: unknown = null; // null, unlike undefined, clears a saved body
    if (body.trim()) {
      try {
        parsedBody = JSON.parse(body);
      } catch {
        return { problem: { message: "The request body is not valid JSON.", section: "request" } };
      }
    }
    const checked = formToRules(rules);
    if (!checked.ok) return { problem: { message: checked.error, section: "rules" } };

    return {
      request: {
        method,
        url: url.trim(),
        // Saved secrets come back as ********. Sending that back keeps the saved value.
        headers: toObject(headers),
        queryParams: toObject(queryParams),
        body: parsedBody,
        rules: checked.rules, // {} clears the rules
      },
    };
  }

  function report({ message, section }: Problem) {
    setError(message);
    if (section) setOpen((prev) => (prev.includes(section) ? prev : [...prev, section]));
  }

  async function handleTest() {
    setError(null);
    setResult(null);
    const built = buildRequest();
    if ("problem" in built) return report(built.problem);
    setBusy("test");
    try {
      setResult(await testApi({ ...built.request, configId: monitor?._id }));
    } catch (err) {
      setError(errorMessage(err, "The test request failed"));
    } finally {
      setBusy(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    setError(null);
    if (!name.trim()) return report({ message: "Give it a name." });
    const built = buildRequest();
    if ("problem" in built) return report(built.problem);

    const payload = { ...built.request, name: name.trim(), intervalMin, failuresToOpen, successesToClose, alertsEnabled, sslWarnings, alertChannelIds: channelIds };
    setBusy("save");
    try {
      if (monitor) await updateApiConfig(monitor._id, payload);
      else await createApiConfig(payload);
      onSaved(payload.name);
    } catch (err) {
      setError(errorMessage(err, "Could not save it"));
      setBusy(null);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl"
        // A stray click outside would throw away what was typed
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="border-b px-6 py-5 text-left">
          <DialogTitle>{monitor ? `Edit ${monitor.name}` : "Add an API"}</DialogTitle>
          <DialogDescription>{monitor ? "Changes apply from the next check." : "A name and an address are enough. The rest has sensible defaults."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSave} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-6 py-5">
            <div className="grid gap-5 sm:grid-cols-[1fr_12rem]">
              <Field>
                <FieldLabel htmlFor="monitor-name">Name</FieldLabel>
                <Input id="monitor-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments API" autoComplete="off" />
              </Field>
              <Field>
                <FieldLabel htmlFor="monitor-interval">Check it</FieldLabel>
                <ChoiceSelect id="monitor-interval" value={intervalMin} onChange={setIntervalMin} options={INTERVALS} />
              </Field>
            </div>
            <div className="grid gap-5 sm:grid-cols-[8rem_1fr]">
              <Field>
                <FieldLabel htmlFor="monitor-method">Method</FieldLabel>
                <ChoiceSelect id="monitor-method" value={method} onChange={setMethod} options={METHODS} />
              </Field>
              <Field>
                <FieldLabel htmlFor="monitor-url">Address</FieldLabel>
                <Input id="monitor-url" type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.com/health" autoComplete="off" spellCheck={false} className="font-mono" />
              </Field>
            </div>
            {method !== "GET" && (
              <p className="text-sm text-slow">This {method} request is sent on every check, {everyMinutes(intervalMin).toLowerCase()}. Make sure repeating it is safe.</p>
            )}

            <Accordion type="multiple" value={open} onValueChange={setOpen} className="-mx-6 border-t px-6">
              <AccordionItem value="request">
                <AccordionTrigger>Headers, parameters and body</AccordionTrigger>
                <AccordionContent className="grid gap-5 px-1">
                  <PairsEditor legend="Headers" noun="header" hint="Values are stored encrypted and shown as ******** afterwards." pairs={headers} onChange={setHeaders} />
                  <PairsEditor legend="Query parameters" noun="parameter" pairs={queryParams} onChange={setQueryParams} />
                  <Field>
                    <FieldLabel htmlFor="monitor-body">Request body (JSON)</FieldLabel>
                    <Textarea id="monitor-body" value={body} onChange={(e) => setBody(e.target.value)} placeholder={'{\n  "key": "value"\n}'} rows={5} spellCheck={false} className="font-mono text-sm" />
                  </Field>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="rules">
                <AccordionTrigger>What counts as a good answer</AccordionTrigger>
                <AccordionContent className="px-1">
                  <ResponseRulesEditor value={rules} onChange={setRules} />
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="alerts">
                <AccordionTrigger>Incidents and alerts</AccordionTrigger>
                <AccordionContent className="grid gap-5 px-1">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="monitor-open">Open an incident after</FieldLabel>
                      <ChoiceSelect id="monitor-open" value={failuresToOpen} onChange={setFailuresToOpen} options={FAILURES} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="monitor-close">Close it after</FieldLabel>
                      <ChoiceSelect id="monitor-close" value={successesToClose} onChange={setSuccessesToClose} options={SUCCESSES} />
                    </Field>
                  </div>
                  <AlertOptions enabled={alertsEnabled} onEnabledChange={setAlertsEnabled} selected={channelIds} onSelectedChange={setChannelIds} monitorId={monitor?._id} />
                  {url.trim().toLowerCase().startsWith("https://") && (
                    <CheckOption checked={sslWarnings} onChange={setSslWarnings} hint="14, 7, 3 and 1 days before.">
                      Warn me before its HTTPS certificate expires
                    </CheckOption>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
            {result && <TestResultPanel result={result} />}
          </div>
          <div className="grid gap-3 border-t px-6 py-4">
            <FormError>{error}</FormError>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" className="mr-auto" onClick={handleTest} disabled={busy !== null}>
                <PlayIcon size={16} />
                {busy === "test" ? "Testing…" : "Test now"}
              </Button>
              <Button type="button" variant="ghost" className="max-sm:hidden" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy !== null}>
                {busy === "save" ? "Saving…" : monitor ? "Save changes" : "Add API"}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
