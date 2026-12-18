"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The example outage on the landing page. 0 healthy, 1-2 failed checks, 3 the incident opens,
 * 4 the alert arrives, 5 the first good check, 6 recovered.
 */
export type Phase = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const SHOW_MS: Record<Phase, number> = { 0: 0, 1: 1300, 2: 1300, 3: 1000, 4: 3800, 5: 1600, 6: 4200 };
const DISTURBANCE: Record<Phase, number> = { 0: 0, 1: 0.5, 2: 0.7, 3: 1, 4: 1, 5: 0.3, 6: 0 };
const FIRST_RUN_MS = 3200;

export function useOutage() {
  const [phase, setPhase] = useState<Phase>(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const start = useCallback(() => {
    clearTimeout(timer.current);
    const step = (next: Phase) => {
      setPhase(next);
      if (next) timer.current = setTimeout(() => step(((next + 1) % 7) as Phase), SHOW_MS[next]);
    };
    step(1);
  }, []);

  // Plays once by itself, unless the visitor asks for less motion. After that, on request.
  useEffect(() => {
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) timer.current = setTimeout(start, FIRST_RUN_MS);
    return () => clearTimeout(timer.current);
  }, [start]);

  return { phase, start, busy: phase > 0 && phase < 6, level: DISTURBANCE[phase] };
}
