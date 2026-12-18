"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthShell from "@/components/ui/AuthShell";
import { errorMessage } from "@/services/apiClient";
import { resetPassword } from "@/services/auth";

export default function ResetPasswordForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) return setError("This link is incomplete. Open the link from the email again.");
    setSubmitting(true);
    try {
      await resetPassword(token, password);
      router.replace("/login?reset=1");
    } catch (err) {
      setError(errorMessage(err, "Could not change the password"));
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Choose a new password"
      footer={
        <Link href="/forgot-password" className="text-indigo-600 hover:underline">
          Send me a new link
        </Link>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-gray-700 mb-1">
            New password
          </label>
          <input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <p className="mt-1 text-xs text-gray-500">At least 10 characters. You will be signed out everywhere.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="w-full py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-60 transition-colors"
        >
          {submitting ? "Please wait…" : "Change password"}
        </button>
      </form>
    </AuthShell>
  );
}
