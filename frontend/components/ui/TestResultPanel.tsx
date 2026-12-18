"use client";

import { useEffect, useRef } from "react";
import type { TestResult } from "@/services/apiConfig";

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
        <div
            ref={ref}
            className={`rounded-lg border p-4 text-sm ${
                result.isUp ? "border-green-200 bg-green-50" : "border-red-200 bg-red-50"
            }`}
            role="status"
        >
            <p className={`font-medium ${result.isUp ? "text-green-800" : "text-red-800"}`}>
                {result.isUp ? "Up" : "Down"}
                {result.statusCode != null && ` · status ${result.statusCode}`} · {result.responseTime} ms
            </p>

            {result.error && <p className="mt-1 text-red-700">{result.error.message}</p>}

            {result.failures.length > 0 && (
                <ul className="mt-2 space-y-1 text-red-700">
                    {result.failures.map((f, i) => (
                        <li key={i}>
                            {f.message}
                            <span className="text-red-500">
                                {" "}
                                (expected {f.expected}, got {f.actual})
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            {preview && (
                <details className="mt-3">
                    <summary className="cursor-pointer text-gray-600">Response body</summary>
                    <pre className="mt-2 max-h-48 overflow-auto rounded bg-white border border-gray-200 p-2 text-xs text-gray-800 whitespace-pre-wrap break-all">
                        {preview.slice(0, PREVIEW_CHARS)}
                        {(preview.length > PREVIEW_CHARS || result.bodyTruncated) && "\n… (cut off)"}
                    </pre>
                </details>
            )}
            <p className="mt-2 text-xs text-gray-500">Nothing was saved. This is only a trial request.</p>
        </div>
    );
}
