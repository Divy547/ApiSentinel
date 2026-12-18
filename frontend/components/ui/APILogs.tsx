"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight, Search } from "lucide-react";
import StatusBadge from "./StatusBadge";
import { getConfigsWithStatus } from "@/services/apiConfig";
import { getLogsPage } from "@/services/monitorLogs";
import type { LogFilters, LogsPage } from "@/services/monitorLogs";
import { useSettings } from "@/context/SettingsProvider";

import EmptyState from "@/components/ui/EmptyState";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import type { MonitorLog } from "@/types/logs";

type UiLog = {
    id: string;
    apiName: string;
    status: "healthy" | "slow" | "down";
    responseTime: number | null;
    timestamp: string;
    error: string | null;
};

const PAGE_SIZE = 25;

export default function APILogs() {
    const { settings } = useSettings();
    const { toast, show, close } = useToast();

    const [configs, setConfigs] = useState<{ _id: string; name: string }[]>([]);
    const [selectedAPI, setSelectedAPI] = useState<string>("all"); // stores apiConfigId
    const [selectedStatus, setSelectedStatus] = useState("all");
    const [fromDate, setFromDate] = useState<string>("");
    const [toDate, setToDate] = useState<string>("");
    const [searchText, setSearchText] = useState("");
    // The search box is sent to the server a moment after typing stops.
    const [search, setSearch] = useState("");

    // The server pages by cursor: page N starts where page N-1 ended, so the cursor for
    // each page is remembered as it is learned. Changing a filter starts again at page 1.
    const [page, setPage] = useState(0);
    const cursors = useRef<(string | null)[]>([null]);
    const [result, setResult] = useState<LogsPage | null>(null);
    const [loading, setLoading] = useState(false);

    function restart() {
        cursors.current = [null];
        setPage(0);
    }

    // load configs once
    useEffect(() => {
        async function loadConfigs() {
            try {
                setConfigs(await getConfigsWithStatus());
            } catch (err) {
                console.error(err);
                show("error", "Failed to load APIs.");
            }
        }

        loadConfigs();
    }, [show]);

    const appliedSearch = useRef("");
    useEffect(() => {
        const timer = setTimeout(() => {
            const next = searchText.trim();
            if (next === appliedSearch.current) return;
            appliedSearch.current = next;
            setSearch(next);
            cursors.current = [null];
            setPage(0);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchText]);

    // The filters, as the server understands them
    const filters = useMemo<Omit<LogFilters, "apiConfigId" | "before"> | null>(() => {
        const f: Omit<LogFilters, "apiConfigId" | "before"> = { limit: PAGE_SIZE };
        if (selectedStatus === "down") f.status = "down";
        if (selectedStatus === "slow") {
            f.status = "up";
            f.minResponseMs = settings.slowThresholdMs;
        }
        if (selectedStatus === "healthy") {
            f.status = "up";
            f.maxResponseMs = settings.slowThresholdMs;
        }
        // Dates are the viewer's calendar days
        if (fromDate) f.from = new Date(fromDate + "T00:00:00").toISOString();
        if (toDate) f.to = new Date(toDate + "T23:59:59.999").toISOString();
        if (search) f.q = search;
        return f;
    }, [selectedStatus, fromDate, toDate, search, settings.slowThresholdMs]);

    useEffect(() => {
        let cancelled = false; // ignore a slow response for filters that have since changed

        async function loadLogs() {
            if (selectedAPI === "all" || !filters) {
                setResult(null);
                setLoading(false);
                return;
            }
            setLoading(true);
            try {
                const before = cursors.current[page] ?? undefined;
                const data = await getLogsPage({ ...filters, apiConfigId: selectedAPI, before });
                if (cancelled) return;
                cursors.current[page + 1] = data.nextCursor;
                setResult(data);
            } catch (err) {
                if (cancelled) return;
                console.error(err);
                setResult(null);
                show("error", "Failed to load logs.");
            } finally {
                if (!cancelled) setLoading(false);
            }
        }
        loadLogs();
        return () => {
            cancelled = true;
        };
    }, [selectedAPI, filters, page, show]);

    // map backend log -> UI status badge
    const computeBadgeStatus = (log: MonitorLog): "healthy" | "slow" | "down" => {
        if (!log.isUp) return "down";
        if ((log.responseTime ?? 0) > settings.slowThresholdMs) return "slow";
        return "healthy";
    };

    const logs: UiLog[] = useMemo(() => {
        if (!result) return [];
        const apiName = configs.find((c) => c._id === selectedAPI)?.name || "Unknown API";
        return result.logs.map((l) => ({
            id: l._id,
            apiName,
            status: computeBadgeStatus(l),
            // A check with no answer has no meaningful time
            responseTime: l.statusCode != null ? l.responseTime : null,
            timestamp: new Date(l.checkedAt).toLocaleString(),
            error: l.error || null,
        }));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [result, configs, selectedAPI, settings.slowThresholdMs]);

    const total = result?.total ?? 0;
    const firstShown = total === 0 ? 0 : page * PAGE_SIZE + 1;
    const lastShown = page * PAGE_SIZE + logs.length;

    // dropdown options
    const apis = configs.map((c) => ({ id: c._id, name: c.name }));

    return (
        <div className="space-y-6">
            {/* Header */}
            <div>
                <h1 className="text-2xl font-semibold text-gray-900 mb-2">API Logs</h1>
                <p className="text-gray-600">View historical monitoring logs and errors</p>
            </div>

            {/* Filter Bar */}
            <div className="bg-white rounded-lg border border-gray-200 p-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    {/* API Filter */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            API
                        </label>
                        <select
                            value={selectedAPI}
                            onChange={(e) => {
                                setSelectedAPI(e.target.value);
                                restart();
                            }}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                        >
                            <option value="all">Select an API...</option>
                            {apis.map((api) => (
                                <option key={api.id} value={api.id}>
                                    {api.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Status Filter */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            Status
                        </label>
                        <select
                            value={selectedStatus}
                            onChange={(e) => {
                                setSelectedStatus(e.target.value);
                                restart();
                            }}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                        >
                            <option value="all">All Statuses</option>
                            <option value="healthy">Healthy</option>
                            <option value="slow">Slow</option>
                            <option value="down">Down</option>
                        </select>
                    </div>

                    {/* Date Range */}
                    <div className="md:col-span-2">
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            Date Range
                        </label>
                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <input
                                    type="date"
                                    value={fromDate}
                                    onChange={(e) => {
                                        setFromDate(e.target.value);
                                        restart();
                                    }}
                                    className="w-full px-3 py-2 pl-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                />
                                <Calendar className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            </div>
                            <span className="flex items-center text-gray-500">to</span>
                            <div className="relative flex-1">
                                <input
                                    type="date"
                                    value={toDate}
                                    onChange={(e) => {
                                        setToDate(e.target.value);
                                        restart();
                                    }}
                                    className="w-full px-3 py-2 pl-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                />
                                <Calendar className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            </div>
                        </div>
                    </div>
                </div>
                <div className="mt-4 relative">
                    <input
                        type="search"
                        aria-label="Search error messages"
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        placeholder="Search error messages, for example timed out or 503"
                        maxLength={100}
                        className="w-full px-3 py-2 pl-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                    />
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
            </div>

            {/* Logs Table */}
            <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full">
                        <thead className="bg-gray-50 border-b border-gray-200">
                            <tr>
                                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                                    API Name
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                                    Status
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                                    Response Time
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                                    Timestamp
                                </th>
                                <th className="px-6 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                                    Error Message
                                </th>
                            </tr>
                        </thead>

                        <tbody className="divide-y divide-gray-200">
                            {/* ✅ Case 0: no API selected */}
                            {selectedAPI === "all" ? (
                                <tr>
                                    <td colSpan={5} className="p-6">
                                        <EmptyState
                                            title="Select an API to view logs"
                                            description="Choose an API from the dropdown above. Logs will appear after the monitoring cycle runs."
                                        />
                                    </td>
                                </tr>
                            ) : loading ? (
                                /* ✅ Case 1: loading skeleton rows */
                                [...Array(8)].map((_, i) => (
                                    <tr key={i}>
                                        <td colSpan={5} className="px-6 py-4">
                                            <Skeleton className="h-6 w-full" />
                                        </td>
                                    </tr>
                                ))
                            ) : logs.length === 0 ? (
                                /* ✅ Case 2: API selected but no logs */
                                <tr>
                                    <td colSpan={5} className="p-6">
                                        <EmptyState
                                            title={filters && Object.keys(filters).length > 1 ? "No logs match these filters" : "No logs yet"}
                                            description={
                                                filters && Object.keys(filters).length > 1
                                                    ? "Try a wider date range or clear the filters. Check logs are kept for a limited time."
                                                    : "Wait for the next scheduled check or check if the API is reachable."
                                            }
                                        />
                                    </td>
                                </tr>
                            ) : (
                                /* ✅ Case 3: show logs */
                                logs.map((log, index) => (
                                    <tr
                                        key={log.id}
                                        className={`hover:bg-gray-50 transition-colors ${index % 2 === 0 ? "bg-white" : "bg-gray-50/50"
                                            }`}
                                    >
                                        <td className="px-6 py-4">
                                            <p className="font-medium text-gray-900">{log.apiName}</p>
                                        </td>

                                        <td className="px-6 py-4">
                                            <StatusBadge
                                                status={log.status}
                                                slowThresholdMs={settings.slowThresholdMs}
                                            />
                                        </td>

                                        <td className="px-6 py-4">
                                            {log.responseTime !== null ? (
                                                <p className="text-sm text-gray-900">{log.responseTime} ms</p>
                                            ) : (
                                                <p className="text-sm text-gray-400">—</p>
                                            )}
                                        </td>

                                        <td className="px-6 py-4">
                                            <p className="text-sm text-gray-600 font-mono">{log.timestamp}</p>
                                        </td>

                                        <td className="px-6 py-4">
                                            {log.error ? (
                                                <p
                                                    className="text-sm text-red-600 truncate max-w-xs"
                                                    title={log.error}
                                                >
                                                    {log.error}
                                                </p>
                                            ) : (
                                                <p className="text-sm text-gray-400">—</p>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>

                    </table>
                </div>

                {/* Pagination */}
                {selectedAPI !== "all" && !loading && logs.length > 0 && (
                    <div className="flex items-center justify-between px-6 py-4 border-t border-gray-200 bg-gray-50">
                        <p className="text-sm text-gray-600">
                            Showing <span className="font-medium">{firstShown}</span> to{" "}
                            <span className="font-medium">{lastShown}</span> of{" "}
                            <span className="font-medium">{total}</span> results
                        </p>

                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => setPage(Math.max(0, page - 1))}
                                disabled={page === 0}
                                aria-label="Newer logs"
                                className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <ChevronLeft className="w-5 h-5" />
                            </button>
                            <span className="text-sm text-gray-600">Page {page + 1}</span>
                            <button
                                onClick={() => setPage(page + 1)}
                                disabled={!result?.nextCursor}
                                aria-label="Older logs"
                                className="p-2 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <ChevronRight className="w-5 h-5" />
                            </button>
                        </div>
                    </div>
                )}
            </div>
            <Toast toast={toast} onClose={close} />
        </div>
    );
}
