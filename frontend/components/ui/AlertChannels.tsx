"use client";

import { useCallback, useEffect, useState } from "react";
import { Hash, Mail, MessageSquare, Webhook } from "lucide-react";
import DeliveryBadge from "@/components/ui/DeliveryBadge";
import EmptyState from "@/components/ui/EmptyState";
import Skeleton from "@/components/ui/Skeleton";
import Toast from "@/components/ui/Toast";
import { useToast } from "@/hooks/useToast";
import { errorMessage } from "@/services/apiClient";
import {
  createChannel,
  deleteChannel,
  getChannels,
  getDeliveries,
  rotateSecret,
  testChannel,
  updateChannel,
} from "@/services/alerts";
import type { AlertChannel, ChannelType, Delivery, NewChannel, TestAlertResult } from "@/services/alerts";
import { resendVerification } from "@/services/auth";

const TYPE_LABEL: Record<ChannelType, string> = { email: "Email", discord: "Discord", slack: "Slack", webhook: "Webhook" };
const TYPE_ICON: Record<ChannelType, typeof Mail> = { email: Mail, discord: MessageSquare, slack: Hash, webhook: Webhook };
const URL_HINT: Record<NewChannel["type"], string> = {
  discord: "https://discord.com/api/webhooks/…",
  slack: "https://hooks.slack.com/services/…",
  webhook: "https://example.com/hooks/sentinel",
};
const KIND_LABEL: Record<Delivery["kind"], string> = {
  incident_opened: "Down alert",
  incident_resolved: "Recovery alert",
  test_alert: "Test alert",
  ssl_expiring: "Certificate warning",
};

const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500";
const smallButton =
  "px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors disabled:opacity-60";

