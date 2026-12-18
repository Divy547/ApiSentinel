import type { Metadata } from "next";
import StatusPageSettings from "@/components/settings/StatusPageSettings";

export const metadata: Metadata = { title: "Status page" };

export default function Page() {
  return <StatusPageSettings />;
}
