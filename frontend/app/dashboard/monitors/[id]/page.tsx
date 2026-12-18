import type { Metadata } from "next";
import MonitorDetail from "@/components/monitors/MonitorDetail";

export const metadata: Metadata = { title: "API" };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MonitorDetail id={id} />;
}
