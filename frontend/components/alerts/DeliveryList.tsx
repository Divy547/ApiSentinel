"use client";

import { StatusBadge } from "@/components/common/StatusBadge";
import { useDates } from "@/hooks/useDates";
import type { Delivery } from "@/services/alerts";
import { DELIVERY_STATE, KIND_LABEL } from "./labels";

/** Alerts that were sent, or why they were not. */
export function DeliveryList({ deliveries }: { deliveries: Delivery[] }) {
  const dates = useDates();
  return (
    <ul className="divide-y">
      {deliveries.map((d) => (
        <li key={d.id} className="flex items-start justify-between gap-4 px-4 py-3">
          <div className="min-w-0 text-sm">
            <p className="font-medium break-words">
              {KIND_LABEL[d.kind]} to {d.channelName}
            </p>
            <p className="break-words text-muted-foreground">
              {dates.dateTime(d.sentAt ?? d.createdAt)}
              {d.attempts > 1 && `, after ${d.attempts} tries`}
              {d.error && `. ${d.error}`}
            </p>
          </div>
          <StatusBadge {...DELIVERY_STATE[d.status]} />
        </li>
      ))}
    </ul>
  );
}
