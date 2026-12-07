import Link from "next/link";
import { Wordmark } from "@/components/brand/wordmark";
import { env } from "@/lib/env";

// Operator details come from the environment at request time (LEGAL_NAME, LEGAL_CONTACT_EMAIL, LEGAL_ADDRESS).
export const dynamic = "force-dynamic";
export const metadata = { title: "Privacy policy" };

const UPDATED = "7 December 2026";

function H2({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-10 text-xl font-semibold text-foreground">{children}</h2>;
}

function List({ items }: { items: React.ReactNode[] }) {
  return (
    <ul className="mt-3 list-disc space-y-2 pl-5">
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </ul>
  );
}

export default function PrivacyPage() {
  const e = env();
  const operator = e.LEGAL_NAME.trim() || "the operator of this Xeal service";
  const email = e.LEGAL_CONTACT_EMAIL.trim();
  const address = e.LEGAL_ADDRESS.trim();
  const contact = email ? (
    <a href={`mailto:${email}`} className="text-primary underline underline-offset-4">
      {email}
    </a>
  ) : (
    "the contact details at the end of this page"
  );

  return (
    <main className="min-h-dvh">
      <header className="mx-auto flex max-w-3xl items-center px-4 py-5">
        <Link href="/" aria-label="Xeal home">
          <Wordmark height={28} />
        </Link>
      </header>
      <article className="mx-auto max-w-3xl px-4 pb-20 pt-6 leading-relaxed text-muted-foreground">
        <h1 className="text-3xl font-semibold text-foreground">Privacy policy</h1>
        <p className="mt-2 text-sm">Last updated: {UPDATED}</p>

        <p className="mt-6">
          Xeal is an electronic signature service, run by {operator} (&ldquo;we&rdquo;, &ldquo;us&rdquo;). This policy explains what
          personal data Xeal collects when you use it, either as an account holder who sends documents or as someone who is sent a
          document to sign, why we collect it, who we share it with, and the choices you have.
        </p>
        <p className="mt-4">
          When an organisation sends you a document through Xeal, that organisation decides what the document contains and why it
          needs your signature. We process your data on its behalf to deliver and record the signing. Questions about the document
          itself are best sent to the organisation that sent it.
        </p>

        <H2>What we collect</H2>
        <p className="mt-3 font-medium text-foreground">If you have an account</p>
        <List
          items={[
            "Your name and email address, and your password stored only as a one-way hash.",
            "If you sign in with Google: your name, email address and profile picture from your Google account. We never see your Google password.",
            "Two-factor authentication settings, if you turn them on.",
            "Your sign-in sessions: IP address, browser type and time of last activity, so you can see and end them.",
            "The organizations you belong to and your role in each.",
          ]}
        />
        <p className="mt-5 font-medium text-foreground">Documents and signing</p>
        <List
          items={[
            "The documents uploaded for signing and the completed, sealed copies.",
            "What signers enter: signatures (typed, drawn or uploaded), names, dates, text and any files they attach.",
            "Each recipient's name, email address and, if the sender adds one, mobile number.",
            "An audit trail of every step: when a document was sent, opened, verified, consented to, signed or declined, with the IP address and browser used. This record is part of the legal evidence of the signature and appears on the certificate of completion.",
            "One-time codes and access codes, stored only as one-way hashes and only for as long as they are valid.",
          ]}
        />
        <p className="mt-5 font-medium text-foreground">Technical data</p>
        <List
          items={[
            "Delivery records for the emails and text messages we send (recipient, type, status).",
            "Short-lived security data such as request counts used to prevent abuse.",
            "Only essential cookies, which keep you signed in. Xeal uses no advertising or analytics cookies.",
          ]}
        />

        <H2>Why we use it</H2>
        <List
          items={[
            "To provide the service: let you prepare, send, sign and store documents.",
            "To confirm a signer's identity, for example with a one-time code by email or text message.",
            "To produce a tamper-evident record that proves who signed what and when.",
            "To send emails and messages you need: invitations, signing requests, reminders, codes and completed documents.",
            "To keep the service secure and prevent fraud and abuse.",
            "To meet legal obligations.",
          ]}
        />
        <p className="mt-4">We do not sell personal data, and we do not use it for advertising.</p>

        <H2>Who we share it with</H2>
        <List
          items={[
            "Other people on the same document: everyone involved can see the names, email addresses and status of the other recipients, and the completed document includes the certificate of completion.",
            "The organization your account belongs to: its Admins see every document sent from it, and its Managers see documents sent by its Members.",
            "The operators of this Xeal server (Super Admins), who can open any organization's documents to run and support the service. Every such access is recorded in a log.",,
            "Service providers that run Xeal for us, under contract and only to provide the service: Amazon Web Services (document storage and email delivery), Railway (application hosting and database), MSG91 (text messages, if used) and Google (sign-in, if you choose it).",
            "Authorities, when the law requires it.",
          ]}
        />
        <p className="mt-4">These providers may store and process data in India or in other countries where they operate.</p>

        <H2>How long we keep it</H2>
        <List
          items={[
            "Account data: for as long as your account is active, and then as required by law.",
            "Signed documents and their audit trails: for as long as the organization that sent them keeps them, because they are evidence of a legal agreement. Audit trails cannot be edited.",
            "One-time codes, expired signing links and security counters: deleted automatically once they expire, typically within a day.",
          ]}
        />

        <H2>How we protect it</H2>
        <p className="mt-3">
          All traffic is encrypted with HTTPS. Documents are kept in private storage and served only through short-lived, signed
          links. Passwords and codes are stored as one-way hashes. Completed documents carry a digital seal, so any change after
          signing is detectable, and the audit trail is protected by a hash chain.
        </p>

        <H2>Your rights</H2>
        <p className="mt-3">
          Subject to applicable law, including India&rsquo;s Digital Personal Data Protection Act, 2023, you can ask us to:
        </p>
        <List
          items={[
            "tell you what personal data we hold about you and give you a copy;",
            "correct or update it;",
            "delete it, except where we must keep it, for example a signed agreement and its audit trail;",
            "withdraw consent where we rely on it, without affecting what was done before;",
            "nominate someone to exercise these rights on your behalf.",
          ]}
        />
        <p className="mt-4">
          Write to {contact}. We will reply within 30 days. If you are not satisfied with our answer, you may complain to the Data
          Protection Board of India or the data protection authority where you live.
        </p>

        <H2>Children</H2>
        <p className="mt-3">Xeal is not intended for anyone under 18, and we do not knowingly collect their data.</p>

        <H2>Changes</H2>
        <p className="mt-3">
          We may update this policy. The date at the top shows the latest version. For significant changes we will notify account
          holders by email.
        </p>

        <H2>Contact and grievance officer</H2>
        <p className="mt-3">
          {operator}
          {address && (
            <>
              <br />
              {address}
            </>
          )}
          {email && (
            <>
              <br />
              <a href={`mailto:${email}`} className="text-primary underline underline-offset-4">
                {email}
              </a>
            </>
          )}
        </p>
      </article>
    </main>
  );
}
