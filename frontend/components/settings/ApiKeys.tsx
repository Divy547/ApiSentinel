"use client";

import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { useConfirm } from "@/components/common/ConfirmProvider";
import { CopyField } from "@/components/common/CopyField";
import { EmptyState } from "@/components/common/EmptyState";
import { FormError } from "@/components/common/FormError";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { KeyIcon } from "@/components/icons/key";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useDates } from "@/hooks/useDates";
import { useLiveData } from "@/hooks/useLiveData";
import { errorMessage } from "@/services/apiClient";
import { createApiKey, getApiKeys, revokeApiKey } from "@/services/apiKeys";
import type { ApiKey, ApiKeyScope } from "@/services/apiKeys";

const MAX_KEYS = 10;
const SCOPES = [
  { value: "read", label: "Look only" },
  { value: "write", label: "Look and change" },
] as const;
const SCOPE_TEXT: Record<ApiKeyScope, string> = { read: "Can look, cannot change anything", write: "Can look and change" };

export default function ApiKeys() {
  const confirm = useConfirm();
  const dates = useDates();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiKeyScope>("read");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The full key exists only in the answer to creating it, and goes when it is dismissed.
  const [created, setCreated] = useState<{ id: string; name: string; key: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setKeys(await getApiKeys());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useLiveData(load, null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const { key, ...listed } = await createApiKey(name.trim(), scope);
      setCreated({ id: listed.id, name: listed.name, key });
      setKeys((prev) => [listed, ...(prev ?? [])]);
      setName("");
    } catch (err) {
      setError(errorMessage(err, "Could not make the key"));
    } finally {
      setCreating(false);
    }
  }

  async function revoke(key: ApiKey) {
    const sure = await confirm({
      title: `Revoke ${key.name}?`,
      description: "Whatever uses this key stops working at once. This cannot be undone.",
      confirmLabel: "Revoke key",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!sure) return;
    try {
      await revokeApiKey(key.id);
      setKeys((prev) => (prev ?? []).filter((k) => k.id !== key.id));
      if (created?.id === key.id) setCreated(null);
      toast.success(`${key.name} revoked`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not revoke the key"));
    }
  }

  const full = (keys?.length ?? 0) >= MAX_KEYS;

  return (
    <>
      <PageHeader
        title="API keys"
        actions={
          <Button variant="outline" asChild>
            <a href="/api/docs" target="_blank" rel="noreferrer">
              Read the API docs
            </a>
          </Button>
        }
      >
        A key lets a script or deploy pipeline work with your APIs, checks, incidents, statistics and maintenance. It cannot reach your account, alerts or other keys.
      </PageHeader>

      {created && (
        <Card role="status" className="border-slow/60">
          <CardHeader>
            <CardTitle>Copy the key for {created.name}</CardTitle>
            <CardDescription>It is shown only this once.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <CopyField value={created.key} label="key" />
            <p className="text-sm text-muted-foreground">
              Send it with every request as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>.
            </p>
            <Button variant="outline" className="justify-self-start" onClick={() => setCreated(null)}>
              I saved it
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Make a key</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="key-name">What it is for</FieldLabel>
                <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="GitHub Actions deploy" required maxLength={60} />
              </Field>
              <Field>
                <FieldLabel htmlFor="key-scope">What it may do</FieldLabel>
                <ChoiceSelect id="key-scope" value={scope} onChange={setScope} options={SCOPES} />
              </Field>
            </div>
            <FormError>{error}</FormError>
            <Button type="submit" disabled={creating || full} className="justify-self-start">
              {creating ? "Making it…" : "Make key"}
            </Button>
            {full && <p className="text-sm text-muted-foreground">You have {MAX_KEYS} keys, the most allowed. Revoke one to make another.</p>}
          </form>
        </CardContent>
      </Card>

      {failed && <LoadError what="your keys" onRetry={load} />}
      {keys === null ? (
        !failed && <Skeleton className="h-40" />
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="gap-0 border-b px-4 py-4!">
            <CardTitle>Your keys</CardTitle>
          </CardHeader>
          {keys.length === 0 ? (
            <EmptyState icon={KeyIcon} title="No keys yet" description="Keys you make are listed here by their first characters." />
          ) : (
            <ul className="divide-y">
              {keys.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-sm">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="font-medium break-words">{k.name}</p>
                    <p className="text-muted-foreground">
                      <span className="font-mono">{k.prefix}…</span> {SCOPE_TEXT[k.scope]}
                    </p>
                  </div>
                  <p className="text-muted-foreground">{k.lastUsedAt ? `Last used ${dates.dateTime(k.lastUsedAt)}` : "Never used"}</p>
                  <Button variant="outline" size="sm" onClick={() => void revoke(k)} aria-label={`Revoke ${k.name}`}>
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
