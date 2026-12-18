import type { Delivery, DeliveryStatus } from "@/services/alerts";
import type { Status } from "@/utils/status";

export const KIND_LABEL: Record<Delivery["kind"], string> = {
  incident_opened: "Down alert",
  incident_resolved: "Recovery alert",
  test_alert: "Test alert",
  ssl_expiring: "Certificate warning",
};

export const DELIVERY_STATE: Record<DeliveryStatus, { status: Status; label: string }> = {
  sent: { status: "ok", label: "Sent" },
  pending: { status: "slow", label: "Sending" },
  failed: { status: "down", label: "Failed" },
  skipped: { status: "paused", label: "Not sent" },
};
