"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { EmptyState } from "@/components/common/EmptyState";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { FileTextIcon } from "@/components/icons/file-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useSettings } from "@/context/SettingsProvider";
import { useDates } from "@/hooks/useDates";
import { getConfigsWithStatus } from "@/services/apiConfig";
import { getLogsPage } from "@/services/monitorLogs";
import type { LogFilters, LogsPage } from "@/services/monitorLogs";
import { ChecksTable } from "./ChecksTable";

const PAGE_SIZE = 25;
const DAY_MS = 24 * 60 * 60_000;
const RESULTS = [
  { value: "all", label: "Any result" },
  { value: "ok", label: "Up" },
  { value: "slow", label: "Slow" },
  { value: "down", label: "Down" },
] as const;
type ResultFilter = (typeof RESULTS)[number]["value"];

export default function Logs() {
  const { settings } = useSettings();
  const dates = useDates();
  const wantedId = useSearchParams().get("api");

  const [apis, setApis] = useState<{ value: string; label: string }[] | null>(null);
  const [apiId, setApiId] = useState("");
  const [result, setResult] = useState<ResultFilter>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState(""); // `text`, a moment after typing stops

  // The server pages by cursor: page N starts where page N-1 ended, so the cursor of each
  // page is remembered as it is learned. Changing a filter starts again at the first page.
  const [page, setPage] = useState(0);
  const cursors = useRef<(string | null)[]>([null]);
  const [logs, setLogs] = useState<LogsPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<"apis" | "logs" | null>(null);
  const request = useRef(0);

  const restart = useCallback(() => {
    cursors.current = [null];
    setPage(0);
  }, []);
  const filter =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      restart();
    };

  const loadApis = useCallback(async () => {
    try {
      const list = (await getConfigsWithStatus()).map((m) => ({ value: m._id, label: m.name }));
      setApis(list);
      setFailed(null);
      // Keep the choice; otherwise the one in the address, otherwise the first
      setApiId((current) => [current, wantedId].find((id) => list.some((a) => a.value === id)) ?? list[0]?.value ?? "");
    } catch {
      setFailed("apis");
    }
  }, [wantedId]);
  useEffect(() => void loadApis(), [loadApis]);
  const { add } = useMonitorActions(loadApis);

  useEffect(() => {
    if (text.trim() === search) return;
    const timer = setTimeout(() => {
      setSearch(text.trim());
      restart();
    }, 300);
    return () => clearTimeout(timer);
  }, [text, search, restart]);

  const filters = useMemo<Omit<LogFilters, "apiConfigId" | "before">>(
    () => ({
      limit: PAGE_SIZE,
      status: result === "all" ? undefined : result === "down" ? "down" : "up",
      minResponseMs: result === "slow" ? settings.slowThresholdMs : undefined,
      maxResponseMs: result === "ok" ? settings.slowThresholdMs : undefined,
      // Whole days, on the clock of the account
      from: from ? dates.fromInput(from).toISOString() : undefined,
      to: to ? new Date(dates.fromInput(new Date(new Date(to).getTime() + DAY_MS).toISOString().slice(0, 10)).getTime() - 1).toISOString() : undefined,
      q: search || undefined,
    }),
    [result, from, to, search, settings.slowThresholdMs, dates]
  );
  const filtered = result !== "all" || Boolean(from || to || search);

  const load = useCallback(async () => {
    if (!apiId) return;
    const mine = ++request.current; // ignore an answer for filters that have since changed
    setLoading(true);
    try {
      const data = await getLogsPage({ ...filters, apiConfigId: apiId, before: cursors.current[page] ?? undefined });
      if (mine !== request.current) return;
      cursors.current[page + 1] = data.nextCursor;
      setLogs(data);
      setFailed(null);
    } catch {
      if (mine === request.current) setFailed("logs");
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [apiId, filters, page]);
  useEffect(() => void load(), [load]);

  function clear() {
    setResult("all");
    setFrom("");
    setTo("");
    setText("");
    setSearch("");
    restart();
  }

  const total = logs?.total ?? 0;
  const first = page * PAGE_SIZE + 1;

  return (
    <>
      <PageHeader title="Logs">Every check of one API: when it ran, how it went and what was wrong.</PageHeader>
      {failed === "apis" && <LoadError what="your APIs" onRetry={loadApis} />}
      {apis?.length === 0 ? (
        <Card>
          <EmptyState icon={FileTextIcon} title="No logs yet" description="Add an API first. Every check it gets is listed here.">
            <Button onClick={add}>Add API</Button>
          </EmptyState>
        </Card>
      ) : apis === null ? (
        !failed && <Skeleton className="h-96" />
      ) : (
        <>
          <Card className="py-5">
            <div className="grid gap-4 px-5 sm:grid-cols-2 lg:grid-cols-4">
              <Field>
                <FieldLabel htmlFor="log-api">API</FieldLabel>
                <ChoiceSelect id="log-api" value={apiId} onChange={filter(setApiId)} options={apis} />
              </Field>
              <Field>
                <FieldLabel htmlFor="log-result">Result</FieldLabel>
                <ChoiceSelect id="log-result" value={result} onChange={filter(setResult)} options={RESULTS} />
              </Field>
              <Field>
                <FieldLabel htmlFor="log-from">From</FieldLabel>
                <Input id="log-from" type="date" value={from} max={to || undefined} onChange={(e) => filter(setFrom)(e.target.value)} />
              </Field>
              <Field>
                <FieldLabel htmlFor="log-to">To</FieldLabel>
                <Input id="log-to" type="date" value={to} min={from || undefined} onChange={(e) => filter(setTo)(e.target.value)} />
              </Field>
              <InputGroup className="sm:col-span-2 lg:col-span-4">
                <InputGroupInput type="search" value={text} onChange={(e) => setText(e.target.value)} maxLength={100} aria-label="Search in the problem text" placeholder="Search in the problem, for example timed out or 503" />
                <InputGroupAddon>
                  <Search aria-hidden />
                </InputGroupAddon>
              </InputGroup>
            </div>
          </Card>

          {failed === "logs" && <LoadError what="the logs" onRetry={load} />}
          {logs === null ? (
            !failed && <Skeleton className="h-96" />
          ) : (
            <Card className="gap-0 overflow-hidden py-0" aria-busy={loading}>
              {logs.logs.length === 0 ? (
                <EmptyState
                  icon={FileTextIcon}
                  title={filtered ? "Nothing matches" : "No checks yet"}
                  description={filtered ? "Try other dates or fewer filters. Single checks are only kept for a limited time." : "The first check runs soon."}
                >
                  {filtered && (
                    <Button variant="outline" onClick={clear}>
                      Clear the filters
                    </Button>
                  )}
                </EmptyState>
              ) : (
                <>
                  <ChecksTable checks={logs.logs} dimmed={loading} />
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3">
                    <p className="text-sm text-muted-foreground" aria-live="polite">
                      {first.toLocaleString("en-US")} to {(first + logs.logs.length - 1).toLocaleString("en-US")} of {total.toLocaleString("en-US")}
                    </p>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => setPage(page - 1)} disabled={page === 0 || loading}>
                        Newer
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => setPage(page + 1)} disabled={!logs.nextCursor || loading}>
                        Older
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </Card>
          )}
        </>
      )}
    </>
  );
}
