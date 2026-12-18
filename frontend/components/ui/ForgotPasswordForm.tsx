"use client";

import { useState } from "react";
import Link from "next/link";
import AuthShell from "@/components/ui/AuthShell";
import { errorMessage } from "@/services/apiClient";
import { forgotPassword } from "@/services/auth";

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, "Could not send the email"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Reset your password"
      footer={
        <Link href="/login" className="text-indigo-600 hover:underline">
          Back to log in
        </Link>
      }
    >
      {sent ? (
        <p role="status" className="text-sm text-gray-700">
          If an account exists for <strong>{email}</strong>, an email with a reset link is on its way. The link works for one
          hour.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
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
            {submitting ? "Please wait…" : "Send reset link"}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
