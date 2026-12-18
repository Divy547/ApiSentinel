"use client";

import { useState } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { UserAvatar } from "@/components/account/UserAvatar";
import { ChoiceSelect } from "@/components/common/ChoiceSelect";
import { FormError } from "@/components/common/FormError";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/context/AuthProvider";
import { useSettings } from "@/context/SettingsProvider";
import { errorMessage } from "@/services/apiClient";
import type { AuthUser } from "@/services/auth";
import type { AppSettings } from "@/types/settings.type";
import { browserTimeZone, formatTime } from "@/utils/dates";
import { TimeZoneSelect } from "./TimeZoneSelect";

const THEMES = [
  { value: "system", label: "Same as my device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

const REFRESH = [10, 30, 60, 120, 300];
const refreshLabel = (sec: number) => (sec < 60 ? `${sec} seconds` : sec === 60 ? "1 minute" : `${sec / 60} minutes`);

function Profile({ user }: { user: AuthUser }) {
  const { updateProfile } = useAuth();
  const [name, setName] = useState(user.name ?? "");
  const [timeZone, setTimeZone] = useState(user.timeZone ?? browserTimeZone());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await updateProfile({ name: name.trim(), timeZone });
      toast.success("Profile saved");
    } catch (err) {
      setError(errorMessage(err, "Could not save your profile"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex items-center gap-4">
        <UserAvatar user={user} className="size-12 [&>span]:text-base" />
        <div className="grid min-w-0 gap-1">
          <CardTitle>Profile</CardTitle>
          <CardDescription className="break-all">{user.email}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="grid gap-5">
          <div className="grid items-start gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="profile-name">Full name</FieldLabel>
              <Input id="profile-name" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-zone">Time zone</FieldLabel>
              <TimeZoneSelect id="profile-zone" value={timeZone} onChange={setTimeZone} />
              <FieldDescription>It is {formatTime(new Date(), timeZone)} there. Used here and in your alerts.</FieldDescription>
            </Field>
          </div>
          <FormError>{error}</FormError>
          <Button type="submit" disabled={saving} className="justify-self-start">
            {saving ? "Saving…" : "Save profile"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Preferences({ settings }: { settings: AppSettings }) {
  const { update } = useSettings();
  const [refreshSec, setRefreshSec] = useState(settings.uiRefreshSec);
  const [slowMs, setSlowMs] = useState(String(settings.slowThresholdMs));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A value saved some other way is still offered
  const options = [...new Set([...REFRESH, settings.uiRefreshSec])].sort((a, b) => a - b).map((value) => ({ value, label: refreshLabel(value) }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const slowThresholdMs = Number(slowMs);
    if (!Number.isInteger(slowThresholdMs) || slowThresholdMs < 100) return setError("The slow limit must be a whole number, at least 100 ms.");
    setError(null);
    setSaving(true);
    try {
      await update({ uiRefreshSec: refreshSec, slowThresholdMs });
      toast.success("Preferences saved");
    } catch (err) {
      setError(errorMessage(err, "Could not save your preferences"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Monitoring</CardTitle>
        <CardDescription>How often an API is checked is set on the API itself.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="grid gap-5" noValidate>
          <div className="grid items-start gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="slow-limit">Slow means longer than (ms)</FieldLabel>
              <Input id="slow-limit" inputMode="numeric" value={slowMs} onChange={(e) => setSlowMs(e.target.value)} />
              <FieldDescription>Slow APIs are marked, but no alert is sent for them.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="refresh">Refresh pages every</FieldLabel>
              <ChoiceSelect id="refresh" value={refreshSec} onChange={setRefreshSec} options={options} />
              <FieldDescription>Used when live updates are not available.</FieldDescription>
            </Field>
          </div>
          <FormError>{error}</FormError>
          <Button type="submit" disabled={saving} className="justify-self-start">
            {saving ? "Saving…" : "Save preferences"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default function Settings() {
  const { user } = useAuth();
  const { settings, loading } = useSettings();
  const { theme = "system", setTheme } = useTheme();
  if (!user) return null;

  return (
    <>
      <PageHeader title="Settings" />
      <Profile key={user.id} user={user} />
      {loading ? <Skeleton className="h-64" /> : <Preferences settings={settings} />}
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>Saved in this browser.</CardDescription>
        </CardHeader>
        <CardContent>
          <Field className="sm:max-w-xs">
            <FieldLabel htmlFor="theme">Theme</FieldLabel>
            <ChoiceSelect id="theme" value={theme as (typeof THEMES)[number]["value"]} onChange={setTheme} options={THEMES} />
          </Field>
        </CardContent>
      </Card>
    </>
  );
}
