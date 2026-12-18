"use client";

import { useRef } from "react";
import { useTheme } from "next-themes";
import { MoonIcon } from "@/components/icons/moon";
import { SunIcon } from "@/components/icons/sun";
import { Button } from "@/components/ui/button";

type Handle = { startAnimation: () => void; stopAnimation: () => void };

/** Switches between light and dark. Which icon shows is decided by CSS, so the server render is never wrong. */
export function ThemeToggle({ className }: { className?: string }) {
  const { resolvedTheme, setTheme } = useTheme();
  const sun = useRef<Handle>(null);
  const moon = useRef<Handle>(null);
  const play = () => {
    sun.current?.startAnimation();
    moon.current?.startAnimation();
  };
  const stop = () => {
    sun.current?.stopAnimation();
    moon.current?.stopAnimation();
  };
  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      aria-label="Switch between light and dark"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      onMouseEnter={play}
      onMouseLeave={stop}
      onFocus={play}
      onBlur={stop}
    >
      <SunIcon ref={sun} size={18} className="hidden dark:block" />
      <MoonIcon ref={moon} size={18} className="dark:hidden" />
    </Button>
  );
}
