"use client";

import { useLive } from "@/context/LiveProvider";

/** Shows whether the page is getting updates the moment they happen or by polling. */
export default function LiveIndicator() {
  const { live } = useLive();
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500"
      title={live ? "Updates arrive the moment a check finishes" : "Refreshing on a timer"}
    >
      <span className={`w-2 h-2 rounded-full ${live ? "bg-green-500" : "bg-gray-300"}`} aria-hidden />
      {live ? "Live" : "Polling"}
    </span>
  );
}
