"use client";

import { useEffect, useState } from "react";
import { Copy, KeyRound } from "lucide-react";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import { errorMessage } from "@/services/apiClient";
import { createApiKey, getApiKeys, revokeApiKey } from "@/services/apiKeys";
import type { ApiKey, ApiKeyScope, CreatedApiKey } from "@/services/apiKeys";

const MAX_KEYS = 10;
const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";

const SCOPE_LABEL: Record<ApiKeyScope, string> = { read: "Read-only", write: "Read and write" };

export default function ApiKeys() {
  const { toast, show, close } = useToast();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [failed, setFailed] = useState(false);

  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKeyScope>("read");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // The full key exists only in this response; it disappears when the user dismisses it or leaves the page.
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getApiKeys()
      .then((list) => !cancelled && setKeys(list))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setCreating(true);
    try {
      const key = await createApiKey(name.trim(), scope);
      setCreated(key);
      setName("");
      // Keep the list free of the secret.
      const { key: _secret, ...listed } = key;
      void _secret;
      setKeys((prev) => [listed, ...(prev ?? [])]);
    } catch (err) {
      setFormError(errorMessage(err, "Could not create the key"));
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id: string) {
    try {
      await revokeApiKey(id);
      setKeys((prev) => (prev ?? []).filter((k) => k.id !== id));
      if (created?.id === id) setCreated(null);
      setConfirmRevoke(null);
      show("success", "Key revoked. It no longer works.");
    } catch (err) {
      show("error", errorMessage(err, "Could not revoke the key"));
    }
  }

  async function copyKey() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      show("success", "Key copied");
    } catch {
      show("error", "Could not copy. Select the key and copy it by hand.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">API keys</h1>
        <p className="text-gray-600">
          A key lets a script or a deploy pipeline use your monitors without a login. Send it as{" "}
          <code className="font-mono text-sm">Authorization: Bearer &lt;key&gt;</code>. A key can read and manage
          monitors, checks, incidents and statistics. It cannot touch your account, alerts, settings or other keys.{" "}
          <a href="/api/docs" target="_blank" rel="noreferrer" className="text-indigo-600 underline">
            Read the API docs
          </a>
          .
        </p>
      </div>

      {created && (
        <div role="status" className="bg-amber-50 border border-amber-300 rounded-lg p-5 space-y-3 text-sm">
          <p className="font-medium text-gray-900">
            Copy your new key now. It is shown only once; after this only its first characters are kept.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 bg-white border border-amber-200 rounded px-3 py-2 font-mono text-xs break-all select-all">
              {created.key}
            </code>
            <button
              type="button"
              onClick={copyKey}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50"
            >
              <Copy className="w-4 h-4" /> Copy
            </button>
          </div>
          <button type="button" onClick={() => setCreated(null)} className="text-sm underline text-gray-700">
            I have saved it
          </button>
        </div>
      )}

      <form onSubmit={handleCreate} className="bg-white border border-gray-200 rounded-lg p-6 space-y-4">
        <p className="text-sm font-medium text-gray-900">Create a key</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium text-gray-700">
            Name
            <input
              className={`${inputClass} mt-1`}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="GitHub Actions deploy"
              required
              maxLength={60}
            />
          </label>
          <label className="block text-sm font-medium text-gray-700">
            Access
            <select
              className={`${inputClass} mt-1`}
              value={scope}
              onChange={(e) => setScope(e.target.value as ApiKeyScope)}
            >
              <option value="read">Read-only: can look, cannot change anything</option>
              <option value="write">Read and write: can also create, edit, pause and delete monitors</option>
            </select>
          </label>
        </div>
        {formError && (
          <p role="alert" className="text-sm text-red-700">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={creating || (keys?.length ?? 0) >= MAX_KEYS}
          className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60"
        >
          {creating ? "Creating…" : "Create key"}
        </button>
        {(keys?.length ?? 0) >= MAX_KEYS && (
          <p className="text-sm text-gray-600">You have {MAX_KEYS} keys, the most allowed. Revoke one to add another.</p>
        )}
      </form>

      {failed && <p className="text-sm text-red-700">Could not load your keys. Reload the page to try again.</p>}
      {!failed && keys === null && <Skeleton className="h-32 w-full" />}

      {keys && keys.length === 0 && <p className="text-sm text-gray-600">You have no API keys yet.</p>}

      {keys && keys.length > 0 && (
        <ul className="bg-white border border-gray-200 rounded-lg divide-y divide-gray-200">
          {keys.map((k) => (
            <li key={k.id} className="p-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
              <KeyRound className="w-4 h-4 text-gray-400" aria-hidden />
              <div className="min-w-[10rem] flex-1">
                <p className="font-medium text-gray-900">{k.name}</p>
                <p className="font-mono text-xs text-gray-500">{k.prefix}…</p>
              </div>
              <span className="text-gray-700">{SCOPE_LABEL[k.scope]}</span>
              <span className="text-gray-500">
                {k.lastUsedAt ? `Last used ${new Date(k.lastUsedAt).toLocaleString()}` : "Never used"}
              </span>
              {confirmRevoke === k.id ? (
                <span className="text-gray-700">
                  Revoke for good?{" "}
                  <button type="button" onClick={() => handleRevoke(k.id)} className="font-medium text-red-700 underline">
                    Yes, revoke
                  </button>{" "}
                  <button type="button" onClick={() => setConfirmRevoke(null)} className="underline">
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(k.id)}
                  className="font-medium text-gray-600 hover:text-red-700"
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Toast toast={toast} onClose={close} />
    </div>
  );
}
