"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LogoMark } from "@/components/common/Logo";
import { useAuth } from "@/context/AuthProvider";

/** Renders its children only for a confirmed login; otherwise sends the visitor to the login page. */
export default function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [status, router, pathname]);

  if (status !== "authenticated") {
    return (
      <div className="still grid min-h-svh place-items-center" role="status">
        <span className="flex items-center gap-3 text-muted-foreground">
          <LogoMark className="animate-pulse" />
          Opening your dashboard
        </span>
      </div>
    );
  }

  return <>{children}</>;
}
