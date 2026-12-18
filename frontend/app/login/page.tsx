import { Suspense } from "react";
import type { Metadata } from "next";
import LoginForm from "@/components/account/LoginForm";

export const metadata: Metadata = { title: "Log in" };

// It reads the query string, which is only known in the browser
export default function Page() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
