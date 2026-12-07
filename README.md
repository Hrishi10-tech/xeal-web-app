# Xeal

**Xeal the deal.** A production-grade e-signature app: upload a PDF, place fields, route it to signers in order or in
parallel, and get back a digitally sealed PDF with a Certificate of Completion and a hash-chained audit trail.

- Next.js 16 (App Router) · TypeScript strict · Tailwind 4 · shadcn/ui · mobile-first dark UI
- Postgres + Prisma 7 · pg-boss for background jobs (no Redis)
- Better Auth: email + password, Google, TOTP two-factor
- S3-compatible storage (MinIO in compose) with a local-disk fallback
- Nodemailer over SMTP (Mailpit in dev)
- pdf.js to render · pdf-lib to stamp · @signpdf PKCS#7 seal from a P12 · optional RFC 3161 timestamps

See [STATUS.md](STATUS.md) for what is done, partial and stubbed, and [DECISIONS.md](DECISIONS.md) for why things
are the way they are.

---

## Run it with Docker (development, one command)

```bash
docker compose -f docker-compose.dev.yml up --build
```

| Service | URL | Notes |
| --- | --- | --- |
| Xeal | http://localhost:3000 | demo login `demo@xeal.local` / `xeal-demo-password` |
| Mailpit | http://localhost:8025 | every email Xeal sends (signing links, codes, final PDFs) |
| MinIO console | http://localhost:9001 | `xeal` / `xeal-secret-key` |

On first start, the app container runs migrations, generates a self-signed **development** seal certificate into the
`certs` volume (`ALLOW_DEV_CERT=1`), and seeds a demo workspace (`SEED_DEMO=1`). This stack is for development
only: it runs with `NODE_ENV=development` because the production boot guard refuses Mailpit, the dev certificate
and the seed. For production use `docker-compose.prod.yml` (below).

## Run it locally (without Docker for the app)

Prerequisites: Node 22+, Postgres 16, an SMTP sink (Mailpit). If you have Docker, the quickest way to get the
dependencies is `docker compose up postgres mailpit minio`.

```bash
cp .env.example .env            # then set BETTER_AUTH_SECRET: openssl rand -base64 32
npm install                     # also generates the Prisma client and copies the pdf.js worker
npm run cert:dev                # self-signed seal certificate → .certs/dev-signing.p12
npx prisma migrate deploy       # or: npm run db:migrate:dev
npm run db:seed                 # optional demo workspace
npm run dev                     # http://localhost:3000 (background worker runs in-process)
```

`.env.example` defaults to `STORAGE_DRIVER=local` (files under `./.data/storage`). Set `STORAGE_DRIVER=s3` and the
`S3_*` variables to use MinIO or S3.

### Tests and quality gates

```bash
npm run typecheck   # tsc --noEmit (strict)
npm run lint        # eslint
npm test            # vitest: routing, hash chain, PDF sealing, geometry, upload validation, API keys, webhooks
npm run test:e2e    # Playwright (needs Postgres + Mailpit running; starts the dev server)
```

The golden-path E2E signs up, uploads a PDF, places fields by tap and by drag, and sends to two signers in
sequence. Both sign on a Pixel 7 viewport. The test then waits for the sealed PDF, checks the audit trail and the
Mailpit emails, and confirms on `/verify` that the seal is authentic and that a tampered copy fails. To point it at
a running server, set `E2E_BASE_URL`. To save design-review screenshots, set `E2E_SHOTS=/some/dir`.

The development run uses `SIGNUP_MODE=domains` with `SIGNUP_ALLOWED_DOMAINS=e2e.xeal.test`, Mailpit started with
`--enable-chaos`, and direct database access for states the API cannot create (expired invitations, live leases).

**Production-like run.** `scripts/e2e/prod-run.sh` (run as root) runs the same suite against `next build` +
`next start` with `NODE_ENV=production` and the boot guard untouched. It uses the S3 driver against a local
S3-compatible server, a separate worker process, SMTP on a non-loopback hostname, and a TLS front standing in for
Caddy. It also starts invite-mode and bootstrap servers for the sign-up checks. Prerequisites and details are at
the top of the script. `SKIP_BUILD=1` reuses an existing build.

---

## How it works

1. **Upload.** The file is checked by magic bytes, size and parseability (encrypted PDFs are rejected). It is stored
   immutably and content-addressed by SHA-256. DOCX files are converted with LibreOffice when it is available.
