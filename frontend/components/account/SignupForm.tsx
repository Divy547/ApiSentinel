"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FormError } from "@/components/common/FormError";
import { PasswordInput } from "@/components/common/PasswordInput";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { browserTimeZone, zoneLabel } from "@/utils/dates";
import { safeNextPath } from "@/utils/nextPath";
import AuthShell, { TextLink } from "./AuthShell";

const never = () => () => {};

export default function SignupForm() {
  const { signup } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Known only in the browser, not while the server renders the page
  const timeZone = useSyncExternalStore(never, browserTimeZone, () => "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signup({ name: name.trim(), email, password, timeZone: timeZone || undefined });
      router.replace(safeNextPath(params.get("next")));
    } catch (err) {
      setError(errorMessage(err, "Could not create the account"));
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      intro="Then add the first API you want watched."
      footer={<>Already have an account? <TextLink href="/login">Log in</TextLink></>}
    >
      <form onSubmit={submit} className="grid gap-5">
        <Field>
          <FieldLabel htmlFor="name">Full name</FieldLabel>
          <Input id="name" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} className="bg-card" />
        </Field>
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="bg-card" />
        </Field>
        <PasswordInput id="password" label="Password" value={password} onChange={setPassword} isNew />
        <FormError>{error}</FormError>
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "Creating…" : "Create account"}
        </Button>
        {timeZone && <p className="text-sm text-muted-foreground">Times will show in {zoneLabel(timeZone)}. You can change this in settings.</p>}
      </form>
    </AuthShell>
  );
}
