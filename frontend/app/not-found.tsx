import Link from "next/link";
import { Logo } from "@/components/common/Logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="still grid min-h-svh content-center gap-6 px-6 sm:px-[12vw]">
      <Logo />
      <div>
        <h1 className="text-4xl font-semibold tracking-tight">There is no page here</h1>
        <p className="mt-2 text-lg text-muted-foreground">The address may be mistyped, or the page was removed.</p>
      </div>
      <Button size="lg" asChild className="justify-self-start">
        <Link href="/">Go to the start page</Link>
      </Button>
    </main>
  );
}
