import type { DeliveryStatus } from "@/services/alerts";

const STYLE: Record<DeliveryStatus, { label: string; classes: string }> = {
  sent: { label: "Sent", classes: "bg-green-50 text-green-700 border-green-200" },
  pending: { label: "Sending", classes: "bg-amber-50 text-amber-700 border-amber-200" },
  failed: { label: "Failed", classes: "bg-red-50 text-red-700 border-red-200" },
  skipped: { label: "Not sent", classes: "bg-gray-50 text-gray-600 border-gray-200" },
};

export default function DeliveryBadge({ status, attempts }: { status: DeliveryStatus; attempts?: number }) {
  const { label, classes } = STYLE[status];
  return (
    <span
      className={`shrink-0 inline-flex items-center px-2 py-0.5 text-xs font-medium border rounded-full ${classes}`}
      title={attempts && attempts > 1 ? `${attempts} attempts` : undefined}
    >
      {label}
    </span>
  );
}