2. **Prepare.** Add signers, approvers and CCs, choose sequential or parallel routing, and place signature,
   initials, date signed, name, email, company, text, checkbox and dropdown fields. Each field belongs to one
   recipient and is required or optional. "Sign it myself" skips the recipients step.
3. **Send.** Each recipient whose turn it is gets an email with a single-purpose, expiring link. The token is 32
   random bytes and only its SHA-256 is stored. CCs are notified.
4. **Sign** (no account needed). The steps are: optional access code, a 6-digit email code, the e-sign disclosure,
   then a guided walk through every field. Signatures can be drawn, typed (Caveat) or uploaded. Signers can decline
   with a reason or hand the document to someone else.
5. **Complete.** A background job flattens every field into the PDF and appends the Certificate of Completion
   (signers, emails, IPs, user agents, timestamps, the original hash and the audit trail). It then seals the file
   with a detached PKCS#7 signature and emails it to everyone.
6. **Verify.** Anyone can upload a PDF at `/verify`. Xeal checks the file hash against its records, validates the
   seal cryptographically, confirms that no bytes were added after sealing, and reports which certificate signed it.

Senders can void, resend, reassign, set an expiry date and turn on automatic reminders. pg-boss cron jobs process
expiry (every 5 minutes) and reminders (every 15 minutes).

The audit trail is append-only and hash-chained. A Postgres trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` on
`AuditEvent`. Each event hashes the previous event's hash plus its own canonical JSON. The envelope page shows
whether the chain is intact.

### REST API (v1)

Create a key in **Settings → Developers** and send it as `Authorization: Bearer xeal_…`. A key acts with its
creator's role: a Member's key that sends a document submits it for approval when the organization requires it
(`status: "AWAITING_APPROVAL"`).

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/envelopes?status=&q=&page=` | List envelopes |
| POST | `/api/v1/envelopes` | Create one. Multipart: `file` (PDF) and `data` (JSON with title, routing, recipients, fields; `send: true` to send) |
| GET | `/api/v1/envelopes/:id` | Status and recipients |
| POST | `/api/v1/envelopes/:id` | `{"action":"send"}` sends a draft |
| POST | `/api/v1/envelopes/:id/void` | `{"reason": "…"}` |
| GET | `/api/v1/envelopes/:id/document?kind=sealed\|original` | Short-lived download URL plus SHA-256 |
| POST | `/api/v1/envelopes/:id/recipients/:rid/embedded-url` | 15-minute iframe URL for embedded signing |
| POST | `/api/v1/templates/:id/envelopes` | `{ recipients: [{ roleName, name, email }], send }` |

Field geometry is given as fractions (0 to 1) of the page, with origin top left; `page` is 0-based. The embedded
signing page posts `{ type: "xeal:signing", event: "completed" | "declined" | "reassigned", envelopeId }` to
`window.parent`.

**Webhooks** (Settings → Developers) receive `envelope.sent | viewed | signed | completed | declined | voided |
expired`, each with the header `Xeal-Signature: t=<unix>,v1=<hex>`. To verify a delivery, compute
`HMAC_SHA256(secret, t + "." + rawBody)` and compare it with `v1`. Reject timestamps older than a few minutes.

---

## Production deploy

**Step-by-step runbook for a fresh Ubuntu server: [DEPLOY.md](DEPLOY.md)**, covering DNS, `prod.env`, the
certificate, email authentication, first admin, health, backups, restore and rollback.

### With docker-compose.prod.yml (single host)

```bash
cp prod.env.example prod.env        # fill in every value; there are no default secrets
docker compose -f docker-compose.prod.yml --env-file prod.env up -d --build
```

The stack is Caddy (automatic HTTPS for `XEAL_DOMAIN`), `app` (web, `WORKER_MODE=off`), `worker` (all jobs),
and Postgres, with documents in a private S3 bucket (AWS S3 through the instance's IAM role, or any S3-compatible
store with keys). Postgres has no published port. There is no Mailpit, no demo seed and no development
certificate. Compose refuses to start when a required variable is missing.

### Boot guard

With `NODE_ENV=production`, the web server and the worker **refuse to start** when any of these is true:

- `BETTER_AUTH_SECRET` is missing or a value from this repo.
- `SMTP_HOST` is `localhost` or `mailpit`.
- `MAIL_FROM` ends in `.local`.
- `APP_URL` is not `https://`.
- `STORAGE_DRIVER` is not `s3` (local disk inside a container is lost on redeploy).
- `SMS_PROVIDER` is `mock` or unknown, or `msg91` without `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`.
- Any of `ALLOW_DEV_CERT`, `SEED_DEMO`, `E2E_RELAXED_RATE_LIMITS` or `WEBHOOK_ALLOW_PRIVATE` is set.

