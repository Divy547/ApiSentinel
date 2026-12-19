"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthProvider";

/** Ends the demo session and goes to the sign-up page. */
export function LeaveDemoButton() {
  const { logout } = useAuth();
  const router = useRouter();
  return (
    <Button
      size="sm"
      onClick={async () => {
        router.push("/signup");
        await logout().catch(() => undefined);
      }}
    >
      Create an account
    </Button>
  );
}
