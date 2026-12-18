"use client";

import { useCallback, useEffect, useState } from "react";
import { Ellipsis, Hash, Mail, MessageSquare, RefreshCw, Trash2, Webhook } from "lucide-react";
import { toast } from "sonner";
import { useResend } from "@/components/account/useResend";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { useConfirm } from "@/components/common/ConfirmProvider";
import { CopyField } from "@/components/common/CopyField";
import { EmptyState } from "@/components/common/EmptyState";
import { FormError } from "@/components/common/FormError";
import { LoadError } from "@/components/common/LoadError";
import { PageHeader } from "@/components/common/PageHeader";
import { BellIcon } from "@/components/icons/bell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { createChannel, deleteChannel, getChannels, getDeliveries, rotateSecret, testChannel, updateChannel } from "@/services/alerts";
import type { AlertChannel, ChannelType, Delivery, NewChannel, TestAlertResult } from "@/services/alerts";
import { cn } from "@/lib/utils";
import { DeliveryList } from "./DeliveryList";

const TYPE: Record<ChannelType, { label: string; icon: React.ElementType }> = {
  email: { label: "Email", icon: Mail },
  discord: { label: "Discord", icon: MessageSquare },
  slack: { label: "Slack", icon: Hash },
  webhook: { label: "Webhook", icon: Webhook },
};
const NEW_TYPES = (["discord", "slack", "webhook"] as const).map((value) => ({ value, label: TYPE[value].label }));
const URL_EXAMPLE: Record<NewChannel["type"], string> = {
  discord: "https://discord.com/api/webhooks/…",
  slack: "https://hooks.slack.com/services/…",
  webhook: "https://example.com/hooks/sentinel",
};

