"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FormError } from "@/components/common/FormError";
import { CircleCheckIcon } from "@/components/icons/circle-check";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { verifyEmail } from "@/services/auth";
import AuthShell from "./AuthShell";

type State = { kind: "working" } | { kind: "done" } | { kind: "failed"; message: string };

export default function VerifyEmail() {
  const { status, refresh } = useAuth();
  const [state, setState] = useState<State>({ kind: "working" });
  // The link works once, so a development double render must not use it twice.
  const started = useRef(false);
  const loggedIn = status === "authenticated";

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = new URLSearchParams(window.location.search).get("token");
    const confirm = async () => {
      if (!token) return setState({ kind: "failed", message: "This link is incomplete. Open the link from the email again." });
      try {
        await verifyEmail(token);
        setState({ kind: "done" });
      } catch (err) {
        setState({ kind: "failed", message: errorMessage(err, "Could not confirm the address") });
      }
    };
    void confirm();
  }, []);

  // If this browser is logged in, show the confirmed state there straight away.
  useEffect(() => {
    if (state.kind === "done" && loggedIn) void refresh();
  }, [state.kind, loggedIn, refresh]);

  const next = (
    <Button size="lg" asChild className="justify-self-start">
      <Link href={loggedIn ? "/dashboard" : "/login"}>{loggedIn ? "Go to the dashboard" : "Log in"}</Link>
    </Button>
  );

  if (state.kind === "working") {
    return (
      <AuthShell title="Confirming your email">
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner /> One moment
        </p>
      </AuthShell>
    );
  }
  if (state.kind === "done") {
    return (
      <AuthShell title="Your email is confirmed">
        <p role="status" className="flex items-center gap-2">
          <CircleCheckIcon size={20} className="text-ok" />
          Alerts can now be sent to it.
        </p>
        {next}
      </AuthShell>
    );
  }
  return (
    <AuthShell title="That link did not work">
      <FormError>{state.message}</FormError>
      <p className="text-muted-foreground">
        {loggedIn ? "Press Resend email in the notice on your dashboard" : "Log in and press Resend email in the notice at the top"} to get a new link.
      </p>
      {next}
    </AuthShell>
  );
}
