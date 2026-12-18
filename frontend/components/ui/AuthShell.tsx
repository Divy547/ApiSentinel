import Link from "next/link";
import { Activity } from "lucide-react";

/** The centred card the account pages share: logo, a heading and a body. */
export default function AuthShell({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-sm">
        <Link href="/" className="flex items-center justify-center gap-2 mb-8">
          <Activity className="w-6 h-6 text-indigo-600" strokeWidth={2.5} />
          <span className="text-lg font-semibold text-gray-900">API Sentinel</span>
        </Link>
        <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-sm space-y-4">
          <h1 className="text-xl font-semibold text-gray-900">{title}</h1>
          {children}
        </div>
        {footer && <p className="mt-4 text-center text-sm text-gray-600">{footer}</p>}
      </div>
    </div>
  );
}