export default function AlertChannels() {
  const { toast, show, close } = useToast();
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestAlertResult>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // A signing secret is shown once, right after it is made.
  const [secret, setSecret] = useState<{ channel: string; value: string } | null>(null);

  const [type, setType] = useState<NewChannel["type"]>("discord");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

  useEffect(() => {
    void load();
  }, [load]);

  async function run(id: string, work: () => Promise<void>, fallback: string) {
    setBusy(id);
    try {
      await work();
    } catch (err) {
      show("error", errorMessage(err, fallback));
    } finally {
      setBusy(null);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setAdding(true);
    try {
      const created = await createChannel({ type, name: name.trim(), url: url.trim() });
      if (created.signingSecret) setSecret({ channel: created.name, value: created.signingSecret });
      setName("");
      setUrl("");
      show("success", "Channel added. Send a test to check it works.");
      await load();
    } catch (err) {
      setFormError(errorMessage(err, "Could not add the channel"));
    } finally {
      setAdding(false);
    }
  }

  const handleTest = (channel: AlertChannel) =>
    run(channel.id, async () => {
      const [result] = await testChannel(channel.id);
      if (result) setTestResults((prev) => ({ ...prev, [channel.id]: result }));
      await load();
    }, "The test could not be sent");

  const handleToggle = (channel: AlertChannel) =>
    run(channel.id, async () => {
      await updateChannel(channel.id, { enabled: !channel.enabled });
      await load();
    }, "Could not change the channel");

  const handleDelete = (channel: AlertChannel) =>
    run(channel.id, async () => {
      await deleteChannel(channel.id);
      setConfirmDelete(null);
      show("success", "Channel deleted");
      await load();
    }, "Could not delete the channel");

  const handleRotate = (channel: AlertChannel) =>
    run(channel.id, async () => {
      const { signingSecret } = await rotateSecret(channel.id);
      setSecret({ channel: channel.name, value: signingSecret });
    }, "Could not make a new secret");

  const handleResend = () =>
    run("resend", async () => {
      show("success", (await resendVerification()).message);
    }, "Could not send the email");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900 mb-2">Alerts</h1>
        <p className="text-gray-600">
          When an incident opens, and again when it recovers, one message goes to each channel. Choose which channels a
          monitor uses when you edit it.
        </p>
      </div>

      {secret && (
        <div role="status" className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900 space-y-2">
          <p className="font-medium">Signing secret for “{secret.channel}”. Copy it now: it is not shown again.</p>
          <code className="block bg-white border border-amber-200 rounded px-3 py-2 font-mono text-xs break-all select-all">
            {secret.value}
          </code>
          <p>
            Each request carries <code className="font-mono">X-Sentinel-Signature</code>: an HMAC-SHA256 of the timestamp, a dot
            and the raw body, made with this secret.
          </p>
          <button onClick={() => setSecret(null)} className="underline hover:no-underline">
            I saved it
          </button>
        </div>
      )}

      <section className="bg-white rounded-lg border border-gray-200">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Channels</h2>
        </div>
        {failed ? (
          <EmptyState title="Could not load your channels" description="Try reloading the page." />
        ) : !channels ? (
          <div className="p-6">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {channels.map((channel) => {
              const Icon = TYPE_ICON[channel.type];
              const result = testResults[channel.id];
              const isBusy = busy === channel.id;
              return (
                <li key={channel.id} className="px-6 py-4">
                  <div className="flex items-center gap-4">
                    <Icon className="w-5 h-5 text-gray-400 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-900 truncate">
                        {channel.name}{" "}
                        <span className="text-xs font-normal text-gray-500">{TYPE_LABEL[channel.type]}</span>
                      </p>
                      <p className="text-xs text-gray-500 font-mono truncate">{channel.hint}</p>
                      {channel.type === "email" && (
                        <p className={`text-xs mt-0.5 ${channel.verified ? "text-green-700" : "text-amber-700"}`}>
                          {channel.verified ? (
                            "Address confirmed"
                          ) : (
                            <>
                              Not confirmed yet, so no email alerts are sent.{" "}
                              <button onClick={handleResend} disabled={busy === "resend"} className="underline hover:no-underline">
                                Resend the confirmation email
                              </button>
                            </>
                          )}
                        </p>
                      )}
                    </div>
                    <label className="flex items-center gap-2 text-xs text-gray-600">
                      <input
                        type="checkbox"
                        checked={channel.enabled}
                        disabled={isBusy}
                        onChange={() => handleToggle(channel)}
                        className="rounded border-gray-300"
                      />
                      On
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleTest(channel)}
                        disabled={isBusy}
                        className={`${smallButton} text-indigo-700 border-indigo-200 hover:bg-indigo-50`}
                      >
                        {isBusy ? "Working…" : "Send test"}
                      </button>
                      {channel.type === "webhook" && (
                        <button
                          onClick={() => handleRotate(channel)}
                          disabled={isBusy}
                          className={`${smallButton} text-gray-700 border-gray-300 hover:bg-gray-50`}
                        >
                          New secret
                        </button>
                      )}
                      {channel.type !== "email" &&
                        (confirmDelete === channel.id ? (
                          <button
                            onClick={() => handleDelete(channel)}
                            disabled={isBusy}
                            className={`${smallButton} text-white bg-red-600 border-red-600 hover:bg-red-700`}
                          >
                            Really delete
                          </button>
                        ) : (
                          <button
                            onClick={() => setConfirmDelete(channel.id)}
                            className={`${smallButton} text-red-700 border-red-200 hover:bg-red-50`}
                          >
                            Delete
                          </button>
                        ))}
                    </div>
                  </div>
                  {result && (
                    <p
                      role="status"
                      className={`mt-2 ml-9 text-xs ${result.status === "sent" ? "text-green-700" : "text-red-700"}`}
                    >
                      {result.status === "sent"
                        ? "Test message sent."
                        : `${result.status === "skipped" ? "Not sent" : "Failed"}: ${result.error ?? "unknown reason"}`}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="bg-white rounded-lg border border-gray-200 p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Add a channel</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-1">
            <label htmlFor="channel-type" className="block text-sm font-medium text-gray-700 mb-1">
              Type
            </label>
            <select
              id="channel-type"
              value={type}
              onChange={(e) => setType(e.target.value as NewChannel["type"])}
              className={inputClass}
            >
              <option value="discord">Discord</option>
              <option value="slack">Slack</option>
              <option value="webhook">Webhook</option>
            </select>
          </div>
          <div className="md:col-span-1">
            <label htmlFor="channel-name" className="block text-sm font-medium text-gray-700 mb-1">
              Name
            </label>
            <input
              id="channel-name"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ops channel"
              className={inputClass}
            />
          </div>
          <div className="md:col-span-3">
            <label htmlFor="channel-url" className="block text-sm font-medium text-gray-700 mb-1">
              Webhook URL
            </label>
            <input
              id="channel-url"
              required
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={URL_HINT[type]}
              className={`${inputClass} font-mono`}
            />
          </div>
          <button
            type="submit"
            disabled={adding}
            className="py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors"
          >
            {adding ? "Adding…" : "Add"}
          </button>
        </form>
        {formError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            {formError}
          </p>
        )}
        <p className="mt-3 text-xs text-gray-500">
          The address is stored encrypted and never shown again. Webhooks are signed; private network addresses are refused.
        </p>
      </section>

      <section className="bg-white rounded-lg border border-gray-200">
        <div className="px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Recent alerts</h2>
        </div>
        {deliveries.length === 0 ? (
          <p className="px-6 py-4 text-sm text-gray-500">Nothing has been sent yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {deliveries.map((d) => (
              <li key={d.id} className="px-6 py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm text-gray-900">
                    {KIND_LABEL[d.kind]} to {d.channelName}
                  </p>
                  <p className="text-xs text-gray-500">
                    {new Date(d.createdAt).toLocaleString()}
                    {d.error ? ` · ${d.error}` : ""}
                  </p>
                </div>
                <DeliveryBadge status={d.status} attempts={d.attempts} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <Toast toast={toast} onClose={close} />
    </div>
  );
}
