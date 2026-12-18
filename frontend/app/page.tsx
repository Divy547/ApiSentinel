import Link from "next/link";
import { Globe, KeyRound, Lock, ShieldCheck, Upload, Wrench } from "lucide-react";
import { Logo } from "@/components/common/Logo";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Hero } from "@/components/landing/Hero";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

const WRAP = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const H2 = "text-3xl font-semibold tracking-tight text-balance sm:text-4xl";

const STEPS = [
  { time: "2:14", title: "First check fails", text: "One failure. Nothing is sent yet.", down: true },
  { time: "2:16", title: "Incident opens", text: "Third failure in a row, the default limit.", down: true },
  { time: "2:16", title: "Alert goes out", text: "To every channel this API uses, with the cause.", down: true },
  { time: "2:31", title: "Recovered", text: "Two good checks close it, and you get one message.", down: false },
];

const RULES = [
  { rule: "Status is 200", got: "200", ok: true },
  { rule: "Answers within 800 ms", got: "212 ms", ok: true },
  { rule: 'data.status equals "ok"', got: '"degraded"', ok: false },
];

const TOOLS = [
  { icon: Globe, title: "Public status page", text: "Share uptime for the APIs you pick. Addresses and errors stay private." },
  { icon: Wrench, title: "Maintenance windows", text: "Hold back alerts during planned work. Still down afterwards? You are told." },
  { icon: ShieldCheck, title: "Certificate warnings", text: "A reminder 14, 7, 3 and 1 days before an HTTPS certificate expires." },
  { icon: Upload, title: "Import", text: "Bring in requests from a Postman collection or an OpenAPI file." },
  { icon: Lock, title: "Encrypted headers", text: "Saved header values, such as tokens, are encrypted and never shown again." },
  { icon: KeyRound, title: "API keys", text: "Manage your APIs from your own scripts, with read-only or full access." },
];

const QUESTIONS = [
  {
    q: "What counts as down?",
    a: "No answer, a network error or a 5xx status. You can be stricter: require an exact status, a time limit, some text in the body or a value in the JSON.",
  },
  {
    q: "Will one bad check wake me up?",
    a: "No. By default an incident opens after three failures in a row. You can set that anywhere from 1 to 10 for each API.",
  },
  {
    q: "Do you keep my response bodies?",
    a: "No. They are read to run your rules and then dropped. Only the result, the time and the reason for a failure are saved.",
  },
  { q: "How many APIs can I watch?", a: "Up to 10 per account, each checked every 1, 5, 15 or 30 minutes." },
];

export default function LandingPage() {
  return (
    <>
      <main>
        <Hero />

        <section id="how" className={cn(WRAP, "scroll-mt-4 py-20 sm:py-24")}>
          <h2 className={H2}>
            One bad minute is noise.
            <br />
            Three in a row is an incident.
          </h2>
          <p className="mt-3 max-w-[38em] text-lg text-muted-foreground">You choose how many failures count. Every step is saved on the incident, so you can see later what happened and when.</p>
          <ol className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0">
            {STEPS.map((step) => (
              <li key={step.title} className={cn("relative pt-6 pr-6 lg:border-t-2", step.down ? "border-down" : "border-ok")}>
                <span aria-hidden className={cn("absolute -top-[7px] left-0 hidden size-3 rounded-full ring-4 ring-background lg:block", step.down ? "bg-down" : "bg-ok")} />
                <p className="font-display text-3xl font-semibold">{step.time}</p>
                <h3 className="mt-1 text-lg font-semibold">{step.title}</h3>
                <p className="text-muted-foreground">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="still border-y">
          <div className={cn(WRAP, "grid items-center gap-x-16 gap-y-8 py-20 sm:py-24 lg:grid-cols-[1fr_1.1fr]")}>
            <div>
              <h2 className={H2}>A 200 is not always good news</h2>
              <p className="mt-3 text-lg text-muted-foreground">
                Check what the response says as well as whether it arrives: the status, how long it took, text in the body, or a value in the JSON.
              </p>
            </div>
            <Card className="glass gap-3">
              <CardHeader>
                <CardTitle>Payments API</CardTitle>
                <CardDescription>Example: 3 rules, 1 not met</CardDescription>
              </CardHeader>
              <CardContent className="px-3">
                <Table>
                  <TableBody>
                    {RULES.map(({ rule, got, ok }) => (
                      <TableRow key={rule}>
                        <TableCell className="py-3 whitespace-normal">{rule}</TableCell>
                        <TableCell className="text-right text-muted-foreground">{got}</TableCell>
                        <TableCell className="w-28 text-right">
                          <StatusBadge status={ok ? "ok" : "down"} label={ok ? "Passed" : "Failed"} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </section>

        <section className={cn(WRAP, "py-20 sm:py-24")}>
          <h2 className={H2}>The rest of the toolbox</h2>
          <div className="mt-10 grid gap-x-12 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {TOOLS.map(({ icon: Icon, title, text }) => (
              <div key={title}>
                <h3 className="flex items-center gap-2.5 text-lg font-semibold">
                  <Icon className="size-5 text-link" aria-hidden />
                  {title}
                </h3>
                <p className="mt-1 text-muted-foreground">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={cn(WRAP, "grid gap-x-16 gap-y-6 pb-20 sm:pb-24 lg:grid-cols-[1fr_1.6fr]")}>
          <h2 className={H2}>Questions</h2>
          <Accordion type="single" collapsible defaultValue={QUESTIONS[0].q}>
            {QUESTIONS.map(({ q, a }) => (
              <AccordionItem key={q} value={q}>
                <AccordionTrigger className="text-base font-semibold">{q}</AccordionTrigger>
                <AccordionContent className="max-w-[58ch] text-base text-muted-foreground">{a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </section>

        <section className="still border-t">
          <div className={cn(WRAP, "flex flex-wrap items-center justify-between gap-6 py-16")}>
            <h2 className={H2}>Watch your first API in a minute</h2>
            <Button size="lg" className="h-12 px-6 text-base" asChild>
              <Link href="/signup">Start monitoring</Link>
            </Button>
          </div>
        </section>
      </main>
      <footer className="border-t">
        <div className={cn(WRAP, "flex flex-wrap items-center justify-between gap-4 py-8 text-sm text-muted-foreground")}>
          <Logo className="text-base text-foreground" />
          <a href="/api/docs" className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            API docs
          </a>
        </div>
      </footer>
    </>
  );
}
