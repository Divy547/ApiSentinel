import { Suspense } from "react";
import type { Metadata } from "next";
import SignupForm from "@/components/account/SignupForm";

export const metadata: Metadata = { title: "Create your account" };

// It reads the query string, which is only known in the browser
export default function Page() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
