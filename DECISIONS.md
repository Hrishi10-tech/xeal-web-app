# Decisions

Calls made while building Xeal, with the reason for each. Newest at the bottom of each section.

## Platform

- **Next.js 16.4 with Cache Components off.** The scaffold enables `cacheComponents`. Every Xeal page is per-user and
  reads the session, so we set `cacheComponents: false` and mark app pages `force-dynamic`. That avoids having to wrap
  every session read in `<Suspense>`. We can revisit this once there are pages worth caching.
- **Prisma 7.10.1 (stable), not 8.0.0-rc.** npm's `latest` tag points at an RC. We use the `prisma-client` generator
  with output in `src/generated/prisma` and the `@prisma/adapter-pg` driver adapter, as Prisma 7 requires.
- **`"type": "module"`** in package.json, so scripts and the generated client are native ESM.
- **Fonts are self-hosted via @fontsource (Inter, Caveat 700)**, not `next/font/google`. Builds work offline, including
  in Docker, and the same Inter files are embedded into stamped PDFs.
- **pdfjs-dist 5.x.** The worker is copied to `/public/pdf.worker.min.mjs` by `scripts/copy-pdf-worker.mjs` on
  install and before dev and build.
- **MinIO.** Upstream MinIO community binaries are archived and are no longer served. docker-compose still uses the
  last published `minio/minio` image for local S3. Any S3-compatible store (AWS S3, R2, Garage, SeaweedFS) works in
  production through `S3_*`.

## Security model

- **Signing links live in their own `SigningToken` table**, not as a column on the recipient. Each email (request or
  reminder) mints a fresh 32-byte random token; only its SHA-256 is stored. Earlier links keep working until expiry,
  so a reminder does not break the first email. All of a recipient's tokens are revoked when they finish, are
  reassigned, or the envelope is voided, declined or expired.
- **Tokens are minted inside the email job, not when the job is enqueued**, so a plaintext token never sits in the
  pg-boss table.
- **A link alone cannot sign.** The browser must also hold an HMAC-signed, httpOnly signer-session cookie
  (`xs_<recipientId>`, 2h). It records which checks passed: access code, then email OTP or account session.
- **OTPs and access codes are hashed with scrypt.** The OTP lives 10 minutes and allows at most 5 attempts. Sending an
  OTP is rate limited per recipient and per IP.
- **App rate limiting uses Postgres** (`AppRateLimit`, an atomic fixed-window upsert). Better Auth uses its built-in
  `database` storage. There is no Redis, as required.
- **The audit trail is append-only at two layers.** The app only inserts. A Postgres trigger rejects
  `UPDATE`/`DELETE`/`TRUNCATE` on `AuditEvent`. Events are hash-chained:
  `hash = sha256(prevHash + "\n" + canonicalJSON(event))`. Appends are serialized per envelope with
  `pg_advisory_xact_lock`, so the chain cannot fork.
- **Other orgs' envelopes return 404, not 403**, so IDs cannot be probed.
- **RBAC:** owners do everything; admins manage all org envelopes, members, settings and API; members create and
  manage only their own envelopes. Only owners can mint admins or owners.

## Documents and sealing

- **One PDF per envelope (P0).** Multi-document envelopes are not in P0.
- **The original upload is content-addressed** (`originals/<org>/<sha256>.pdf`) and written with an immutable put
  (S3 `If-None-Match: *`, local `wx`), so it is never overwritten. Completion re-checks the original's SHA-256 before
  stamping.
- **Field geometry is stored as fractions (0..1) of the displayed page** (CropBox, after /Rotate), with origin top
  left. Stamping maps those fractions into user space for 0/90/180/270 rotation.
- **Stamped text uses embedded Inter (Latin subset).** Characters outside it are replaced with `?` rather than
  crashing. Signatures are PNG images, so any script works in a signature.
