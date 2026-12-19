"use client";

import { useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronsUpDown, Database, Globe, LogOut, Moon, Plus, Sun, TriangleAlert } from "lucide-react";
import { useTheme } from "next-themes";
import { DemoNotice } from "@/components/account/DemoNotice";
import { NameCard } from "@/components/account/NameCard";
import { UserAvatar } from "@/components/account/UserAvatar";
import { VerifyNotice } from "@/components/account/VerifyNotice";
import { LogoMark } from "@/components/common/Logo";
import { ActivityIcon } from "@/components/icons/activity";
import { BellIcon } from "@/components/icons/bell";
import { FileTextIcon } from "@/components/icons/file-text";
import { KeyIcon } from "@/components/icons/key";
import { SettingsIcon } from "@/components/icons/settings";
import { WrenchIcon } from "@/components/icons/wrench";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { useAuth } from "@/context/AuthProvider";
import { useOpenIncidents } from "@/context/IncidentsProvider";
import { useLive } from "@/context/LiveProvider";
import { useMonitorActions } from "@/context/MonitorActionsProvider";
import { cn } from "@/lib/utils";
import { displayName } from "@/utils/person";
import { CrumbProvider, useCrumb } from "./PageCrumb";

type Handle = { startAnimation: () => void; stopAnimation: () => void };
type AnimatedIcon = React.ForwardRefExoticComponent<{ size?: number; className?: string } & React.RefAttributes<Handle>>;

interface NavItem {
  label: string;
  href: string;
  icon?: React.ElementType;
  animated?: AnimatedIcon;
}

const MONITORING: NavItem[] = [
  { label: "Dashboard", href: "/dashboard", animated: ActivityIcon },
  { label: "APIs", href: "/dashboard/api-management", icon: Database },
  { label: "Incidents", href: "/dashboard/incidents", icon: TriangleAlert },
  { label: "Logs", href: "/dashboard/logs", animated: FileTextIcon },
];
const TELLING: NavItem[] = [
  { label: "Alerts", href: "/dashboard/alerts", animated: BellIcon },
  { label: "Maintenance", href: "/dashboard/maintenance", animated: WrenchIcon },
  { label: "Status page", href: "/dashboard/status-page", icon: Globe },
];
const ACCOUNT: NavItem[] = [
  { label: "API keys", href: "/dashboard/api-keys" },
  { label: "Settings", href: "/dashboard/settings" },
];

/** The section a path belongs to. A monitor's own page is part of "APIs". */
function sectionOf(pathname: string): NavItem {
  if (pathname.startsWith("/dashboard/monitors")) return MONITORING[1];
  const all = [...MONITORING.slice(1), ...TELLING, ...ACCOUNT];
  return all.find((item) => pathname.startsWith(item.href)) ?? MONITORING[0];
}

// The icon plays when the whole menu row is pointed at or focused, not only the icon itself.
function NavRow({ item, active, badge }: { item: NavItem; active: boolean; badge?: number }) {
  const ref = useRef<Handle>(null);
  const { setOpenMobile } = useSidebar();
  const play = () => ref.current?.startAnimation();
  const stop = () => ref.current?.stopAnimation();
  const { animated: Animated, icon: Icon } = item;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={item.label} className="h-9">
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          onMouseEnter={play}
          onMouseLeave={stop}
          onFocus={play}
          onBlur={stop}
          onClick={() => setOpenMobile(false)}
        >
          {Animated ? <Animated ref={ref} size={16} className="shrink-0" /> : Icon && <Icon aria-hidden />}
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
      {badge ? (
        <SidebarMenuBadge className="bg-down/15 text-down!">
          {badge}
          <span className="sr-only"> open</span>
        </SidebarMenuBadge>
      ) : null}
    </SidebarMenuItem>
  );
}

