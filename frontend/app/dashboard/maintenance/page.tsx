import type { Metadata } from "next";
import Maintenance from "@/components/alerts/Maintenance";

export const metadata: Metadata = { title: "Maintenance" };

export default function Page() {
  return <Maintenance />;
}