- **Seal:** a detached PKCS#7 (`adbe.pkcs7.detached`) via @signpdf with our own `Signer` subclass. The subclass adds an
  optional RFC 3161 timestamp token as an unsigned attribute when `TSA_URL` is set. The dev certificate is generated
  with node-forge (3DES PKCS#12), because forge cannot read OpenSSL 3's default AES-PBKDF2 P12s. The README shows how
  to convert a CA P12.
- **The Certificate of Completion lists the *original* document hash.** The sealed file's hash cannot appear inside
  itself, so it is recorded in the database, in the audit trail (`document.sealed`) and in the completion email flow.
  The verify page matches on it.
- **The certificate header uses `xeal-wordmark-black.png` inside a black band.** The certificate page itself is
  white, and the transparent wordmark is never placed on white.

## Jobs

- **pg-boss runs inside the web process by default** (`WORKER_MODE=inline`, started from `instrumentation.ts`).
  `WORKER_MODE=off` with `npm run worker` splits them. pg-boss is multi-instance safe.
- **Completion (stamp, certificate, seal) and all emails are jobs with retries.** Reminders run every 15 minutes and
  expiry every 5 minutes as pg-boss cron schedules. Reminder sends are claimed atomically, so two workers never
  double-send.

## Routing

- **Sequential routing uses routing-order groups.** Recipients sharing an order sign in parallel within that step.
  Parallel mode ignores order. CC recipients never act: they are told at send and get the sealed PDF.
- **Envelope status is derived from recipient statuses** (`deriveStatus`, unit tested). `COMPLETED` is set only by the
  completion pipeline, once the PDF is sealed.

## Product calls made while building

- **Git branch.** The new `Xeal` repo was empty. All work is on `claude/eager-thompson-7e1hsz`, which became the
  default branch on first push. Nothing was pushed to `main`.
- **Discarding a draft marks it `VOIDED` ("Draft discarded") instead of deleting it.** The audit rows are append-only
  and reference the envelope with `ON DELETE RESTRICT`.
- **Members are added only if they already have an account.** Email invitations were cut for time.
- **Folders and tags are metadata.** They can be edited at any status, are never part of the signed content, and are
  not audited.
- **Templates turn recipient names into role names.** CC recipients keep their actual person (`fixedName` and
  `fixedEmail`), so bulk CSVs and public links do not ask for them.
- **Bulk send is all-or-nothing on validation.** It refuses the whole CSV if any row is invalid, so a typo on row 300
  never leaves a half-sent batch. Sending then happens row by row inside the request.
- **Public-link tokens are stored in plaintext**, unlike signing tokens. They are meant to be published, the owner
  needs to see them again, and they grant only "start a new envelope as yourself", still gated by email OTP. They
  can be rotated.
- **Embedded and in-person links skip the email OTP.** For embedded links, the API caller has authenticated the
  person. For in-person links, the signed-in host attests that they checked an ID and records which one. Both
  carry their identity assertion inside the token, with no cookie, so they work in third-party iframes. Both are
  short-lived (15 and 30 minutes). The assertion is recorded in the audit trail and on the certificate as the
  authentication method.
- **The auth method is stored per recipient at signing** (`Recipient.authMethod`), so the certificate states exactly
  how each person was identified: email OTP, SMS OTP, access code, account session, API assertion or in-person
  check.
- **API keys act as their creator**, with that person's current role. Removing the person from the org disables
  their keys. Keys look like `xeal_<prefix>_<secret>` and only a SHA-256 of the whole key is stored.
- **Webhook signatures follow the Stripe scheme** (`t=<unix>,v1=<hmac>` over `"<t>.<body>"`), so receivers can
  reject replays by timestamp. Delivery retries come from pg-boss (8 attempts, exponential backoff).
- **Part 11 re-authentication is a fresh one-time code at the moment of signing**, valid for 10 minutes. External
  signers have no password, so this works the same for everyone. The meaning of the signature is required and is
  printed with the name and UTC time under the signature image.
- **Part 11 session timeout runs in the browser (inactivity sign-out).** A server-side idle timeout would need a
  custom session check on every request; it is listed as a gap in STATUS.md.
- **DOCX conversion uses LibreOffice headless**, with a separate profile directory per conversion. It is optional
  in the Docker image (`WITH_LIBREOFFICE`).
- **Signing links are minted under a row lock on the envelope** (`mintSigningTokenIfActive`). Void and expiry update
  that same row, so a reminder can never mint a link after them. This was found by a probe and fixed.
- **Dashboard status counts use `groupBy` over the caller's visibility scope**, so members see counts for their own
  envelopes only.

## Update pass: reliable email (P0-A)

- **Outbox pattern.** `EmailDelivery` rows are written inside the same transaction as the state change: send,
  routing advance, remind, resend, reassign, void, decline, expiry, completion, and the per-signer notice. The pg-boss
  payload is only `{ deliveryId }`. If enqueueing after commit fails, nothing is lost: the sweeper (every 2 minutes)
  re-enqueues `QUEUED` rows overdue by more than 2 minutes. It also kicks completion for envelopes whose actors are
  all done but that are not `COMPLETED`.
- **Retries belong to the outbox, not to pg-boss.** pg-boss jobs have `retryLimit: 0`. On failure the outbox
  records `lastError` and `nextAttemptAt` and enqueues a new job with `startAfter` and a singleton key of
  `id:attempt`. Exponential backoff runs from `EMAIL_RETRY_BASE_SECONDS` (30 s → 2 min → 8 min → 32 min), up to
  `EMAIL_MAX_ATTEMPTS` (5). One source of truth means the sweeper never fights a pg-boss retry.
- **A lease prevents double sends.** A worker claims a row with an atomic `UPDATE … WHERE status = QUEUED AND
  lease expired`, which sets `lockedUntil` 2 minutes ahead. `SENT`, `FAILED` and `CANCELLED` are final. Only an
  explicit Retry moves `FAILED` back to `QUEUED`.
- **New `CANCELLED` status**, in addition to QUEUED/SENT/FAILED. If an envelope is voided or a recipient
  reassigned before their email went out, the row is cancelled rather than sent or failed. A cancellation is not a
  failure and notifies nobody.
- **Secrets are never stored in the outbox.** Signing, download and invitation links are minted by the worker at
  send time (signing links under the envelope row lock). Emails whose content *is* the secret (OTP codes,
  verification and password-reset links) are logged as delivery rows but sent inside the request (`sendNow`), with
  no worker retries. A failed OTP returns 503 "We could not send your code, try again" and burns the unsent code.
  Failed auth and OTP emails do not notify the sender: the person is on screen and can retry.
- **One completed email per address.** If the sender is also a signer, they get the sender version (app link),
  not two emails.
- **Sealed PDFs above `MAIL_MAX_ATTACHMENT_MB` (default 8) are not attached.** Signers and CCs get a `download`
  token link to `/d/<token>` (30 days). The sender gets the app link. Download tokens are not revoked with the
  signing tokens. A signer's own revoked signing link can still download the signed copy after completion, unless
  the revocation came from a reassignment.
- **`recipient.notified` now means "queued".** `email.sent` (with the SMTP message id) is appended when the
  server accepts the message; `email.failed` is appended after the final attempt. The certificate's "Emailed" row
  and the envelope page chips come only from `email.sent`. Envelopes sealed before this change show "Not
  confirmed".
- **Failure notice to the sender** is itself an outbox email (`sender_update`). It is skipped when the failed
  address *is* the sender, to avoid a loop.
- **Decline notices.** The sender gets the decline reason. Other notified recipients are told the envelope will not
  complete, without the reason, since the reason may be private to the sender.
- **Expiry notices** go to the sender and to notified signers or approvers who had not finished. They do not go to
  CCs, who had nothing to do.
- **"Tell me when someone signs"** is a per-envelope flag, default on. It is skipped for "sign it myself" and when
  the signer is the sender.
- **Health semantics.** `/api/health` returns 503 when the database is down or no worker heartbeat is newer than 90
  s (3 missed beats). SMTP failures are reported but do not fail health, because deliveries queue and retry. The
  worker retries its own startup with backoff (1 s up to 60 s), forever.
- **Mailpit chaos for tests.** The E2E failure test runs Mailpit with `--enable-chaos` and toggles a 451 on
  `RCPT TO`, so the failure is a real SMTP rejection, not a mock.
- **The unverified-user sign-up flow still sends the verification email via `sendNow`, but never fails sign-up**
  when SMTP is down. The failure is in the delivery log, and the user can resend.

## Update pass: production safety (P0-B)

- **Compose is split.** `docker-compose.dev.yml` keeps Mailpit, the demo seed, the dev certificate and published
  ports. It runs with `NODE_ENV=development` because the boot guard would otherwise (correctly) refuse it.
  `docker-compose.prod.yml` has Caddy (automatic TLS), `app` (`WORKER_MODE=off`), `worker`, Postgres and MinIO,
  with no published database or object-store ports. Every secret uses `${VAR:?}`, so compose refuses to start
  without it. MinIO stays as the bundled S3 store (pinned last community image); AWS S3 or R2 work by removing that
  service.
- **Boot guard** (`src/lib/boot-guard.ts`) runs in `instrumentation.register()` and in the standalone worker, only
  when `NODE_ENV=production` and not during `next build`. It reports every problem at once, then exits 1. "Known
  default" means any secret that appears in this repo, or contains "change me".
- **Email verification.** Unverified users can sign in and prepare drafts. Sending (which covers self-sign, API,
  templates, bulk and public links, because the check is inside `sendEnvelope`), creating API keys, using an API
  key, and being added to a workspace all require a confirmed email. Demo seed users are pre-verified.
  Verification email failure never blocks sign-up.
- **Client IP.** We take the `X-Forwarded-For` entry `TRUSTED_PROXY_HOPS` positions from the right; everything
  further left is client-controlled. Next.js only fills `X-Forwarded-For` from the socket when it is absent and
  never appends. So `TRUSTED_PROXY_HOPS=0` means "no trusted proxy": the header is ignored and the IP is recorded as
  `unknown`. There is no trustworthy socket address in a route handler. The default is 1 (Caddy).
- **Verify uses the envelope's own seal fingerprint.** `Envelope.sealCertFingerprint` is set at sealing and was
  backfilled by migration from `document.sealed` audit events. If the file's hash matches a record, the bytes are
  identical to what we sealed, so a valid seal on such a file is always "authentic", and certificate rotation
  cannot downgrade it. The new verdict `valid_seal_no_record` covers a valid seal from a trusted certificate
  (current or `SEAL_TRUSTED_FINGERPRINTS`) with no record on this server.
- **Webhook SSRF.** The target is resolved once and every address validated against a `net.BlockList` of all
  RFC 6890 special-purpose ranges, multicast and reserved space, with IPv4-mapped IPv6 normalized to IPv4. We then
  connect to the validated address with a pinned `lookup`, while TLS still verifies the original hostname.
  Redirects are not followed. Only a category ("Connection refused", "Timed out", "TLS error", "Blocked
  destination") is stored, never the raw error. Note: `::ffff:0:0/96` must *not* be in the BlockList, because
  Node then matches every IPv4 address against it; a unit test caught this.
- **Uploads** are counted while streaming (a `TransformStream` in front of `formData()`). The request aborts as
  soon as the limit plus 64 KB of multipart overhead is crossed, including chunked bodies with no
  `Content-Length`.
- **CSP** is set in `src/proxy.ts` with a per-request nonce and `'strict-dynamic'`. The root layout reads
  `headers()` so every page is dynamic and gets the nonce. `style-src` keeps `'unsafe-inline'` because field
  overlays use inline style attributes, which nonces do not cover. Dev adds `'unsafe-eval'` (React debugging) and
  `ws:` (HMR). The S3 endpoint origin is allowed for images and fetches (presigned URLs).
- **`frame-ancestors` is `'none'` everywhere** (plus `X-Frame-Options: DENY`), except `/embed/s/<token>`, where
  the proxy looks up the token's org and uses its `embedAllowedOrigins`. Empty means embedding is blocked. This is
  a change of default: embedding now has to be enabled per org in Settings → Developers.
- **Cleanup cron** (hourly at :17) deletes rate-limit windows older than 24 hours, signing tokens revoked or
  expired more than 30 days ago, and heartbeats older than 7 days. Audit events, deliveries and documents are never
  touched.
- **Discarded drafts** get `discardedAt` and stay `DRAFT`. They are excluded from every list, count and API, and
  return 404. Earlier "VOIDED / Draft discarded" rows were migrated to this form.

## Update pass: UI completeness (P1)

- **No native dialogs.** `ConfirmDialog` and `PromptDialog` (`src/components/app/dialogs.tsx`) replace every
  `window.confirm`/`window.prompt`. The code has no remaining calls; an E2E test fails if a native dialog opens in
  the editor.
- **Adding members directly is retired.** `POST /api/org/members` used to add an existing account by email and
  return "no such user" otherwise, which let anyone enumerate accounts. It now returns 410 `use_invitations`.
  Invitations answer 202 with the same message whether or not the address has an account.
- **Invitations.** A new invitation lasts 7 days. Re-inviting a pending address updates the same row (role and
  expiry) instead of creating a duplicate. The link token is minted by the email worker at send time, so a resend
  invalidates the previous link. Accepting requires a signed-in user whose *confirmed* email equals the invited
  address. The claim is atomic (`updateMany` on `acceptedAt IS NULL AND revokedAt IS NULL`), and accepting switches
  the active workspace. The invite page links to sign-in and sign-up with `?next=` back to the invite, and sign-up
  prefills the address.
- **Editing a template's fields** reuses the envelope editor rather than adding a second one. `templateEditDraft`
  creates a hidden draft (`source: "template_edit"`, placeholder recipients on `@template.xeal.invalid`), and
  "Update template" writes roles and fields back onto the template, then discards the draft. These drafts never
  appear in lists, counts or the API (`envelopeScope` excludes them).
- **Undo/redo** keeps up to 100 snapshots of the field layout (recipient edits are not part of history). Property edits (typing, nudging) made within
  one second of the previous recorded edit coalesce into one step; adding, deleting, duplicating, moving and
  resizing always record their own step. Snap guides align left, center and right edges, and top,
  middle and bottom, to other fields on the page and to the page center, within 6 px; holding Alt disables them.
  Duplicate places the copy just below the original, shifted 2% right, so both stay visible.
- **Touch targets.** The default button size is 44 px (`h-11`). The `sm` and `icon-sm` sizes are 44 px below
  `md` and compact on desktop, as are inputs, selects and tabs in the editor and settings. The resize handle keeps
  a small visual size inside a 44 px hit area.
- **Signer end states** come from one table (`EndState`) keyed by the reason the link no longer works. Completed,
  voided, declined, expired, link expired or replaced, revoked, invalid and network error each get their own copy.
  The signer's link and their download token both serve the signed copy after completion. The done screen polls
  until sealing finishes, then shows the download.
- **Sessions.** "Change password" revokes other sessions by default, with a checkbox to keep them. The current
  session cannot be revoked from the list (use Sign out).
- **Hydration marker for tests.** The root layout sets `<html data-hydrated>` once React attaches. E2E tests wait
  for it, and for network idle (page content hydrates inside the `(app)` loading Suspense boundary), before acting.
  This fixed real flakes where clicks landed on inert server HTML.

## Deploy-readiness pass

### 1. Storage URLs go through the app (`STORAGE_URL_MODE=proxy`)

- **Why.** In `docker-compose.prod.yml` the object store is `http://objectstore:9000`, which only exists on the
  compose network. Presigned URLs pointed browsers there, so with the S3 driver nothing that reads a file could
  load: the editor, signer page, previews, downloads, attachments and logos.
- **What.** `storage().signedUrl()` now returns an HMAC-signed, expiring `/api/files` URL for *both* drivers.
  The signature covers the key, expiry, filename and content type, and its TTL is unchanged.
  `/api/files` checks the signature, then streams from the driver (`head` + `stream`, new on the `Storage`
  interface). It answers single byte ranges (206; 416 with `bytes */size`) and HEAD, takes the content type from
  the signature, then the extension, then the stored metadata, and sets `Cache-Control: no-store` and `nosniff`.
  Multi-range requests are answered in full, which RFC 9110 allows.
- **Presigned URLs** remain as an opt-in (`STORAGE_URL_MODE=presign`). It needs `STORAGE_DRIVER=s3` and
  `S3_PUBLIC_ENDPOINT`, and env validation refuses to start without both. Presigning uses a second S3 client
  bound to the public endpoint, because SigV4 signs the host header; a URL presigned for `objectstore:9000` is
  invalid for any other host. The README documents the bucket CORS rule.
- **CSP.** In proxy mode no storage origin is allowed: `img-src` and `connect-src` are `'self'` (plus `data:` and
  `blob:`). In presign mode only the `S3_PUBLIC_ENDPOINT` origin is added. The old `*.amazonaws.com` fallback is
  gone.
- **Content-Length.** Next 16 drops `Content-Length` from route-handler responses (`FORBIDDEN_HEADERS` in
  `next/dist/server/send-response.js`) and sends them chunked. The size is therefore only exposed through
  `Content-Range`. pdf.js needs the length to switch to ranged loading, so it downloads the whole file instead;
  at our 25 MB upload cap this costs bandwidth, not correctness.
- **Cost.** All file bytes now pass through the app process. That is fine at e-signature volumes; deployments
  that need it can opt into presign mode.

### 2. Sign-up control (`SIGNUP_MODE`)

- **Enforcement point.** The rule is applied in Better Auth's `databaseHooks.user.create.before`, which runs
  for *every* way an account is created: `/sign-up/email`, the Google OAuth callback, and `auth.api.signUpEmail`
  in the seed. Hiding the form alone is not enforcement. A refusal is a 403 with code `SIGNUP_RESTRICTED`. On the
  OAuth path, `onAPIError.errorURL=/login` turns the failure into an explanation on the login page.
- **Modes.** `open` lets anyone in. `domains` allows an exact, case-insensitive match on
  `SIGNUP_ALLOWED_DOMAINS`; subdomains are *not* included, so `@sub.acme.com` must be listed explicitly. `invite`
  allows nobody else. The default is `invite` when `NODE_ENV=production` and `open` otherwise. `domains` without
  a domain list fails env validation.
- **Always allowed:** an address with a pending (unaccepted, unrevoked, unexpired) invitation. Otherwise an
  invited person could never create the account the invitation needs. The address must match the invitation,
  and acceptance still requires that address to be confirmed.
- **Bootstrap.** `ADMIN_BOOTSTRAP_EMAIL` may sign up only while the `User` table is empty. After that it is inert,
  so leaving it set is harmless. The first account owns its personal workspace and invites everyone else. We
  considered a CLI to create the first admin instead, but it would need its own password handling; the bootstrap
  address goes through the normal sign-up, email confirmation and 2FA flows.
- **UI.** The sign-up page shows the form only when sign-up can succeed: open or domains mode (with the allowed
  domains shown), a valid invitation link (`?next=/invite/<token>`, with the address locked), or bootstrap on an
  empty server. Otherwise it explains that accounts are by invitation and links to sign-in. The login page hides
  "Create an account" in the same cases. The form is driven by the invitation *token*, not an `?email=`
  parameter, so the page reveals nothing about which addresses were invited.
- **Tests.** The E2E server runs in `domains` mode (`SIGNUP_ALLOWED_DOMAINS=e2e.xeal.test`), so every spec
  signs up through a restricted mode. Invite mode and bootstrap get their own servers in the production-like run.

### 3. Retry never races a live lease

- Before, `retryDelivery` reset any QUEUED row, clearing `lockedUntil` and `attempts`. If a worker had just
  claimed the row and was mid-SMTP, a second worker could claim the reset row and send the same email twice.
- Now the reset is one conditional `UPDATE` matching `canRetry`: FAILED rows, or QUEUED rows with no lease or an
  expired one. A live lease means "someone is sending this now": the API answers 409 "being sent right now" and
  the row is untouched. An expired lease (crashed worker) is fair game, the same rule the sweeper and `canClaim`
  use. Because the check and the write are a single statement, there is no read-then-write window.

### 4. Closing the untested list

- **Background jobs are tested through the real worker.** `tests/e2e/jobs.ts` sends one job on the cron queue
  (`cron.expiry`, `cron.cleanup`) and waits for the *worker* to complete it. The test never imports the handler.
  Tests set up states the API cannot reach (an expiry in the past, rows older than retention, a live lease) with
  direct SQL (`tests/e2e/db.ts`), and assert on what users see.
- **The over-limit attachment test** builds a valid 9 MB PDF in the test: two text pages plus an incompressible
  embedded file, against the default `MAIL_MAX_ATTACHMENT_MB=8`. The setting is not lowered for the suite, so
  the attachment path stays covered by the other specs.
- **The cleanup test** also asserts the schedule itself (`17 * * * *` in `pgboss.schedule`) and that the audit
  trail is untouched.
- The forgot-password and reset-password inputs had no labels (placeholder only). They now have them; the tests
  address them by label.
- **Forgot-password honesty.** The form used to say "a reset link is on its way" even when the request was
  rate-limited (429) or the email failed to send. It now says so in those cases. An unknown address still gets
  the same success message as a known one, so the form does not reveal which addresses have accounts. The reset
  limit (5 per 5 minutes) is raised under `E2E_RELAXED_RATE_LIMITS`, like the other auth limits; the full suite
  had hit it.

### 5. Better Auth now uses Xeal's client address

- Found while preparing the production-like run. Better Auth resolves the client IP from `X-Forwarded-For` on
  its own. Without `trustedProxies` configured, it gives up on any header with more than one entry, and every such
  request falls into a single shared rate-limit bucket per path. With one Caddy in front (which replaces the
  header) that was harmless. With `TRUSTED_PROXY_HOPS=2` (CDN plus load balancer), however, every user would
  share the 10-sign-ins-per-minute bucket, a self-inflicted lockout. Session IPs in the "Active sessions" list
  were affected the same way.
- Fix: the `/api/auth/*` route wraps the request (`withTrustedClientIp`) and sets `x-xeal-client-ip` from the
  same `parseClientIp(X-Forwarded-For, TRUSTED_PROXY_HOPS)` the rest of the app uses. Any client-sent copy of the
  header is dropped. Better Auth is configured to read only that header (`advanced.ipAddress.ipAddressHeaders`).
  One trust model, one place.

### 6. The production-like run (`scripts/e2e/prod-run.sh`)

- **What runs.** It runs `npm run build`, then three `next start` servers with `NODE_ENV=production` and
  `WORKER_MODE=off`, plus one separate `tsx src/worker-main.ts` (exactly how the image runs the worker), all
  behind a TLS front. The main server runs `SIGNUP_MODE=domains` for `e2e.xeal.test`; the second runs invite mode
  on the same database; the third runs bootstrap on an empty database. Storage is the S3 driver in proxy mode.
  Postgres databases are fresh per run.
- **Boot guard untouched.** No dev switch is set (`ALLOW_DEV_CERT`, `SEED_DEMO`, `E2E_RELAXED_RATE_LIMITS` and
  `WEBHOOK_ALLOW_PRIVATE` are explicitly unset). Next loads `.env` in every mode, so the script moves the
  developer's `.env` aside and restores it on exit. `APP_URL` is `https://xeal.test:8443`, SMTP is
  `smtp.xeal.internal` (the container's non-loopback address in `/etc/hosts`), `MAIL_FROM` is on `xeal.test`, and
  the seal is a freshly generated P12 passed as `SIGNING_P12_BASE64`, not the dev certificate.
- **Settings that differ from the defaults** are ordinary production configuration, not switches:
  `EMAIL_MAX_ATTEMPTS=2` and `EMAIL_RETRY_BASE_SECONDS=2`, so the SMTP-failure test finishes in seconds.
- **Rate limits stay on.** The TLS front, like Caddy, replaces `X-Forwarded-For`, and it gives each TCP connection
  its own address from 198.18.0.0/15. The suite therefore looks like many clients, not one client making
  thousands of requests. Rate limiting itself is not asserted by the suite.
- **S3 server.** MinIO could not be pulled here (Docker Hub denies pulls, quay.io returns 401), so the run uses
  moto's S3 server, which supports conditional writes (`If-None-Match: *` → 412) and ranges. Moto treats the first
  label of a dotted host as a virtual-hosted bucket, so the endpoint is the single-label `objectstore`, which is
  also the hostname in `docker-compose.prod.yml`.
- **Production-specific assertions.** The webhook part of the settings test asserts that a private receiver is
  *refused* (400). The delivery-log UI therefore runs only in the development run, where
  `WEBHOOK_ALLOW_PRIVATE=1`. Node's `fetch` in tests trusts the run's self-signed front through
  `NODE_EXTRA_CA_CERTS` rather than by disabling verification.
- **Harness bugs found and fixed while building it:**
  - The host's outbound proxy intercepted `xeal.test`; fixed with `NO_PROXY`.
  - Stale servers from an aborted run held the ports.
  - The health wait matched a nested `"ok":true`; it now requires HTTP 200.
  - Most importantly, killing `npx` left its `tsx`/`node` grandchildren alive. Stale *workers* from earlier
    attempts then reconnected to the recreated database (same name) and competed for jobs with old settings.
    One such run "passed" 33/33 by luck, and another failed 5 completions with `NoSuchKey` on an old bucket.

  Every service now runs in its own process group (`setsid`, killed as a group on exit). The script refuses to
  start while any `src/worker-main.ts` is running, and it reports the number of worker heartbeats after the
  suite (it must be 1). Only the run with exactly one worker counts as evidence (STATUS.md).

### 7. Hydration mismatch on Settings

- When Playwright started the dev server itself, the browser console reached the log and showed 17 "Hydration
  failed" errors, all from the curl example in Settings → Developers. It rendered `window.location.origin` on the
  client and `""` on the server, so React threw away and re-rendered the Settings tree on every load. The server
  now passes `apiBase={appUrl()}`.
- The render-check E2E now visits the signed-in pages (dashboard, templates, settings with an API key, the
  editor, upload) and the public ones. It fails on any CSP violation, hydration error or uncaught page error. It
  was confirmed to fail with the old line put back.

### 8. DEPLOY.md

- The runbook targets one Ubuntu 24.04 host running `docker-compose.prod.yml`. Each step ends with a check.
- **Tested here:**
  - `docker compose config` on both files.
  - The P12 conversion commands, verbatim, on an OpenSSL 3 AES-256 P12, loaded with the app's own `readP12`.
  - A `pg_dump -Fc` / `pg_restore --no-owner` round trip into an empty database: row counts match for
    `AuditEvent`, `Envelope`, `EmailDelivery` and `pgboss.job`, and the append-only triggers come back and still
    block `DELETE`.
  - `bash -n` on every bash block.
- **Not tested here** (Docker Hub and quay.io pulls are denied): the `minio/mc` mirror commands, Caddy's
  certificate issuance, and the stack itself.
- **Runbook bug found in review:** `prod.env` is a compose env file, not a shell script. Sourcing it fails on
  `MAIL_FROM=Xeal <sign@example.com>`, so backup and restore read single values with `sed`.
- **Backup order:** the database first, then objects. Files are written before the rows that reference them and
  are never modified, so every object the dump references is in the later object copy.
- **Rollback** is code-only when a release has no migrations (`git diff --stat` on `prisma/migrations`).
  Otherwise it means restoring the pre-upgrade backup; the runbook says so, and says what is lost.
- The README claimed node-forge needs 3DES P12s. It reads OpenSSL 3's default PBES2/AES-256 too (tested), so the
  re-wrap is kept only to normalize whatever a CA ships.
