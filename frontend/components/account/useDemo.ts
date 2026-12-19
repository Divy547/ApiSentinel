"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";

/** Opens the shared, read-only demo account and goes to its dashboard. */
export function useDemo() {
  const { openDemo } = useAuth();
  const router = useRouter();
  const [opening, setOpening] = useState(false);

  async function open() {
    setOpening(true);
    try {
      await openDemo();
      router.push("/dashboard");
    } catch (err) {
      toast.error(errorMessage(err, "Could not open the demo"));
      setOpening(false);
    }
  }
  return { open, opening };
}
