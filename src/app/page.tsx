import Link from "next/link";
import { redirect } from "next/navigation";
import { Wordmark } from "@/components/brand/wordmark";
import { XealMark } from "@/components/brand/xeal-mark";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/app/icons";
import { getSession } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  { icon: "pen", title: "Sign anywhere", body: "Draw, type or upload a signature. Guided fields make signing on a phone effortless." },
  { icon: "shield", title: "Sealed and verifiable", body: "Every completed PDF carries a digital seal. Change one byte and the seal breaks." },
  { icon: "hash", title: "Tamper-evident audit", body: "A hash-chained trail of every view, code and signature, with IP and timestamp." },
];

export default async function Home() {
  if (await getSession()) redirect("/dashboard");
  return (
    <main className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-5">
        <Wordmark height={30} />
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup">Get started</Link>
          </Button>
        </div>
      </header>
      <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-start justify-center gap-8 px-4 py-16 md:flex-row md:items-center">
        <div className="flex-1">
          <p className="text-sm font-medium text-primary">E-signatures, sealed.</p>
          <h1 className="mt-3 text-5xl font-bold tracking-tight sm:text-6xl">Xeal the deal.</h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            Upload a PDF, drop in fields, send it in order or all at once. Recipients sign from any device. You get a
            digitally sealed PDF with a certificate of completion.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link href="/signup">
                Start signing <Icon name="arrowRight" className="size-4" />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/verify">Verify a document</Link>
            </Button>
          </div>
        </div>
        <div className="flex flex-1 justify-center">
          <XealMark className="h-auto w-64 sm:w-80" />
        </div>
      </section>
      <section className="mx-auto grid w-full max-w-6xl gap-4 px-4 pb-16 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-card border border-border bg-surface p-6">
            <Icon name={f.icon} className="size-6 text-primary" />
            <h2 className="mt-4 font-semibold">{f.title}</h2>
            <p className="mt-2 text-sm text-muted-foreground">{f.body}</p>
          </div>
        ))}
      </section>
      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        Xeal · Xeal the deal. ·{" "}
        <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
          Privacy policy
        </Link>
      </footer>
    </main>
  );
}
