"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  Database,
  FileText,
  Settings,
  LogOut,
} from "lucide-react";
import { useAuth } from "@/context/AuthProvider";

export default function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
    router.replace("/login");
  };

  const navItems = [
    { name: "Dashboard", href: "/dashboard", icon: Activity },
    { name: "APIs", href: "/dashboard/api-management", icon: Database },
    { name: "Incidents", href: "/dashboard/incidents", icon: AlertTriangle },
    { name: "Logs", href: "/dashboard/logs", icon: FileText },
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
              <span className="text-lg font-semibold text-gray-900">
                API Sentinel
              </span>
            </div>

            {/* Navigation Links */}
            <div className="flex items-center gap-8">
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
                    className={`flex items-center gap-2 px-3 py-2 text-sm font-medium transition-colors ${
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
              <div className="flex items-center gap-3 pl-6 border-l border-gray-200">
                <span className="text-sm text-gray-500 max-w-[12rem] truncate" title={user?.email}>
                  {user?.email}
                </span>
                <button
                  onClick={handleLogout}
                  className="flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Log out
                </button>
              </div>
            </div>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-8 py-8">
        {children}
      </main>
    </div>
  );
}
