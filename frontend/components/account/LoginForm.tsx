"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CircleCheck } from "lucide-react";
import { FormError } from "@/components/common/FormError";
import { PasswordInput } from "@/components/common/PasswordInput";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { safeNextPath } from "@/utils/nextPath";
import AuthShell, { TextLink } from "./AuthShell";

export default function LoginForm() {
  const { login } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The reset page sends people here once the password is changed.
  const justReset = params.get("reset") === "1";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email, password);
      router.replace(safeNextPath(params.get("next")));
    } catch (err) {
      setError(errorMessage(err, "Could not log in"));
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Log in" footer={<>New here? <TextLink href="/signup">Create an account</TextLink></>}>
      <form onSubmit={submit} className="grid gap-5">
        {justReset && (
          <p role="status" className="flex items-start gap-2 text-sm text-ok">
            <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
            Password changed. Log in with the new one.
          </p>
        )}
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="bg-card" />
        </Field>
        <PasswordInput id="password" label="Password" value={password} onChange={setPassword} />
        <p className="-mt-2 text-sm">
          <TextLink href="/forgot-password">Forgot your password?</TextLink>
        </p>
        <FormError>{error}</FormError>
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </Button>
      </form>
    </AuthShell>
  );
}
