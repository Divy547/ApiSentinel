"use client";

import { useState } from "react";
import { FormError } from "@/components/common/FormError";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/services/apiClient";
import { forgotPassword } from "@/services/auth";
import AuthShell, { TextLink } from "./AuthShell";

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, "Could not send the email"));
    } finally {
      setBusy(false);
    }
  }

  const footer = <TextLink href="/login">Back to log in</TextLink>;
  if (sent) {
    return (
      <AuthShell title="Check your email" footer={footer}>
        <p role="status" className="break-words">
          If there is an account for {email}, a link to choose a new password is on its way. It works for one hour.
        </p>
      </AuthShell>
    );
  }
  return (
    <AuthShell title="Reset your password" intro="We send you a link to choose a new one." footer={footer}>
      <form onSubmit={submit} className="grid gap-5">
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="bg-card" />
        </Field>
        <FormError>{error}</FormError>
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "Sending…" : "Send reset link"}
        </Button>
      </form>
    </AuthShell>
  );
}
