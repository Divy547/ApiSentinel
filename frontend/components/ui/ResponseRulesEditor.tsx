"use client";

import { Plus, Trash2 } from "lucide-react";
import type { JsonRuleForm, RulesForm } from "@/utils/rulesForm";

const inputClass =
    "w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-colors text-sm";

export default function ResponseRulesEditor({
    value,
    onChange,
}: {
    value: RulesForm;
    onChange: (next: RulesForm) => void;
}) {
    const set = (patch: Partial<RulesForm>) => onChange({ ...value, ...patch });
    const setJson = (index: number, patch: Partial<JsonRuleForm>) =>
        set({ json: value.json.map((r, i) => (i === index ? { ...r, ...patch } : r)) });

    return (
        <div className="space-y-4">
            <div>
                <label className="block text-sm font-medium text-gray-700">Response checks</label>
                <p className="text-xs text-gray-500 mt-1">
                    Optional. Without them, any status from 200 to 499 counts as up. A check fails if any rule
                    below fails.
                </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Expected status codes</label>
                    <input
                        type="text"
                        value={value.expectedStatus}
                        onChange={(e) => set({ expectedStatus: e.target.value })}
                        placeholder="200, 201"
                        className={inputClass}
                    />
                </div>
                <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Maximum response time (ms)</label>
                    <input
                        type="text"
                        inputMode="numeric"
                        value={value.maxResponseTimeMs}
                        onChange={(e) => set({ maxResponseTimeMs: e.target.value })}
                        placeholder="1000"
                        className={inputClass}
                    />
                </div>
            </div>

            <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Body contains</label>
                <input
                    type="text"
                    value={value.bodyContains}
                    onChange={(e) => set({ bodyContains: e.target.value })}
                    placeholder='"status":"ok"'
                    maxLength={200}
                    className={`${inputClass} font-mono`}
                />
            </div>

            <div>
                <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-gray-600">JSON values</label>
                    {value.json.length < 5 && (
                        <button
                            type="button"
                            onClick={() => set({ json: [...value.json, { path: "", mode: "exists", value: "" }] })}
                            className="flex items-center gap-1 text-sm text-indigo-600 hover:text-indigo-700"
                        >
                            <Plus className="w-4 h-4" />
                            Add
                        </button>
                    )}
                </div>
                <div className="space-y-2">
                    {value.json.map((rule, index) => (
                        <div key={index} className="flex gap-2">
                            <input
                                type="text"
                                value={rule.path}
                                onChange={(e) => setJson(index, { path: e.target.value })}
                                placeholder="data.status"
                                aria-label="JSON path"
                                className={`${inputClass} flex-1 font-mono`}
                            />
                            <select
                                value={rule.mode}
                                onChange={(e) => setJson(index, { mode: e.target.value as JsonRuleForm["mode"] })}
                                aria-label="JSON rule type"
                                className={`${inputClass} w-32`}
                            >
                                <option value="exists">exists</option>
                                <option value="equals">equals</option>
                            </select>
                            {rule.mode === "equals" && (
                                <input
                                    type="text"
                                    value={rule.value}
                                    onChange={(e) => setJson(index, { value: e.target.value })}
                                    placeholder="ok"
                                    aria-label="Expected JSON value"
                                    className={`${inputClass} flex-1 font-mono`}
                                />
                            )}
                            <button
                                type="button"
                                onClick={() => set({ json: value.json.filter((_, i) => i !== index) })}
                                aria-label="Remove JSON rule"
                                className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            >
                                <Trash2 className="w-4 h-4" />
                            </button>
                        </div>
                    ))}
                </div>
                {value.json.length > 0 && (
                    <p className="text-xs text-gray-500 mt-1">
                        Paths look like data.items[0].id. For &quot;equals&quot;, write text as it is (ok) or JSON
                        (42, true, null, &quot;42&quot;).
                    </p>
                )}
            </div>
        </div>
    );
}
