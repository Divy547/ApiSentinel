import { Suspense } from "react";
import type { Metadata } from "next";
import Logs from "@/components/monitors/Logs";

export const metadata: Metadata = { title: "Logs" };

// It reads the query string, which is only known in the browser
export default function Page() {
  return (
    <Suspense>
      <Logs />
    </Suspense>
  );
}
