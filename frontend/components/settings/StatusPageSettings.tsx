"use client";

import { useCallback, useState } from "react";
import { ExternalLink, Globe, Plus } from "lucide-react";
import { toast } from "sonner";
import { CheckOption } from "@/components/common/CheckOption";
import { useConfirm } from "@/components/common/ConfirmProvider";
import { CopyField } from "@/components/common/CopyField";
import { EmptyState } from "@/components/common/EmptyState";
import { FormError } from "@/components/common/FormError";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { useLiveData } from "@/hooks/useLiveData";
import { errorMessage } from "@/services/apiClient";
import { getConfigsWithStatus } from "@/services/apiConfig";
import type { Monitor } from "@/services/apiConfig";
import { deleteMyStatusPage, getMyStatusPage, saveMyStatusPage } from "@/services/statusPage";

const MAX_MONITORS = 10;

export default function StatusPageSettings() {
  const confirm = useConfirm();
  const [monitors, setMonitors] = useState<Monitor[] | null>(null);
  const [failed, setFailed] = useState(false);
  // What is saved, so the links below never point at an address that is only typed
  const [saved, setSaved] = useState<{ slug: string; enabled: boolean } | null>(null);

  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [enabled, setEnabled] = useState(true);
  // API id -> name shown to visitors ("" = its own name); absent = not on the page
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, page] = await Promise.all([getConfigsWithStatus(), getMyStatusPage()]);
      setMonitors(list);
      setFailed(false);
      if (!page) return;
      setSaved({ slug: page.slug, enabled: page.enabled });
      setSlug(page.slug);
      setTitle(page.title);
      setEnabled(page.enabled);
      setChosen(Object.fromEntries(page.monitors.map((m) => [m.id, m.displayName ?? ""])));
    } catch {
      setFailed(true);
    }
  }, []);
  useLiveData(load, null);
  const { add } = useMonitorActions(load);

  const count = Object.keys(chosen).length;

  function toggle(id: string, on: boolean) {
    setChosen((prev) => {
      const next = { ...prev };
      if (on) next[id] = "";
      else delete next[id];
      return next;
    });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const page = await saveMyStatusPage({
        slug: slug.trim().toLowerCase(),
        title: title.trim(),
        enabled,
        // Keep the order in which they are shown here
        monitors: (monitors ?? []).filter((m) => m._id in chosen).map((m) => ({ id: m._id, displayName: chosen[m._id]?.trim() || undefined })),
      });
      setSlug(page.slug);
      setSaved({ slug: page.slug, enabled: page.enabled });
      toast.success(page.enabled ? "Status page saved" : "Saved. Visitors cannot open the page.");
    } catch (err) {
      setError(errorMessage(err, "Could not save the page"));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const sure = await confirm({
      title: "Remove the status page?",
      description: "Visitors can no longer open it, and its address becomes free for anyone to take. Badges stop working.",
      confirmLabel: "Remove page",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!sure) return;
    try {
      await deleteMyStatusPage();
      setSaved(null);
      setSlug("");
      setTitle("");
      setChosen({});
      toast.success("Status page removed");
    } catch (err) {
      toast.error(errorMessage(err, "Could not remove the page"));
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const address = saved ? `${origin}/status/${saved.slug}` : "";

  return (
    <>
      <PageHeader title="Status page">
        A public page for your users, without a login. It shows each chosen API&apos;s state, uptime over 90 days and recent incidents, never its address, headers or errors.
      </PageHeader>
      {failed && <LoadError what="your status page" onRetry={load} />}
      {monitors === null ? (
        !failed && <Skeleton className="h-80" />
      ) : monitors.length === 0 ? (
        <Card>
          <EmptyState icon={Globe} title="Nothing to show yet" description="Add an API first, then choose it for your page.">
            <Button onClick={add}>
              <Plus />
              Add API
            </Button>
          </EmptyState>
        </Card>
      ) : (
        <>
          {saved?.enabled && (
            <Card>
              <CardHeader>
                <CardTitle>Your page is public</CardTitle>
                <CardDescription>Share the address, or put the badge in a README.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <CopyField value={address} label="address" />
                <CopyField value={`[![status](${origin}/api/public/status/${saved.slug}/badge.svg)](${address})`} label="badge code" />
                <Button variant="outline" asChild className="justify-self-start">
                  <a href={`/status/${saved.slug}`} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    Open the page
                  </a>
                </Button>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>{saved ? "Edit the page" : "Make a page"}</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={save} className="grid gap-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="page-title">Title</FieldLabel>
                    <Input id="page-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="My App status" required maxLength={80} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="page-slug">Address</FieldLabel>
                    <InputGroup>
                      <InputGroupInput id="page-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="my-app" required minLength={3} maxLength={40} autoCapitalize="none" spellCheck={false} className="pl-0.5!" aria-describedby="page-slug-hint" />
                      <InputGroupAddon>
                        <InputGroupText>/status/</InputGroupText>
                      </InputGroupAddon>
                    </InputGroup>
                    <FieldDescription id="page-slug-hint">3 to 40 lowercase letters, digits and hyphens.</FieldDescription>
                  </Field>
                </div>
                <fieldset>
                  <legend className="mb-3 text-sm font-medium">
                    APIs to show ({count} of at most {MAX_MONITORS})
                  </legend>
                  <ul className="grid gap-3">
                    {monitors.map((m) => {
                      const on = m._id in chosen;
                      return (
                        <li key={m._id} className="grid items-center gap-x-4 gap-y-2 sm:min-h-9 sm:grid-cols-2">
                          <CheckOption checked={on} disabled={!on && count >= MAX_MONITORS} onChange={(next) => toggle(m._id, next)}>
                            {m.name}
                          </CheckOption>
                          {on && (
                            <Input value={chosen[m._id] ?? ""} onChange={(e) => setChosen((prev) => ({ ...prev, [m._id]: e.target.value }))} placeholder="Another name for visitors" maxLength={60} aria-label={`Name shown to visitors for ${m.name}`} />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
                <div className="flex items-center gap-3">
                  <Switch id="page-enabled" checked={enabled} onCheckedChange={setEnabled} />
                  <Label htmlFor="page-enabled" className="font-normal">
                    Visitors can open the page
                  </Label>
                </div>
                <FormError>{error}</FormError>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving…" : saved ? "Save changes" : "Create page"}
                  </Button>
                  {saved && (
                    <Button type="button" variant="outline" onClick={remove}>
                      Remove page
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
