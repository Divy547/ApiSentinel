import type { IncidentStatus } from "@/services/incidents";

export default function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const open = status === "open";
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded ${
        open ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${open ? "bg-red-500" : "bg-green-500"}`} />
      {open ? "Open" : "Resolved"}
    </span>
  );
}
