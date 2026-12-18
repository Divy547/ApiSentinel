import { CircleCheck, CircleDashed, CircleX, Clock, Pause } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Status } from "@/utils/status";

const LOOK: Record<Status, { icon: React.ElementType; label: string; color: string }> = {
  ok: { icon: CircleCheck, label: "Healthy", color: "text-ok" },
  slow: { icon: Clock, label: "Slow", color: "text-slow" },
  down: { icon: CircleX, label: "Down", color: "text-down" },
  paused: { icon: Pause, label: "Paused", color: "text-muted-foreground" },
  unknown: { icon: CircleDashed, label: "Not checked yet", color: "text-muted-foreground" },
};

/** An icon, a word and a colour: never the colour alone. */
export function StatusBadge({ status, label, className }: { status: Status; label?: string; className?: string }) {
  const { icon: Icon, label: fallback, color } = LOOK[status];
  return (
    <Badge variant="outline" className={cn("gap-1.5", color, className)}>
      <Icon aria-hidden />
      {label ?? fallback}
    </Badge>
  );
}
