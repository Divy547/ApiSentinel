"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FormError } from "@/components/common/FormError";
import { PasswordInput } from "@/components/common/PasswordInput";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/services/apiClient";
import { resetPassword } from "@/services/auth";
import AuthShell, { TextLink } from "./AuthShell";

export default function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) return setError("This link is incomplete. Open the link from the email again.");
    setBusy(true);
    try {
      await resetPassword(token, password);
      router.replace("/login?reset=1");
    } catch (err) {
      setError(errorMessage(err, "Could not change the password"));
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Choose a new password"
      intro="You will be logged out everywhere."
      footer={<>Link too old? <TextLink href="/forgot-password">Send a new one</TextLink></>}
    >
      <form onSubmit={submit} className="grid gap-5">
        <PasswordInput id="password" label="New password" value={password} onChange={setPassword} isNew />
        <FormError>{error}</FormError>
        <Button type="submit" size="lg" disabled={busy}>
          {busy ? "Changing…" : "Change password"}
        </Button>
      </form>
    </AuthShell>
  );
}