The log lists every reason.

### File delivery (`STORAGE_URL_MODE`)

Browsers need the PDFs (editor, signer page, previews), downloads, signer attachments and brand logos.

- **`proxy` (default, both drivers).** The app hands out an HMAC-signed, expiring `/api/files?…` URL on its own
  origin (`SIGNED_URL_TTL_SECONDS`, longer for open editor pages) and streams the object from storage. It
  supports `Range` requests (206/416) and HEAD, sets the stored content type, and sends `Cache-Control: no-store`.
  The bucket stays private (no public access, no CORS rule needed), and the CSP allows no storage origin at all.
- **`presign` (opt-in, `STORAGE_DRIVER=s3` only).** Browsers fetch presigned GETs straight from the bucket, which
  takes bandwidth off the app. Set `S3_PUBLIC_ENDPOINT` to the bucket endpoint as browsers reach it, for example
  `https://files.example.com` or `https://s3.eu-west-1.amazonaws.com`; the app refuses to start without it. The
  CSP then allows that origin for images and fetches. pdf.js fetches with XHR, so the bucket needs a CORS rule:

  ```json
  { "CORSRules": [{ "AllowedOrigins": ["https://sign.example.com"], "AllowedMethods": ["GET", "HEAD"],
      "AllowedHeaders": ["Range"], "ExposeHeaders": ["Accept-Ranges", "Content-Range", "Content-Length"],
      "MaxAgeSeconds": 3600 }] }
  ```

  Apply it with `aws s3api put-bucket-cors --bucket xeal --cors-configuration file://cors.json`. On MinIO, use
  `mc admin config set <alias> api cors_allow_origin=https://sign.example.com`.

### Elsewhere (Kubernetes, ECS, Fly…)

1. **Build the image.** Run `docker build -t xeal .`. Pass `--build-arg WITH_LIBREOFFICE=0` to drop DOCX support for
   an image about 400 MB smaller.
2. **Provision:**
   - Postgres 14+. pg-boss creates its own `pgboss` schema, so the database user needs `CREATE` on the database.
   - A private S3 bucket. Do not enable public access. By default (`STORAGE_URL_MODE=proxy`) browsers never talk
     to the bucket: every read goes through the app's `/api/files`, signed and expiring (see "File delivery").
   - SMTP credentials, with SPF, DKIM and DMARC set up (see below).
   - A signing certificate (see below).
3. **Configure** every variable in `prod.env.example`.
4. **Run** web containers with `WORKER_MODE=off` (the entrypoint runs `prisma migrate deploy`, then
   `next start`), plus one or more `xeal worker` containers. pg-boss is safe with many workers.
5. **Front it with TLS.** Set `TRUSTED_PROXY_HOPS` to the number of proxies that append to
   `X-Forwarded-For` (Caddy alone = 1; CDN + load balancer = 2). Xeal takes the client address that many entries
   from the right and never trusts the client-supplied first value. With `0`, the header is ignored and the
   address is recorded as `unknown`.
6. **Health:** `GET /api/health` returns 503 when the database is down or no worker heartbeat is newer than 90
   seconds. It also reports SMTP status, queue depth and failed emails in the last hour.
7. **Back up** Postgres and the bucket together. The audit trail references stored objects by key.

### Swap in a real signing certificate

The dev certificate is self-signed, so PDF readers show "validity unknown". For production, use a document-signing
certificate from a CA. For Adobe "trusted" status, use one on the Adobe Approved Trust List (AATL).

```bash
# Xeal reads P12s with node-forge. OpenSSL 3 default (PBES2/AES-256) and legacy 3DES P12s both load (tested);
# re-wrapping normalizes whatever variant your CA issued:
openssl pkcs12 -in ca-issued.p12 -nodes -out bundle.pem            # asks for the original password
openssl pkcs12 -export -in bundle.pem -out xeal-seal.p12 \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1         # set a new password
rm bundle.pem

base64 -w0 xeal-seal.p12   # → SIGNING_P12_BASE64 ; password → SIGNING_P12_PASSPHRASE
```

