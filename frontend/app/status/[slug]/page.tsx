import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck, CircleDashed, CircleX, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { LocalTime } from "@/components/common/LocalTime";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { MonitorState, OverallState, PublicStatus } from "@/services/statusPage";
import type { Status } from "@/utils/status";

// Rendered on the server for visitors who are not logged in. The data comes straight from the
// backend's public endpoint (never through the browser), and Next keeps each page for 30 seconds.
const backendUrl = (process.env.BACKEND_URL || "http://localhost:3001").replace(/\/+$/, "");

type Result = { status: PublicStatus } | { missing: true } | { unavailable: true };

async function load(slug: string): Promise<Result> {
  try {
    const res = await fetch(`${backendUrl}/api/public/status/${encodeURIComponent(slug)}`, {
      next: { revalidate: 30 },
    });
    if (res.status === 404) return { missing: true };
    if (!res.ok) return { unavailable: true };
    return { status: (await res.json()) as PublicStatus };
  } catch {
    return { unavailable: true };
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const result = await load((await params).slug);
  return { title: { absolute: "status" in result ? result.status.title : "Status" } };
}

const OVERALL: Record<OverallState, { text: string; icon: LucideIcon; color: string }> = {
  operational: { text: "Everything is working", icon: CircleCheck, color: "text-ok" },
  partial_outage: { text: "Some things are down", icon: TriangleAlert, color: "text-slow" },
  outage: { text: "Everything is down", icon: CircleX, color: "text-down" },
  unknown: { text: "No recent data", icon: CircleDashed, color: "text-muted-foreground" },
};
const STATE: Record<MonitorState, { status: Status; label: string }> = {
  operational: { status: "ok", label: "Working" },
  outage: { status: "down", label: "Down" },
  unknown: { status: "unknown", label: "No recent data" },
};

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="still min-h-svh bg-fixed">
      <main className="mx-auto grid max-w-3xl gap-6 px-5 py-12 sm:py-16">{children}</main>
    </div>
  );
}

export default async function StatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const result = await load((await params).slug);
  if ("missing" in result) notFound();
  if ("unavailable" in result) {
    return (
      <Page>
        <h1 className="text-3xl font-semibold tracking-tight">The status could not be loaded</h1>
        <p>Please try again in a minute.</p>
      </Page>
    );
  }
  const { status } = result;
  const { text, icon: Icon, color } = OVERALL[status.overall];

  return (
    <Page>
      <h1 className="text-3xl font-semibold tracking-tight break-words sm:text-4xl">{status.title}</h1>

      <div className="glass flex items-center gap-4 rounded-xl p-5 sm:p-6">
        <Icon className={cn("size-9 shrink-0", color)} aria-hidden />
        <div>
          <p className="text-xl font-semibold">{text}</p>
          <p className="text-sm text-muted-foreground">
            Updated <LocalTime at={status.generatedAt} />
          </p>
        </div>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <ul className="divide-y">
          {status.monitors.map((monitor, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
              <div className="min-w-0 flex-1 basis-48">
                <h2 className="font-sans font-semibold break-words">{monitor.name}</h2>
                <p className="text-sm text-muted-foreground">
                  {monitor.uptimePct === null ? "No uptime yet" : `${monitor.uptimePct}% uptime over ${monitor.days.length} days`}
                </p>
              </div>
              <StatusBadge {...STATE[monitor.state]} />
            </li>
          ))}
        </ul>
      </Card>

      <section className="mt-4 grid gap-3">
        <h2 className="text-xl font-semibold">Recent incidents</h2>
        {status.incidents.length === 0 ? (
          <p className="text-muted-foreground">None in the last 90 days.</p>
        ) : (
          <Card className="gap-0 overflow-hidden py-0">
            <ul className="divide-y">
              {status.incidents.map((incident, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="font-semibold break-words">
                      {incident.monitor} {incident.status === "open" ? "is down" : "was down"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {incident.resolvedAt ? (
                        <>
                          <LocalTime at={incident.startedAt} /> to <LocalTime at={incident.resolvedAt} />
                        </>
                      ) : (
                        <>
                          Since <LocalTime at={incident.startedAt} />
                        </>
                      )}
                    </p>
                  </div>
                  <StatusBadge status={incident.status === "open" ? "down" : "ok"} label={incident.status === "open" ? "Open" : "Resolved"} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      <p className="text-sm text-muted-foreground">
        Watched by{" "}
        <Link href="/" className="rounded-sm text-link underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring">
          API Sentinel
        </Link>
      </p>
    </Page>
  );
}
