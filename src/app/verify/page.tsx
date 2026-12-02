import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { VerifyForm } from "@/components/app/verify-form";

export const metadata = { title: "Verify a document" };

export default function VerifyPage() {
  return (
    <main className="min-h-dvh">
      <header className="mx-auto flex max-w-3xl items-center px-4 py-5">
        <Link href="/" aria-label="Xeal home">
          <Wordmark height={28} />
        </Link>
      </header>
      <section className="mx-auto max-w-3xl space-y-6 px-4 pb-16 pt-6">
        <div>
          <h1 className="text-3xl font-semibold">Verify a document</h1>
          <p className="mt-2 text-muted-foreground">
            Check that a PDF completed with Xeal is genuine and has not been changed since it was sealed.
          </p>
        </div>
        <VerifyForm />
      </section>
    </main>
  );
}
