"use client";

import { useSyncExternalStore } from "react";
import { formatDateTime } from "@/utils/dates";

const never = () => () => {};

/** For use inside a sentence: a time on the visitor's own clock. The server does not know their zone, so it writes UTC and the browser replaces it. */
export function LocalTime({ at }: { at: string }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return <time dateTime={at}>{(inBrowser ? formatDateTime(at) : `${formatDateTime(at, "UTC")} UTC`).replace(/^(Today|Yesterday)/, (day) => day.toLowerCase())}</time>;
}