function AddChannel({ onAdded }: { onAdded: (channel: AlertChannel & { signingSecret?: string }) => void }) {
  const [type, setType] = useState<NewChannel["type"]>("discord");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const channel = await createChannel({ type, name: name.trim(), url: url.trim() });
      setName("");
      setUrl("");
      toast.success(`${channel.name} added. Send a test to see that it works.`);
      onAdded(channel);
    } catch (err) {
      setError(errorMessage(err, "Could not add the channel"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a channel</CardTitle>
        <CardDescription>Make an incoming webhook in Discord or Slack, or use an address of your own, and paste it here.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
            <Field>
              <FieldLabel htmlFor="channel-type">Type</FieldLabel>
              <ChoiceSelect id="channel-type" value={type} onChange={setType} options={NEW_TYPES} />
            </Field>
            <Field>
              <FieldLabel htmlFor="channel-name">Name</FieldLabel>
              <Input id="channel-name" required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ops channel" />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="channel-url">Webhook address</FieldLabel>
            <Input id="channel-url" required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder={URL_EXAMPLE[type]} className="font-mono" aria-describedby="channel-url-hint" />
            <FieldDescription id="channel-url-hint">Stored encrypted and never shown again. Private network addresses are refused.</FieldDescription>
          </Field>
          <FormError>{error}</FormError>
          <Button type="submit" disabled={busy} className="justify-self-start">
            {busy ? "Adding…" : "Add channel"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function testText({ status, error }: TestAlertResult): string {
  if (status === "sent") return "Test message sent.";
  return `${status === "skipped" ? "Not sent" : "Failed"}: ${error ?? "no reason was given"}`;
}

interface RowProps {
  channel: AlertChannel;
  busy: boolean;
  result?: TestAlertResult;
  onToggle: () => void;
  onTest: () => void;
  onRotate: () => void;
  onDelete: () => void;
}

function ChannelRow({ channel, busy, result, onToggle, onTest, onRotate, onDelete }: RowProps) {
  const { resend, disabled, label } = useResend();
  const { label: typeLabel, icon: Icon } = TYPE[channel.type];
  const unconfirmed = channel.type === "email" && !channel.verified;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted" aria-hidden>
        <Icon className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1 basis-40 text-sm">
        <p className="font-medium break-words">{channel.name}</p>
        <p className="break-all text-muted-foreground">
          {channel.type === "email" ? channel.hint : [typeLabel, channel.hint].filter(Boolean).join(", ")}
        </p>
        {channel.type === "email" && channel.verified && <p className="text-ok">Address confirmed</p>}
        {result && (
          <p role="status" className={cn("break-words", result.status === "sent" ? "text-ok" : "text-down")}>
            {testText(result)}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={onTest} disabled={busy}>
          <BellIcon size={14} />
          {busy ? "Working…" : "Send test"}
        </Button>
        <Switch checked={channel.enabled} disabled={busy} onCheckedChange={onToggle} aria-label={`Use ${channel.name}`} />
        {channel.type !== "email" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${channel.name}`} disabled={busy}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {channel.type === "webhook" && (
                <DropdownMenuItem onSelect={onRotate}>
                  <RefreshCw />
                  New signing secret
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {unconfirmed && (
        <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-slow/50 px-3 py-2.5 text-sm">
          <p className="flex-1 basis-60 text-slow">Not confirmed yet, so no alerts are sent by email. Open the link we sent you.</p>
          <Button size="sm" variant="outline" onClick={resend} disabled={disabled}>
            {label}
          </Button>
        </div>
      )}
    </li>
  );
}

export default function AlertsPage() {
  const confirm = useConfirm();
  const verified = useAuth().user?.emailVerified;
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, TestAlertResult>>({});
  // A signing secret is shown once, right after it is made.
  const [secret, setSecret] = useState<{ channel: string; value: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, d] = await Promise.all([getChannels(), getDeliveries({ limit: 20 })]);
      setChannels(c);
      setDeliveries(d);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  // Also again once the address is confirmed in another tab
  useEffect(() => void load(), [load, verified]);

  async function run(id: string, work: () => Promise<void>, fallback: string) {
    setBusy(id);
    try {
      await work();
      await load();
    } catch (err) {
      toast.error(errorMessage(err, fallback));
    } finally {
      setBusy(null);
    }
  }

  const test = (c: AlertChannel) =>
    run(
      c.id,
      async () => {
        const [result] = await testChannel(c.id);
        if (result) setResults((prev) => ({ ...prev, [c.id]: result }));
      },
      "The test could not be sent"
    );

  const toggle = (c: AlertChannel) =>
    run(
      c.id,
      async () => {
        await updateChannel(c.id, { enabled: !c.enabled });
        toast.success(`${c.name} turned ${c.enabled ? "off" : "on"}`);
      },
      "Could not change the channel"
    );

  async function remove(c: AlertChannel) {
    const sure = await confirm({
      title: `Delete ${c.name}?`,
      description: "No more alerts go there. To use it again you need its webhook address.",
      confirmLabel: "Delete channel",
      cancelLabel: "Keep it",
      destructive: true,
    });
    if (!sure) return;
    await run(
      c.id,
      async () => {
        await deleteChannel(c.id);
        toast.success(`${c.name} deleted`);
      },
      "Could not delete the channel"
    );
  }

  async function rotate(c: AlertChannel) {
    const sure = await confirm({
      title: `Make a new signing secret for ${c.name}?`,
      description: "The old secret stops working at once. Until the receiver has the new one, it cannot check that messages come from here.",
      confirmLabel: "Make new secret",
    });
    if (!sure) return;
    await run(
      c.id,
      async () => {
        const { signingSecret } = await rotateSecret(c.id);
        setSecret({ channel: c.name, value: signingSecret });
        window.scrollTo({ top: 0, behavior: "smooth" });
      },
      "Could not make a new secret"
    );
  }

  return (
    <>
      <PageHeader title="Alerts">
        When an API goes down, and again when it recovers, one message goes to each channel. You can pick channels per API when you edit it.
      </PageHeader>

      {secret && (
        <Card role="status" className="border-slow/60">
          <CardHeader>
            <CardTitle>Signing secret for {secret.channel}</CardTitle>
            <CardDescription>Copy it now. It is not shown again.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <CopyField value={secret.value} label="signing secret" />
            <p className="text-sm text-muted-foreground">
              Every request carries <code className="font-mono">X-Sentinel-Signature</code>: an HMAC-SHA256 of the timestamp, a dot and the raw body, made with this secret.
            </p>
            <Button variant="outline" className="justify-self-start" onClick={() => setSecret(null)}>
              I saved it
            </Button>
          </CardContent>
        </Card>
      )}

      {failed && <LoadError what="your channels" onRetry={load} />}
      {channels === null ? (
        !failed && <Skeleton className="h-64" />
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="gap-0 border-b px-4 py-4!">
            <CardTitle>Channels</CardTitle>
          </CardHeader>
          <ul className="divide-y">
            {channels.map((c) => (
              <ChannelRow
                key={c.id}
                channel={c}
                busy={busy === c.id}
                result={results[c.id]}
                onTest={() => void test(c)}
                onToggle={() => void toggle(c)}
                onRotate={() => void rotate(c)}
                onDelete={() => void remove(c)}
              />
            ))}
          </ul>
        </Card>
      )}

      <AddChannel
        onAdded={(channel) => {
          if (channel.signingSecret) setSecret({ channel: channel.name, value: channel.signingSecret });
          void load();
        }}
      />

      {channels && (
        <Card className="gap-0 overflow-hidden py-0">
          <CardHeader className="gap-0 border-b px-4 py-4!">
            <CardTitle>Latest alerts</CardTitle>
          </CardHeader>
          {deliveries.length ? <DeliveryList deliveries={deliveries} /> : <EmptyState title="Nothing sent yet" description="Alerts and tests are listed here, with the reason when one could not be delivered." />}
        </Card>
      )}
    </>
  );
}
