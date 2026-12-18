"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import AuthShell from "@/components/ui/AuthShell";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { verifyEmail } from "@/services/auth";

type State = { kind: "working" } | { kind: "done" } | { kind: "failed"; message: string };

export default function VerifyEmail() {
  const { status, refresh } = useAuth();
  const [state, setState] = useState<State>({ kind: "working" });
  // The link works once, so a development double-render must not use it twice.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState({ kind: "failed", message: "This link is incomplete. Open the link from the email again." });
      return;
    }
    verifyEmail(token)
      .then(() => setState({ kind: "done" }))
      .catch((err) => setState({ kind: "failed", message: errorMessage(err, "Could not verify the email") }));
  }, []);

  // If this browser is signed in, show the verified state straight away.
  useEffect(() => {
    if (state.kind === "done" && status === "authenticated") void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.kind, status]);

  return (
    <AuthShell title="Email confirmation">
      {state.kind === "working" && <p className="text-sm text-gray-600">Confirming your email…</p>}
      {state.kind === "done" && (
        <>
          <p role="status" className="text-sm text-green-700">
            Your email is confirmed. Alerts can now be sent to it.
          </p>
          <Link href="/dashboard" className="inline-block text-sm font-medium text-indigo-600 hover:underline">
            Go to the dashboard
          </Link>
        </>
      )}
      {state.kind === "failed" && (
        <>
          <p role="alert" className="text-sm text-red-600">
            {state.message}
          </p>
          <p className="text-sm text-gray-600">
            Log in and use “Resend email” in the yellow bar to get a new link.
          </p>
          <Link href="/login" className="inline-block text-sm font-medium text-indigo-600 hover:underline">
            Log in
          </Link>
        </>
      )}
    </AuthShell>
  );
}
