"use client";

import { useEffect, useState } from "react";
import { X, Plus, Trash2 } from "lucide-react";
import { createApiConfig, INTERVAL_OPTIONS, testApi, THRESHOLD_OPTIONS, updateApiConfig } from "@/services/apiConfig";
import type { TestRequest, TestResult } from "@/services/apiConfig";
import { errorMessage } from "@/services/apiClient";
import { getChannels, testMonitorAlert } from "@/services/alerts";
import type { AlertChannel, TestAlertResult } from "@/services/alerts";
import { formToRules, rulesToForm } from "@/utils/rulesForm";
import ResponseRulesEditor from "@/components/ui/ResponseRulesEditor";
import TestResultPanel from "@/components/ui/TestResultPanel";

type Props = {
    api?: any | null;
    onClose: () => void;
    onSaved: () => void;
};

// The backend stores headers and query params as an object; the form edits rows.
function toPairs(data?: Record<string, string>): { key: string; value: string }[] {
    const pairs = Object.entries(data ?? {}).map(([key, value]) => ({ key, value: String(value) }));
    return pairs.length ? pairs : [{ key: "", value: "" }];
}

// Mount only while open: the form state is initialised from `api` on mount.
export default function AddEditAPIModal({ api, onClose, onSaved }: Props) {
    const isEdit = Boolean(api?._id);

    const [name, setName] = useState(api?.name || "");
    const [method, setMethod] = useState(api?.method || "GET");
    const [url, setUrl] = useState(api?.url || "");
    const [intervalMin, setIntervalMin] = useState<number>(api?.intervalMin || 5);
    const [failuresToOpen, setFailuresToOpen] = useState<number>(api?.failuresToOpen || 3);
    const [successesToClose, setSuccessesToClose] = useState<number>(api?.successesToClose || 2);
    const [headers, setHeaders] = useState<{ key: string; value: string }[]>(
        toPairs(api?.headers)
    );
    const [queryParams, setQueryParams] = useState<{ key: string; value: string }[]>(
        toPairs(api?.queryParams)
    );
    const [body, setBody] = useState(
        api?.body != null ? JSON.stringify(api.body, null, 2) : ""
    );

    // Alerts: by default every enabled channel is used; picking some narrows it.
    const [alertsEnabled, setAlertsEnabled] = useState<boolean>(api?.alertsEnabled ?? true);
    const [sslWarnings, setSslWarnings] = useState<boolean>(api?.sslWarnings ?? true);
    const [selectedChannels, setSelectedChannels] = useState<string[] | null>(
        Array.isArray(api?.alertChannelIds) ? api.alertChannelIds : null
    );
    const [channels, setChannels] = useState<AlertChannel[]>([]);
    const [alertTest, setAlertTest] = useState<TestAlertResult[] | null>(null);
    const [alertTesting, setAlertTesting] = useState(false);

    useEffect(() => {
        let cancelled = false;
        getChannels()
            .then((list) => !cancelled && setChannels(list))
            .catch(() => {
                /* the section just shows no channels; saving still works */
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const [rulesForm, setRulesForm] = useState(rulesToForm(api?.rules));
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<TestResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const addHeader = () => setHeaders([...headers, { key: "", value: "" }]);
    const removeHeader = (index: number) => setHeaders(headers.filter((_, i) => i !== index));
    const updateHeader = (index: number, field: "key" | "value", value: string) => {
        const next = [...headers];
        next[index][field] = value;
        setHeaders(next);
    };

    const addQueryParam = () => setQueryParams([...queryParams, { key: "", value: "" }]);
    const removeQueryParam = (index: number) =>
        setQueryParams(queryParams.filter((_, i) => i !== index));
    const updateQueryParam = (index: number, field: "key" | "value", value: string) => {
        const next = [...queryParams];
        next[index][field] = value;
        setQueryParams(next);
    };

    // ✅ helper: array-of-kv -> object for backend Map
    const toObject = (items: { key: string; value: string }[]) =>
        items.reduce((acc, item) => {
            const k = item.key?.trim();
            if (k) acc[k] = item.value ?? "";
            return acc;
        }, {} as Record<string, string>);

    // Reads the form into a request. Returns a message instead when something is wrong.
    function buildRequest(): { error: string } | { request: Omit<TestRequest, "configId"> } {
        if (!url.trim()) return { error: "URL is required." };

        // ✅ Parse JSON body safely
        let parsedBody: any = null; // null, unlike undefined, clears a saved body
        if (body.trim()) {
            try {
                parsedBody = JSON.parse(body);
            } catch {
                return { error: "Request Body must be valid JSON." };
            }
        }

        const rules = formToRules(rulesForm);
        if (!rules.ok) return { error: rules.error };

        return {
            request: {
                method, // GET/POST/PUT/DELETE
                url: url.trim(),
                // Saved secrets come back as ********. Sending that back keeps the saved value.
                headers: toObject(headers),
                queryParams: toObject(queryParams),
                body: parsedBody,
                rules: rules.rules, // {} clears the rules
            },
        };
    }

    async function handleTest() {
        setError(null);
        setTestResult(null);
        const built = buildRequest();
        if (!("request" in built)) return setError(built.error);

        setTesting(true);
        try {
            setTestResult(await testApi({ ...built.request, configId: isEdit ? api._id : undefined }));
        } catch (e) {
            setError(errorMessage(e, "The test request failed."));
        } finally {
            setTesting(false);
        }
    }

    function toggleChannel(id: string) {
        // Start from "all enabled channels" the first time one is unticked.
        const current = selectedChannels ?? channels.filter((c) => c.enabled).map((c) => c.id);
        setSelectedChannels(current.includes(id) ? current.filter((c) => c !== id) : [...current, id]);
    }

    async function handleTestAlert() {
        setError(null);
        setAlertTest(null);
        setAlertTesting(true);
        try {
            setAlertTest(await testMonitorAlert(api._id));
        } catch (e) {
            setError(errorMessage(e, "The test alert could not be sent."));
        } finally {
            setAlertTesting(false);
        }
    }

    async function handleSave() {
        setError(null);

        if (!name.trim()) return setError("API Name is required.");
        const built = buildRequest();
        if (!("request" in built)) return setError(built.error);

        const payload = { ...built.request, name: name.trim(), intervalMin, failuresToOpen, successesToClose, alertsEnabled, sslWarnings, alertChannelIds: selectedChannels };

        setLoading(true);
        try {
            if (isEdit) {
                await updateApiConfig(api._id, payload);
            } else {
                await createApiConfig(payload);
            }

            // ✅ success
            onSaved();
        } catch (e: any) {
            setError(e?.response?.data?.message || "Failed to save API config.");
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
                    <h2 className="text-xl font-semibold text-gray-900">
                        {isEdit ? "Edit API" : "Add New API"}
                    </h2>
                    <button
                        onClick={onClose}
                        className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
                    {error && (
                        <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-3">
                            {error}
                        </div>
                    )}

                    {/* Name */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            API Name
                        </label>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="e.g., Auth Service"
                            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
                        />
                    </div>

                    {/* Check interval */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            Check every
                        </label>
                        <select
                            value={intervalMin}
                            onChange={(e) => setIntervalMin(Number(e.target.value))}
                            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
                        >
                            {INTERVAL_OPTIONS.map((m) => (
                                <option key={m} value={m}>
                                    {m === 1 ? "1 minute" : `${m} minutes`}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Incident thresholds */}
                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                                Open an incident after
                            </label>
                            <select
                                value={failuresToOpen}
                                onChange={(e) => setFailuresToOpen(Number(e.target.value))}
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
                            >
                                {THRESHOLD_OPTIONS.map((n) => (
                                    <option key={n} value={n}>
                                        {n === 1 ? "1 failed check" : `${n} failed checks in a row`}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                                Close it after
                            </label>
                            <select
                                value={successesToClose}
                                onChange={(e) => setSuccessesToClose(Number(e.target.value))}
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
                            >
                                {THRESHOLD_OPTIONS.map((n) => (
                                    <option key={n} value={n}>
                                        {n === 1 ? "1 good check" : `${n} good checks in a row`}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Method and URL */}
                    <div className="grid grid-cols-4 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                                Method
                            </label>
                            <select
                                value={method}
                                onChange={(e) => setMethod(e.target.value)}
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors"
                            >
                                <option value="GET">GET</option>
                                <option value="POST">POST</option>
                                <option value="PUT">PUT</option>
                                <option value="DELETE">DELETE</option>
                                {/* ❌ PATCH removed because backend enum doesn’t allow it */}
                            </select>
                        </div>
                        <div className="col-span-3">
                            <label className="block text-sm font-medium text-gray-700 mb-2">
                                URL
                            </label>
                            <input
                                type="text"
                                value={url}
                                onChange={(e) => setUrl(e.target.value)}
                                placeholder="https://api.example.com/endpoint"
                                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors font-mono text-sm"
                            />
                        </div>
                    </div>

                    {/* Headers */}
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <label className="block text-sm font-medium text-gray-700">
                                Headers
                            </label>
                            <button
                                onClick={addHeader}
                                className="flex items-center gap-1 text-sm text-indigo-600 hover:text-indigo-700"
                            >
                                <Plus className="w-4 h-4" />
                                Add
                            </button>
                        </div>
                        <div className="space-y-2">
                            {headers.map((header, index) => (
                                <div key={index} className="flex gap-2">
                                    <input
                                        type="text"
                                        value={header.key}
                                        onChange={(e) => updateHeader(index, "key", e.target.value)}
                                        placeholder="Key"
                                        className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                    />
                                    <input
                                        type="text"
                                        value={header.value}
                                        onChange={(e) => updateHeader(index, "value", e.target.value)}
                                        placeholder="Value"
                                        className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                    />
                                    <button
                                        onClick={() => removeHeader(index)}
                                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Query Params */}
                    <div>
                        <div className="flex items-center justify-between mb-2">
                            <label className="block text-sm font-medium text-gray-700">
                                Query Parameters
                            </label>
                            <button
                                onClick={addQueryParam}
                                className="flex items-center gap-1 text-sm text-indigo-600 hover:text-indigo-700"
                            >
                                <Plus className="w-4 h-4" />
                                Add
                            </button>
                        </div>
                        <div className="space-y-2">
                            {queryParams.map((param, index) => (
                                <div key={index} className="flex gap-2">
                                    <input
                                        type="text"
                                        value={param.key}
                                        onChange={(e) => updateQueryParam(index, "key", e.target.value)}
                                        placeholder="Key"
                                        className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                    />
                                    <input
                                        type="text"
                                        value={param.value}
                                        onChange={(e) => updateQueryParam(index, "value", e.target.value)}
                                        placeholder="Value"
                                        className="flex-1 px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm"
                                    />
                                    <button
                                        onClick={() => removeQueryParam(index)}
                                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Certificate */}
                    {url.trim().toLowerCase().startsWith("https://") && (
                        <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
                            <input
                                type="checkbox"
                                checked={sslWarnings}
                                onChange={(e) => setSslWarnings(e.target.checked)}
                                className="rounded border-gray-300"
                            />
                            Warn me when the HTTPS certificate is about to expire (14, 7, 3 and 1 days before)
                        </label>
                    )}

                    {/* Alerts */}
                    <div>
                        <label className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-2">
                            <input
                                type="checkbox"
                                checked={alertsEnabled}
                                onChange={(e) => setAlertsEnabled(e.target.checked)}
                                className="rounded border-gray-300"
                            />
                            Send alerts when this API goes down and recovers
                        </label>
                        {alertsEnabled && (
                            <div className="ml-6 space-y-1">
                                {channels.length === 0 && <p className="text-xs text-gray-500">Loading channels…</p>}
                                {channels.map((c) => {
                                    const checked = selectedChannels ? selectedChannels.includes(c.id) : c.enabled;
                                    return (
                                        <label key={c.id} className="flex items-center gap-2 text-sm text-gray-700">
                                            <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => toggleChannel(c.id)}
                                                className="rounded border-gray-300"
                                            />
                                            {c.name}
                                            <span className="text-xs text-gray-500">
                                                {c.type}
                                                {!c.enabled ? ", turned off" : ""}
                                                {c.type === "email" && !c.verified ? ", not confirmed" : ""}
                                            </span>
                                        </label>
                                    );
                                })}
                                <p className="text-xs text-gray-500 pt-1">
                                    {selectedChannels ? "Only the ticked channels are used." : "All your enabled channels are used."}{" "}
                                    {selectedChannels && (
                                        <button type="button" onClick={() => setSelectedChannels(null)} className="underline hover:no-underline">
                                            Use all enabled channels
                                        </button>
                                    )}
                                </p>
                                {isEdit && (
                                    <div className="pt-2">
                                        <button
                                            type="button"
                                            onClick={handleTestAlert}
                                            disabled={alertTesting || loading}
                                            className="px-3 py-1.5 text-xs font-medium text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 disabled:opacity-60"
                                        >
                                            {alertTesting ? "Sending…" : "Send test alert"}
                                        </button>
                                        <p className="text-xs text-gray-500 mt-1">Uses the channels as last saved.</p>
                                        {alertTest && (
                                            <ul className="mt-2 space-y-0.5" role="status">
                                                {alertTest.map((r) => (
                                                    <li
                                                        key={r.channelId}
                                                        className={`text-xs ${r.status === "sent" ? "text-green-700" : "text-red-700"}`}
                                                    >
                                                        {r.channelName}: {r.status === "sent" ? "sent" : r.error ?? r.status}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Response checks */}
                    <ResponseRulesEditor value={rulesForm} onChange={setRulesForm} />

                    {/* Body */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                            Request Body (JSON)
                        </label>
                        <textarea
                            value={body}
                            onChange={(e) => setBody(e.target.value)}
                            placeholder='{\n  "key": "value"\n}'
                            rows={6}
                            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors font-mono text-sm"
                        />
                    </div>

                    {testResult && <TestResultPanel result={testResult} />}
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-gray-200 bg-gray-50">
                    <button
                        onClick={onClose}
                        className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                        disabled={loading}
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleTest}
                        className="mr-auto px-4 py-2 text-sm font-medium text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-colors disabled:opacity-60"
                        disabled={loading || testing}
                    >
                        {testing ? "Testing..." : "Test now"}
                    </button>
                    <button
                        onClick={handleSave}
                        className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-60"
                        disabled={loading}
                    >
                        {loading ? "Saving..." : isEdit ? "Save Changes" : "Add API"}
                    </button>
                </div>
            </div>
        </div>
    );
}
