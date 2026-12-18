import { Suspense } from "react";
import AuthForm from "@/components/ui/AuthForm";

export default function SignupPage() {
  return (
    <Suspense>
      <AuthForm mode="signup" />
    </Suspense>
  );
}
