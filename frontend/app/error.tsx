"use client";

import { useEffect } from "react";
import { Logo } from "@/components/common/Logo";
import { Button } from "@/components/ui/button";
import { reportError } from "@/lib/errorTracking";

/** Shown instead of a page that crashed. */
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <main className="still grid min-h-svh content-center gap-6 px-6 sm:px-[12vw]">
      <Logo />
      <div>
        <h1 className="text-4xl font-semibold tracking-tight">This page stopped working</h1>
        <p className="mt-2 text-lg text-muted-foreground">Your APIs are still being checked. Open the page again, or come back in a minute.</p>
      </div>
      <Button size="lg" onClick={reset} className="justify-self-start">
        Open it again
      </Button>
    </main>
  );
}
