import type { Metadata } from "next";
import VerifyEmail from "@/components/account/VerifyEmail";

export const metadata: Metadata = { title: "Confirm your email" };

export default function Page() {
  return <VerifyEmail />;
}
