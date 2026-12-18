import Link from "next/link";
import { Logo } from "@/components/common/Logo";
import { ThemeToggle } from "@/components/theme/ThemeToggle";

interface Props {
  title: string;
  intro?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/** The glass panel all account pages share, on the still version of the landing page's background. */
export default function AuthShell({ title, intro, children, footer }: Props) {
  return (
    <main className="still grid min-h-svh lg:grid-cols-[minmax(0,31rem)_1fr]">
      <div className="glass flex flex-col gap-10 p-6 sm:m-4 sm:rounded-xl sm:p-10">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Logo />
          </Link>
          <ThemeToggle />
        </div>
        <div className="my-auto grid gap-6">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
            {intro && <p className="mt-1.5 text-muted-foreground">{intro}</p>}
          </div>
          {children}
          {footer && <p className="text-sm text-muted-foreground">{footer}</p>}
        </div>
      </div>
    </main>
  );
}

export function TextLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="rounded-sm font-medium text-link underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </Link>
  );
}