function NavGroup({ label, items, current, badges = {} }: { label: string; items: NavItem[]; current: NavItem; badges?: Record<string, number> }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="text-muted-foreground">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map((item) => (
            <NavRow key={item.href} item={item} active={item === current} badge={badges[item.href]} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function AccountMenu() {
  const { user, logout } = useAuth();
  const { resolvedTheme, setTheme } = useTheme();
  const { setOpenMobile } = useSidebar();
  const router = useRouter();
  if (!user) return null;

  const visit = (href: string) => {
    setOpenMobile(false);
    router.push(href);
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={displayName(user)}>
              <UserAvatar user={user} />
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold text-foreground">
                  <span className="sr-only">Account menu for </span>
                  {displayName(user)}
                </span>
                {user.name && <span className="truncate text-xs">{user.email}</span>}
              </span>
              <ChevronsUpDown className="ml-auto size-4" aria-hidden />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-60">
            <DropdownMenuLabel className="font-normal break-words text-muted-foreground">Signed in as {user.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => visit("/dashboard/settings")}>
              <SettingsIcon size={16} />
              Profile and settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => visit("/dashboard/api-keys")}>
              <KeyIcon size={16} />
              API keys
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
              {resolvedTheme === "dark" ? <Sun /> : <Moon />}
              {resolvedTheme === "dark" ? "Light theme" : "Dark theme"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={async () => {
                await logout().catch(() => undefined);
                router.replace("/login");
              }}
            >
              <LogOut />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function LiveState() {
  const { live } = useLive();
  return (
    <span
      className="hidden items-center gap-2 text-sm text-muted-foreground sm:flex"
      title={live ? "Updates arrive the moment a check finishes" : "The page asks for news on a timer"}
    >
      <span className={cn("size-2 rounded-full", live ? "bg-ok" : "bg-muted-foreground/60")} aria-hidden />
      {live ? "Live" : "Refreshing on a timer"}
    </span>
  );
}

function Header({ section }: { section: NavItem }) {
  const crumb = useCrumb();
  const { add } = useMonitorActions();
  const { user } = useAuth();
  return (
    <header className="sticky top-0 z-10 flex h-14 items-center gap-2 rounded-t-xl border-b bg-background/80 px-4 backdrop-blur-xl">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 h-4!" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap">
          {crumb ? (
            <>
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link href={section.href}>{section.label}</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage className="truncate font-semibold">{crumb}</BreadcrumbPage>
              </BreadcrumbItem>
            </>
          ) : (
            <BreadcrumbItem>
              <BreadcrumbPage className="font-semibold">{section.label}</BreadcrumbPage>
            </BreadcrumbItem>
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ml-auto flex shrink-0 items-center gap-4">
        <LiveState />
        {!user?.demo && (
          <Button size="sm" onClick={add}>
            <Plus />
            Add API
          </Button>
        )}
      </div>
    </header>
  );
}

/** The frame of every signed-in page: menu, header, account notices. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const section = sectionOf(usePathname());
  const open = useOpenIncidents();
  return (
    <CrumbProvider>
      <SidebarProvider className="still bg-fixed">
        <Sidebar collapsible="icon" variant="inset">
          <SidebarHeader role="banner">
            <Link href="/dashboard" className="flex h-10 items-center gap-2.5 rounded-md px-1 font-display text-lg font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <LogoMark className="size-6" />
              <span className="truncate group-data-[collapsible=icon]:hidden">API Sentinel</span>
            </Link>
          </SidebarHeader>
          <SidebarContent>
            <nav aria-label="Main">
              <NavGroup label="Monitoring" items={MONITORING} current={section} badges={{ "/dashboard/incidents": open?.length ?? 0 }} />
              <NavGroup label="Telling people" items={TELLING} current={section} />
            </nav>
          </SidebarContent>
          <SidebarFooter>
            <AccountMenu />
          </SidebarFooter>
        </Sidebar>
        <SidebarInset className="min-w-0 border bg-background/85 backdrop-blur-xl">
          <Header section={section} />
          <div className="mx-auto grid w-full max-w-6xl gap-5 p-4 sm:p-6">
            <DemoNotice />
            <VerifyNotice />
            <NameCard />
            {children}
          </div>
        </SidebarInset>
      </SidebarProvider>
    </CrumbProvider>
  );
}
