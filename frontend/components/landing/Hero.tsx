"use client";

import Link from "next/link";
import { MotionConfig } from "motion/react";
import { Logo } from "@/components/common/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";
import { Button } from "@/components/ui/button";
import { useDemo } from "@/components/account/useDemo";
import { useAuth } from "@/context/AuthProvider";
import { LiquidGradient } from "./LiquidGradient";
import { NightCard } from "./NightCard";
import { useOutage } from "./useOutage";

/** The first screen. The liquid is the health of the example API: an outage stirs it up. */
export function Hero() {
  const { level, ...outage } = useOutage();
  const loggedIn = useAuth().status === "authenticated";
  const demo = useDemo();
  return (
    <MotionConfig reducedMotion="user">
      <div className="still relative overflow-hidden">
        <LiquidGradient level={level} />
        <div className="relative mx-auto w-full max-w-6xl px-5 sm:px-8">
          <header className="flex items-center gap-1 py-4 sm:gap-2">
            <Logo className="mr-auto" />
            <ThemeToggle className="max-sm:hidden" />
            {loggedIn ? (
              <Button asChild>
                <Link href="/dashboard">Dashboard</Link>
              </Button>
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link href="/login">Log in</Link>
                </Button>
                <Button asChild>
                  <Link href="/signup">Sign up</Link>
                </Button>
              </>
            )}
          </header>
          <div className="grid items-center gap-x-14 gap-y-10 pt-10 pb-16 lg:min-h-[640px] lg:grid-cols-[1.08fr_1fr] lg:pt-8 lg:pb-24">
            <div>
              <h1 className="text-[clamp(2.6rem,5.6vw,4.6rem)] leading-none font-semibold tracking-[-.028em] text-balance">When an API goes quiet, you hear about it</h1>
              <p className="mt-6 max-w-[33em] text-lg leading-relaxed">
                API Sentinel calls your endpoints every 1 to 30 minutes. When one stops answering properly, it opens an incident and alerts you by email, Discord, Slack or webhook.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Button size="lg" className="h-12 px-6 text-base" asChild>
                  <Link href={loggedIn ? "/dashboard" : "/signup"}>{loggedIn ? "Open the dashboard" : "Start monitoring"}</Link>
                </Button>
                {loggedIn ? (
                  <Button size="lg" variant="secondary" className="h-12 px-6 text-base" asChild>
                    <a href="#how">See how it works</a>
                  </Button>
                ) : (
                  <Button size="lg" variant="secondary" className="h-12 px-6 text-base" onClick={demo.open} disabled={demo.opening}>
                    {demo.opening ? "Opening the demo…" : "Look around the demo"}
                  </Button>
                )}
              </div>
              {!loggedIn && <p className="mt-3 text-sm">The demo needs no account.</p>}
            </div>
            <NightCard {...outage} />
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
