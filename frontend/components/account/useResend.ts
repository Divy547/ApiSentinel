"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/services/apiClient";
import { resendVerification } from "@/services/auth";

const WAIT_SEC = 60; // the server sends at most one such email a minute

// One countdown for the page: the notice and the Alerts page both offer the button.
let allowedAt = 0;

/** Sends the confirmation email again, then counts down until the next one is allowed. */
export function useResend() {
  const [sending, setSending] = useState(false);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((allowedAt - Date.now()) / 1000)));
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, []);

  async function resend() {
    setSending(true);
    try {
      toast.success((await resendVerification()).message);
    } catch (err) {
      toast.error(errorMessage(err, "Could not send the email"));
    } finally {
      allowedAt = Date.now() + WAIT_SEC * 1000;
      setLeft(WAIT_SEC);
      setSending(false);
    }
  }

  return {
    resend,
    disabled: sending || left > 0,
    label: sending ? "Sending…" : left > 0 ? `Resend in ${left} s` : "Resend email",
  };
}
