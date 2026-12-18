import Layout from "@/components/layout/Layout";
import RequireAuth from "@/components/layout/RequireAuth";
import { LiveProvider } from "@/context/LiveProvider";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RequireAuth>
      <LiveProvider>
        <Layout>{children}</Layout>
      </LiveProvider>
    </RequireAuth>
  );
}
