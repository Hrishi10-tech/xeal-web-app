import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <Link href="/" aria-label="Xeal home" className="mb-8">
        <Wordmark height={44} />
      </Link>
      <div className="w-full max-w-sm rounded-card border border-border bg-surface p-6 sm:p-8">{children}</div>
      <p className="mt-8 text-sm text-muted-foreground">
        Xeal the deal. ·{" "}
        <Link href="/privacy" className="underline underline-offset-4 hover:text-foreground">
          Privacy policy
        </Link>
      </p>
    </main>
  );
}