Include the intermediate certificates in the P12 so that readers can build the chain. Optionally set `TSA_URL` (for
example, your CA's RFC 3161 endpoint) to embed a trusted timestamp in every seal. Envelopes that were already
sealed keep verifying: each envelope stores the fingerprint of the certificate that sealed it, and `/verify`
checks the file against that fingerprint. To also trust files sealed by an older certificate that have no record
on this server (for example, after a migration), add its SHA-256 fingerprint to `SEAL_TRUSTED_FINGERPRINTS`.

### Swap in a real SMTP provider

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` (`true` for port 465, `false` for STARTTLS on 587), `SMTP_USER`,
`SMTP_PASS` and `MAIL_FROM`. Any SMTP relay works (SES, Postmark, SendGrid, Mailgun, Google Workspace).

**How delivery works.** Every email is a row in `EmailDelivery`, written in the same database transaction as the
change it announces (outbox pattern). A worker sends each row once, as one job per recipient. Failed sends retry
with backoff (`EMAIL_MAX_ATTEMPTS`, default 5; `EMAIL_RETRY_BASE_SECONDS`, default 30). After the last attempt the
row is marked `FAILED`, the sender is notified, and the envelope page shows a **Retry** button. A sweeper re-queues
anything overdue every 2 minutes. `GET /api/health` reports SMTP status, queue depth and failures in the last hour.
Settings → Email lets admins send a test email.

#### SPF, DKIM and DMARC for the `MAIL_FROM` domain

Signing requests that fail authentication land in spam or get rejected. Do all three before going live. The
examples use `xeal.example.com`; use the domain in your `MAIL_FROM`.

1. **SPF.** Publish one TXT record on the sending domain that lists your provider. There must be only one SPF
   record per name, so merge it with any existing one:

   ```
   xeal.example.com.  TXT  "v=spf1 include:amazonses.com -all"      # SES
   xeal.example.com.  TXT  "v=spf1 include:spf.mtasv.net -all"      # Postmark
   xeal.example.com.  TXT  "v=spf1 include:sendgrid.net -all"       # SendGrid
   ```

   With a provider that uses a custom return-path (bounce) domain, SPF is checked on that domain instead. Add the
   CNAME the provider gives you.

2. **DKIM.** In the provider's console, add the sending domain and publish the DKIM records it generates (usually
   two or three CNAMEs such as `abc._domainkey.xeal.example.com`, or a TXT record with the public key). Wait until
   the provider shows the domain as verified. Use 2048-bit keys where offered.

3. **DMARC.** Start in monitor mode, read the aggregate reports for a week or two, then tighten:

   ```
   _dmarc.xeal.example.com.  TXT  "v=DMARC1; p=none; rua=mailto:dmarc@xeal.example.com; adkim=s; aspf=s"
   # later
   _dmarc.xeal.example.com.  TXT  "v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@xeal.example.com"
   ```

   DMARC passes only when SPF or DKIM passes **and** aligns with the `From:` domain. Using the same domain in
   `MAIL_FROM` that you verified in steps 1 and 2 gives you alignment.

4. **Check it.** Send a test email from Settings → Email to a Gmail address, open "Show original", and confirm that
   SPF, DKIM and DMARC all say `PASS`. Tools such as `dig TXT _dmarc.xeal.example.com` or mail-tester.com help
   when something fails.

Also set a reverse DNS (PTR) record if you run your own MTA, and keep `MAIL_FROM` on a domain you control. The
production boot guard refuses `.local` addresses.

### Google login

Create an OAuth client (type: web) and add `${APP_URL}/api/auth/callback/google` as an authorized redirect URI.
Then set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The Google button appears only when both are set.

---

## Project layout

```
src/app/                 routes (App Router): (auth), (app), s/[token] signer, verify, embed, api/*
src/components/          UI: brand (XealMark), editor, signing, pdf viewer, shadcn/ui
src/lib/                 server logic
  envelopes/             service (send, route, sign, decline, void, reassign), completion pipeline
  pdf/                   inspect, stamp, certificate, seal + verify, geometry
  jobs/                  pg-boss queues, handlers, worker
  audit*.ts              hash chain (pure) + DB append with advisory lock
  routing.ts             pure routing / status logic
  rbac.ts                roles, permissions, envelope access
  storage/               S3 + local drivers; signed /api/files URLs (proxy) or presigned (opt-in)
  providers/             P2 adapters (Aadhaar eSign, DSC, eStamp, ID verification, SMS)
prisma/                  schema, migrations (including the append-only trigger), seed
tests/unit, tests/e2e    Vitest and Playwright
brand/                   original logo files (copied to public/brand)
```
