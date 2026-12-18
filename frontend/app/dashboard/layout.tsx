import AppShell from "@/components/layout/AppShell";
import RequireAuth from "@/components/layout/RequireAuth";
import { IncidentsProvider } from "@/context/IncidentsProvider";
import { LiveProvider } from "@/context/LiveProvider";
import { MonitorActionsProvider } from "@/context/MonitorActionsProvider";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <LiveProvider>
        <IncidentsProvider>
          <MonitorActionsProvider>
            <AppShell>{children}</AppShell>
          </MonitorActionsProvider>
        </IncidentsProvider>
      </LiveProvider>
    </RequireAuth>
  );
}
