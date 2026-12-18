import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { MonitorState, OverallState, PublicStatus } from "@/services/statusPage";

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
  return { title: "status" in result ? result.status.title : "Status" };
}

const OVERALL: Record<OverallState, { text: string; box: string }> = {
  operational: { text: "All systems operational", box: "bg-green-50 border-green-200 text-green-900" },
  partial_outage: { text: "Some systems are down", box: "bg-amber-50 border-amber-200 text-amber-900" },
  outage: { text: "Systems are down", box: "bg-red-50 border-red-200 text-red-900" },
  unknown: { text: "No recent data", box: "bg-gray-50 border-gray-200 text-gray-700" },
};
const STATE: Record<MonitorState, { text: string; dot: string }> = {
  operational: { text: "Operational", dot: "bg-green-500" },
  outage: { text: "Down", dot: "bg-red-500" },
  unknown: { text: "No recent data", dot: "bg-gray-400" },
};

function barColor(pct: number | null) {
  if (pct === null) return "bg-gray-200";
  if (pct >= 99.9) return "bg-green-500";
  if (pct >= 99) return "bg-green-400";
  if (pct >= 95) return "bg-amber-400";
  return "bg-red-500";
}

const when = (iso: string) => new Date(iso).toUTCString().replace(" GMT", " UTC");

export default async function StatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const result = await load((await params).slug);
  if ("missing" in result) notFound();
  if ("unavailable" in result) {
    return (
      <main className="max-w-3xl mx-auto px-6 py-16 text-center text-gray-600">
        <p>The status could not be loaded right now. Please try again in a minute.</p>
      </main>
    );
  }
  const { status } = result;
  const overall = OVERALL[status.overall];

  return (
    <main className="max-w-3xl mx-auto px-6 py-12 space-y-8">
      <h1 className="text-3xl font-semibold text-gray-900">{status.title}</h1>

      <div role="status" className={`border rounded-lg px-5 py-4 font-medium ${overall.box}`}>
        {overall.text}
      </div>

      <section className="space-y-4">
        {status.monitors.map((monitor, index) => (
          <div key={index} className="bg-white border border-gray-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-medium text-gray-900">{monitor.name}</h2>
              <span className="inline-flex items-center gap-2 text-sm text-gray-700">
                <span className={`w-2.5 h-2.5 rounded-full ${STATE[monitor.state].dot}`} aria-hidden />
                {STATE[monitor.state].text}
              </span>
            </div>
            <div
              className="flex gap-px mt-4 h-8"
              role="img"
              aria-label={`Uptime for the last ${monitor.days.length} days, one bar per day`}
            >
              {monitor.days.map((day) => (
                <div
                  key={day.date}
                  className={`flex-1 rounded-sm ${barColor(day.uptimePct)}`}
                  title={`${day.date}: ${day.uptimePct === null ? "no data" : `${day.uptimePct}% up`}`}
                />
              ))}
            </div>
            <div className="flex justify-between text-xs text-gray-500 mt-2">
              <span>{monitor.days.length} days ago</span>
              <span>{monitor.uptimePct === null ? "No data yet" : `${monitor.uptimePct}% uptime`}</span>
              <span>Today</span>
            </div>
          </div>
        ))}
      </section>

      <section>
        <h2 className="text-lg font-semibold text-gray-900 mb-3">Recent incidents</h2>
        {status.incidents.length === 0 ? (
          <p className="text-sm text-gray-600">No incidents in the last 90 days.</p>
        ) : (
          <ul className="space-y-3">
            {status.incidents.map((incident, index) => (
              <li key={index} className="bg-white border border-gray-200 rounded-lg px-5 py-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="font-medium text-gray-900">{incident.monitor}</span>
                  <span className={incident.status === "open" ? "text-red-700" : "text-green-700"}>
                    {incident.status === "open" ? "Ongoing" : "Resolved"}
                  </span>
                </div>
                <p className="text-gray-600 mt-1">
                  Started {when(incident.startedAt)}
                  {incident.resolvedAt ? `, resolved ${when(incident.resolvedAt)}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-xs text-gray-400">Updated {when(status.generatedAt)}. Powered by API Sentinel.</p>
    </main>
  );
}
