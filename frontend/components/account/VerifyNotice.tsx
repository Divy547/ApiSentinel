"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { MailCheckIcon } from "@/components/icons/mail-check";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthProvider";
import { useResend } from "./useResend";

const HIDDEN_KEY = "api-sentinel-verify-hidden";

/** On every page until the address is confirmed. Hiding it lasts until the tab is closed. */
export function VerifyNotice() {
  const { user, refresh } = useAuth();
  const { resend, disabled, label } = useResend();
  const [hidden, setHidden] = useState(() => typeof window !== "undefined" && sessionStorage.getItem(HIDDEN_KEY) === "1");
  const waiting = user !== null && !user.emailVerified;

  // The link is usually opened in another tab, so look again when this one is back in front.
  useEffect(() => {
    if (!waiting) return;
    const check = () => document.visibilityState === "visible" && void refresh();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [waiting, refresh]);

  if (!waiting || hidden) return null;
  return (
    <Alert className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-card pr-12">
      <MailCheckIcon size={20} className="text-slow" aria-hidden />
      <div className="flex-1 basis-64">
        <AlertTitle className="line-clamp-none">Confirm your email address</AlertTitle>
        <AlertDescription className="break-words">
          <p>
            We sent a link to {user.email}. Until you open it, alerts are not sent by email.
          </p>
        </AlertDescription>
      </div>
      <Button size="sm" variant="outline" onClick={resend} disabled={disabled}>
        {label}
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="absolute top-2 right-2 sm:top-1/2 sm:-translate-y-1/2"
        aria-label="Hide this notice for now"
        onClick={() => {
          sessionStorage.setItem(HIDDEN_KEY, "1");
          setHidden(true);
        }}
      >
        <X />
      </Button>
    </Alert>
  );
}
