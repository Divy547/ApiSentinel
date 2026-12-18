"use client";

import { createContext, useContext, useEffect, useState } from "react";

const Crumb = createContext<{ label: string | null; set: (label: string | null) => void } | null>(null);

export function CrumbProvider({ children }: { children: React.ReactNode }) {
  const [label, set] = useState<string | null>(null);
  return <Crumb.Provider value={{ label, set }}>{children}</Crumb.Provider>;
}

export const useCrumb = () => useContext(Crumb)?.label ?? null;

/** Detail pages name themselves in the header path, for example "APIs > Payments API". */
export function PageCrumb({ label }: { label: string }) {
  const set = useContext(Crumb)?.set;
  useEffect(() => {
    set?.(label);
    return () => set?.(null);
  }, [set, label]);
  return null;
}
