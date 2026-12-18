import type { Metadata } from "next";
import MonitorsPage from "@/components/monitors/MonitorsPage";

export const metadata: Metadata = { title: "APIs" };

export default function Page() {
  return <MonitorsPage />;
}
