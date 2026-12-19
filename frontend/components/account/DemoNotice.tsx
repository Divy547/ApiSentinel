"use client";

import { Eye } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAuth } from "@/context/AuthProvider";
import { LeaveDemoButton } from "./LeaveDemoButton";

/** On every page of the demo: what is real here, what is not, and the way to an own account. */
export function DemoNotice() {
  const { user } = useAuth();
  if (!user?.demo) return null;
  return (
    <Alert className="flex flex-wrap items-center gap-x-3 gap-y-2 bg-card [&>svg]:translate-y-0 [&>svg]:text-link">
      <Eye aria-hidden />
      <div className="flex-1 basis-64">
        <AlertTitle className="line-clamp-none">You are looking at the demo</AlertTitle>
        <AlertDescription>
          The APIs are samples, and one breaks on purpose. Their checks run live; the older history is made up. You can open everything, but not change it.
        </AlertDescription>
      </div>
      <LeaveDemoButton />
    </Alert>
  );
}
