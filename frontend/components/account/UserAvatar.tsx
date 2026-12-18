import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { AuthUser } from "@/services/auth";
import { avatarColor, initials } from "@/utils/person";
import { cn } from "@/lib/utils";

export function UserAvatar({ user, className }: { user: AuthUser; className?: string }) {
  return (
    <Avatar className={cn("size-8", className)} aria-hidden>
      <AvatarFallback className="text-xs font-semibold text-[#08323A]" style={{ backgroundColor: avatarColor(user) }}>
        {initials(user)}
      </AvatarFallback>
    </Avatar>
  );
}
