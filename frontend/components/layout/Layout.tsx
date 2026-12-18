"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Bell,
  Database,
  Globe,
  FileText,
  KeyRound,
  Settings,
  Wrench,
  LogOut,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { resendVerification } from "@/services/auth";
import LiveIndicator from "@/components/ui/LiveIndicator";

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  const [verifyNote, setVerifyNote] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  async function handleResend() {
    setResending(true);
    try {
      setVerifyNote((await resendVerification()).message);
    } catch (err) {
      setVerifyNote(errorMessage(err, "Could not send the email"));
    } finally {
      setResending(false);
    }
  }

  const handleLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const navItems = [
    { name: "Dashboard", href: "/dashboard", icon: Activity },
    { name: "APIs", href: "/dashboard/api-management", icon: Database },
    { name: "Incidents", href: "/dashboard/incidents", icon: AlertTriangle },
    { name: "Alerts", href: "/dashboard/alerts", icon: Bell },
    { name: "Maintenance", href: "/dashboard/maintenance", icon: Wrench },
    { name: "Status page", href: "/dashboard/status-page", icon: Globe },
    { name: "Logs", href: "/dashboard/logs", icon: FileText },
    { name: "API keys", href: "/dashboard/api-keys", icon: KeyRound },
    { name: "Settings", href: "/dashboard/settings", icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Navbar */}
      <nav className="bg-white border-b border-gray-200 sticky top-0 z-50 glass">
        <div className="max-w-7xl mx-auto px-8">
          <div className="flex items-center justify-between h-16">
            {/* Logo */}
            <div className="flex items-center gap-2">
              <Activity className="w-6 h-6 text-indigo-600" strokeWidth={2.5} />
              <span className="text-lg font-semibold text-gray-900 whitespace-nowrap">
                API Sentinel
              </span>
            </div>

            {/* Navigation Links */}
            <div className="flex items-center gap-2">
              {navItems.map((item) => {
                // Nested pages (an incident's detail) keep their section highlighted
                const isActive =
                  item.href === "/dashboard"
                    ? pathname === item.href
                    : pathname.startsWith(item.href);
                const Icon = item.icon;

                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={`flex items-center gap-1.5 px-1.5 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? "text-indigo-600"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.name}
                  </Link>
                );
              })}
              <div className="flex items-center gap-3 pl-4 ml-2 border-l border-gray-200">
                <LiveIndicator />
                <span className="text-sm text-gray-500 max-w-[7rem] truncate" title={user?.email}>
                  {user?.email}
                </span>
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-1.5 text-sm font-medium whitespace-nowrap text-gray-600 hover:text-gray-900 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Log out
                </button>
              </div>
            </div>
          </div>
        </div>
      </nav>

      {user && !user.emailVerified && (
        <div role="status" className="bg-amber-50 border-b border-amber-200">
          <div className="max-w-7xl mx-auto px-8 py-2 flex items-center gap-3 text-sm text-amber-900">
            <span>
              {verifyNote ?? `Confirm ${user.email} to get alerts by email. We sent you a link.`}
            </span>
            <button
              onClick={handleResend}
              disabled={resending}
              className="font-medium underline hover:no-underline disabled:opacity-60"
            >
              {resending ? "Sending…" : "Resend email"}
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-8 py-8">
        {children}
      </main>
    </div>
  );
}
