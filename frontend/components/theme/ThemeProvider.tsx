"use client";

import { ThemeProvider as NextThemes } from "next-themes";

/**
 * The one source of the theme. It writes `data-mode` on <html>, which the CSS tokens, the
 * `dark:` variant, the toasts and the liquid background all read, so they can never disagree.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes attribute="data-mode" storageKey="api-sentinel-theme" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}
