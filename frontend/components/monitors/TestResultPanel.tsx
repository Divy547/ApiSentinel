"use client";

import { useEffect, useRef } from "react";
import { StatusBadge } from "@/components/common/StatusBadge";
import type { TestResult } from "@/services/apiConfig";
import { cn } from "@/lib/utils";

const PREVIEW_CHARS = 1500;

export default function TestResultPanel({ result }: { result: TestResult }) {
  const ref = useRef<HTMLDivElement>(null);
  // The panel sits at the bottom of a scrolling form, so bring it into view.
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [result]);

  const preview =
    result.data == null || result.data === ""
      ? ""
      : typeof result.data === "string"
        ? result.data
        : JSON.stringify(result.data, null, 2);

  return (
    <div ref={ref} role="status" className={cn("rounded-lg border bg-card p-4 text-sm", result.isUp ? "border-ok/50" : "border-down/50")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <StatusBadge status={result.isUp ? "ok" : "down"} label={result.isUp ? "Up" : "Down"} />
        {result.statusCode != null && <span>Status {result.statusCode}</span>}
        <span>{result.responseTime.toLocaleString("en-US")} ms</span>
      </div>
      {result.error && <p className="mt-3 text-down">{result.error.message}</p>}
      {result.failures.length > 0 && (
        <ul className="mt-3 grid gap-1">
          {result.failures.map((f, i) => (
            <li key={i}>
              <span className="text-down">{f.message}</span>
            </li>
          ))}
        </ul>
      )}
      {preview && (
        <details className="mt-3">
          <summary className="w-fit cursor-pointer rounded-sm text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">Response body</summary>
          <pre tabIndex={0} className="mt-2 max-h-48 overflow-auto rounded-md border bg-muted p-3 font-mono text-xs break-all whitespace-pre-wrap">
            {preview.slice(0, PREVIEW_CHARS)}
            {(preview.length > PREVIEW_CHARS || result.bodyTruncated) && "\n(cut off here)"}
          </pre>
        </details>
      )}
      <p className="mt-3 text-muted-foreground">This was only a trial. Nothing was saved.</p>
    </div>
  );
}
