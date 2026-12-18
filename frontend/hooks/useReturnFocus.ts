"use client";

import { useRef } from "react";

/**
 * Gives focus back to whatever opened a dialog. Radix does this only for dialogs with their own
 * trigger button; ours are opened from code. A menu item is gone by then, so its menu button gets it.
 */
export function useReturnFocus() {
  const origin = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement as HTMLElement | null;
      const menu = active?.closest('[role="menu"]');
      origin.current = menu ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "") : active;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      origin.current?.focus();
    },
  };
}
