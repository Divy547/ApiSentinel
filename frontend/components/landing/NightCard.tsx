"use client";

import { AnimatePresence, motion } from "motion/react";
import { Check, TriangleAlert } from "lucide-react";
import { ZapIcon } from "@/components/icons/zap";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Phase } from "./useOutage";

const CLOCK: Record<Phase, string> = { 0: "2:13", 1: "2:14", 2: "2:15", 3: "2:16", 4: "2:16", 5: "2:30", 6: "2:31" };
const ON_PHONE: Record<Phase, string> = {
  0: "No messages. Sleep well.",
  1: "Checking again before waking you",
  2: "Checking again before waking you",
  3: "Checking again before waking you",
  4: "",
  5: "Answering again",
  6: "",
};
const NOTE: Record<Phase, string> = {
  0: "Example: all is well",
  1: "Example: 1 of 3 failures",
  2: "Example: 2 of 3 failures",
  3: "Example: incident open",
  4: "Example: incident open",
  5: "Example: 1 of 2 good checks",
  6: "Example: all is well",
};

function Message({ down }: { down: boolean }) {
  const Icon = down ? TriangleAlert : Check;
  return (
    <div className="flex gap-3 rounded-lg border bg-popover p-3.5 text-popover-foreground shadow-lg">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-md", down ? "bg-down/15 text-down" : "bg-ok/15 text-ok")}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex justify-between gap-2 text-sm text-muted-foreground">
          <span>Slack</span>
          <span>{down ? CLOCK[4] : CLOCK[6]}</span>
        </p>
        <p className="font-semibold">{down ? "Payments API is down" : "Payments API has recovered"}</p>
        <p className="text-sm text-muted-foreground">{down ? "No answer in 10 seconds" : "Down for 16 minutes"}</p>
      </div>
    </div>
  );
}

/** The phone beside your bed: quiet for two failures, and it wakes you on the third. */
export function NightCard({ phase, start, busy }: { phase: Phase; start: () => void; busy: boolean }) {
  const message = phase === 4 || phase === 6;
  return (
    <div className="glass flex h-[432px] w-full flex-col rounded-xl">
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {/* A phone screen looks the same in both themes, so its colours are fixed */}
        <div
          aria-hidden
          className="absolute top-6 left-1/2 h-[420px] w-[256px] -translate-x-1/2 rounded-[38px] border-[7px] border-[#031a1e] text-center text-[#EAF6F6] shadow-2xl"
          style={{
            backgroundColor: "#0A3B44",
            backgroundImage:
              "radial-gradient(80% 40% at 100% 0%, rgba(255,178,133,.5), transparent 70%), radial-gradient(100% 50% at 0% 70%, rgba(94,170,186,.45), transparent 70%)",
          }}
        >
          <span className="mx-auto mt-2.5 block h-5 w-20 rounded-full bg-[#031a1e]" />
          <p className="mt-5 text-sm">Saturday night</p>
          <p className="font-display text-[5.2rem] leading-[1.02] font-semibold tracking-[-.04em]">{CLOCK[phase]}</p>
          <p className="mt-2 text-sm text-[#D3E5E8]">{ON_PHONE[phase]}</p>
        </div>
        <AnimatePresence>
          {message && (
            <motion.div
              key={phase}
              initial={{ opacity: 0, y: 50, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -14 }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="absolute inset-x-5 bottom-6 mx-auto max-w-sm"
            >
              <Message down={phase === 4} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="flex items-center justify-between gap-3 border-t px-5 py-3.5">
        <span className="text-sm text-muted-foreground">{NOTE[phase]}</span>
        <Button size="sm" variant="secondary" onClick={start} disabled={busy}>
          <ZapIcon size={14} />
          Cause an outage
        </Button>
      </div>
    </div>
  );
}
