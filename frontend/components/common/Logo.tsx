import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={cn("size-7 shrink-0", className)} aria-hidden>
      <rect width="28" height="28" rx="8" fill="#FFB285" />
      <path
        d="M5 15.5h4l2.6-7 4.6 12 2.5-5H23"
        fill="none"
        stroke="#08323A"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 font-display text-lg font-semibold", className)}>
      <LogoMark />
      API Sentinel
    </span>
  );
}
