# Status

The state of Xeal after the deploy-readiness pass. **Done** means implemented *and* exercised: by Playwright, by
Vitest, or by an API-level smoke run against a live server (named where relevant). **Partial** means it works but
has a stated gap. **Stubbed** means an interface or mock only.

## Last gate runs

Exit codes were read directly, not through a pipe.

| Gate | Commit | Result |
|------|--------|--------|
| `npm run check` (tsc, eslint, vitest) | `2a9c775` | exit 0. 118 unit tests in 10 files. ESLint reports 0 errors and 1 warning (`window.location.href` in `src/lib/auth-client.ts`, the two-factor redirect). |
| `npm run test:e2e` (development) | `2a9c775` | exit 0. 30 passed, 3 skipped, against `next dev` with Postgres 16, Mailpit (chaos enabled), the local-disk storage driver, the in-process worker and `SIGNUP_MODE=domains`. The 3 skipped tests need extra servers (invite mode, bootstrap) that only the production-like run starts. |
| `scripts/e2e/prod-run.sh` (production-like) | app code of `c94bcd8` (unchanged at `2a9c775`), fresh `next build` | exit 0. **33 passed, 0 skipped**, with exactly one worker heartbeat in the run's database. Details below. |
| `docker compose config` | `2a9c775` | exit 0 for `docker-compose.dev.yml`, and for `docker-compose.prod.yml` with a filled env file. With an empty env file the prod file exits 1, naming each missing required variable. |

E2E specs (33 tests): `golden-path` (1, Pixel 7), `email-delivery` (4), `production-safety` (6), `ui-completeness`
(6: three flows × desktop and Pixel 7), `operations` (11), and `signup-control` (5).

### What the production-like run is, exactly

Every claim here is backed by the script (`scripts/e2e/prod-run.sh`) and the run's logs.

- **Build and servers:**
  - `npm run build`, then `next start` with `NODE_ENV=production` and `WORKER_MODE=off`.
  - A separate worker: `npx tsx src/worker-main.ts`, which is how the image runs it.
  - Three web servers on the same build: main (`SIGNUP_MODE=domains`), invite mode (same database), and bootstrap
    (empty database, `ADMIN_BOOTSTRAP_EMAIL`).
- **Boot guard untouched:**
  - No dev switch is set.
  - The developer's `.env` is moved aside for the run.
  - `APP_URL` is `https://xeal.test:8443`.
  - SMTP is `smtp.xeal.internal`, a non-loopback address.
  - `MAIL_FROM` is on `xeal.test`.
  - The seal is a freshly generated P12 in `SIGNING_P12_BASE64`.
  - The suite waited for `/api/health` to return 200 (db, smtp and worker all ok) before starting.
- **Storage:** `STORAGE_DRIVER=s3` in proxy mode against **moto's S3 server**, reached as `objectstore:9000`. It is
  not MinIO: no MinIO image could be pulled here. The run's bucket held the originals and sealed PDFs afterwards.
- **TLS:** a small TLS front (`scripts/e2e/tls-front.mjs`) stands in for Caddy, with `TRUSTED_PROXY_HOPS=1`.
- **Differences from a real deployment:**
  - The front gives each TCP connection its own client address, so rate limits stay on but the suite looks like
    many clients.
  - `EMAIL_MAX_ATTEMPTS=2` and `EMAIL_RETRY_BASE_SECONDS=2` are set so the SMTP-failure test is quick.
  - The settings test asserts that webhooks to private addresses are *refused* there (correct in production), so
    the webhook delivery-log UI is covered by the development run only.
- **Earlier attempts don't count.** The first attempts were contaminated by a stale worker from an aborted run;
  one of them "passed" by luck. They are not counted. DECISIONS.md, "The production-like run", has the story and
  the fix.

## Deploy-readiness pass

| # | Item | State | Notes and coverage |
|---|------|-------|--------------------|
| 1 | Storage URLs through the app | **Done** | `/api/files` serves both drivers: HMAC-signed, expiring, streamed, single `Range` (206/416), HEAD, signed content type, `Cache-Control: no-store`. `STORAGE_URL_MODE=proxy` is the default, and the CSP allows no storage origin. E2E (both runs): same-origin URL, 200/206/416/HEAD, type, no-store, tamper and expiry → 403. With the S3 driver, the full suite passed in the production-like run (editor, signer page, previews, downloads, the big-PDF download page). **Limitation:** Next 16 strips `Content-Length` from route-handler responses, so pdf.js downloads whole files instead of ranges. **`presign` mode is not tested** by any test; only its env validation is (it refuses to start without `S3_PUBLIC_ENDPOINT`). |
| 2 | Sign-up control | **Done** | `SIGNUP_MODE` open, domains or invite; default invite in production. Enforced in the `user.create.before` hook. A pending invitation always allows sign-up for its address, and `ADMIN_BOOTSTRAP_EMAIL` may create the first account only. The form and link are hidden when sign-up cannot succeed. Unit-tested policy. E2E: domains mode at both sizes (server refusal, the note, invitation bypass with a locked address); invite mode at both sizes (form hidden, no sign-up link on login, 403, invited address accepted); bootstrap (others refused, the bootstrap address accepted, then sign-up closes). **Google sign-up goes through the same hook but was not tested** (no OAuth credentials). |
| 3 | Run it like production | **Done** | See above. **The compose stack itself has not been started**: Docker runs here, but Docker Hub denies pulls (`minio/minio`, `postgres`, `caddy`), quay.io returns 401, and the app image was not built. `docker compose config` validates both files. |
| 4 | Retry race | **Done** | The reset is one conditional `UPDATE`: FAILED, or QUEUED with no lease or an expired one. A live lease returns 409 and leaves the row untouched. Unit (`canRetry`) and E2E (a lease simulated in SQL gives 409 with the row unchanged; once the lease expires, the retry delivers). |
| 5 | Close the untested list | **Done** | E2E: OTP email failure → 503 + `email_unavailable` + FAILED row, then works once SMTP recovers. A 9 MB sealed PDF → no attachment, a recipient download page that serves a >8 MB PDF, and an app link for the sender (both sizes). Expiry via the real `cron.expiry` job → EXPIRED, one email each to sender and pending signer, none to CC, nothing on a second run, and the signer link shows "expired". Password reset end to end (both sizes, single-use link, old password rejected, unknown address gets the same answer and no email). Session revoke (both sizes). Invitation resend (new link, old link invalid), 7-day expiry (checked in the database, then forced past), wrong account → 403. Hourly cleanup via the real `cron.cleanup` job (schedule `17 * * * *` asserted; only rows past retention deleted; audit untouched). |
| 6 | DEPLOY.md | **Partial** | Complete runbook: DNS, server prep, `prod.env`, certificate conversion, SPF/DKIM/DMARC, first boot, first admin, health, backup, restore, upgrade, rollback. **Tested here:** the P12 conversion commands verbatim (the result loads with the app's `readP12`); `pg_dump -Fc` / `pg_restore` into an empty database (row counts match, audit triggers restored and still blocking); `bash -n` on every block; `docker compose config`. **Not executed:** the `minio/mc` backup and restore commands, Caddy certificate issuance, and the runbook end to end on a real Ubuntu server. |

Found and fixed along the way, all with tests:

- Better Auth's rate limiter fell back to one shared bucket for any multi-entry `X-Forwarded-For`. It now uses
  Xeal's `TRUSTED_PROXY_HOPS` address.
- A hydration mismatch on every Settings load. The render E2E now fails on hydration errors, which was confirmed
  by putting the bug back.
- The forgot-password form claimed success when rate-limited or when the email failed.
- The forgot- and reset-password inputs had no labels.

## Update pass: P0-A reliable email

| # | Item | State | Notes and coverage |
|---|------|-------|--------------------|
| 1 | `EmailDelivery` table | **Done** | |
| 2 | Outbox written in the same transaction | **Done** | `queueEmail(tx, …)` inside every state change; `dispatch()` after commit. |
| 3 | Sweeper every 2 minutes | **Done** | Unit tested (`isSweepable`, `canClaim`). |
| 4 | batchSize 1, per-recipient fan-out, SENT never resent | **Done** | E2E exactly-once across send, remind and complete, in both runs. |
| 5 | Truthful audit | **Done** | `email.sent` / `email.failed` from the worker; the certificate's "Emailed" uses `email.sent` only. |
| 6 | Visible failures and sender notice | **Done** | E2E at both sizes in both runs, plus the retry race (item 4 above). |
| 7 | Attachment ≤ `MAIL_MAX_ATTACHMENT_MB`, else a download page | **Done** | Both paths E2E-tested. |
| 8 | OTP through the delivery log, 503 on failure | **Done** | Both paths E2E-tested. |
| 9 | Pooled SMTP, timeouts, boot verify, `/api/health`, worker retry forever | **Done** | The production-like run gates on a 200 from `/api/health`. **No test stops the worker to assert the 503.** |
| 10 | Sender notified per signature (toggle), decline and expiry emails | **Partial** | Decline and expiry emails are E2E-tested. **The "Tell me when someone signs" toggle switched off is not tested.** |
| 11 | "Do not forward" only on personal links; SPF/DKIM/DMARC | **Done** | Asserted on the download-link completion email and the reset email; not on signing requests. |

## Update pass: P0-B production safety

| Item | State | Notes and coverage |
|------|-------|--------------------|
| Boot guard | **Done** | Unit tested. Exercised for real: the production-like servers start with a clean config (a refusal would have failed the run). |
| Client IP from the proxy hop | **Done** | Unit tested. Better Auth now uses the same address (see above). |
| SSRF on webhooks | **Done** | Unit tested. In the production-like run, a private receiver is refused (400). |
| Streaming upload limit | **Done** | E2E in both runs (through the TLS front in production). |
| Nonce CSP, per-org frame-ancestors | **Done** | E2E: no CSP violations on public and signed-in pages. **The per-org embed allowlist is not E2E-tested inside a real iframe.** |
| Email verification gate | **Done** | E2E at both sizes. |
| Verify verdicts by per-envelope fingerprint | **Done** | |
| Discarded drafts | **Done** | E2E. |
| Cleanup cron | **Done** | E2E through the real job (deploy-readiness item 5). |
| Prod compose, Caddy, prod env | **Partial** | Validated with `docker compose config`. **Never started** (image pulls denied). |

## Update pass: P1 UI completeness

No `window.prompt`, `window.confirm` or `alert` remain in `src/`. The editor E2E fails if a native dialog opens.

| Area | Item | State | Coverage |
|------|------|-------|----------|
| Envelope page | Email chips, activity, inline preview | **Done** | E2E, both sizes. |
| | "Send reminder now" | **Done** | E2E at Pixel 7 only. |
| | Message, expiry and reminder settings | **Partial** | **Read-only** after send; edited in the draft editor. |
| Dashboard | Failure banner, empty state | **Done** | E2E, both sizes. |
| | Loading and error states | **Partial** | Exist. **No test forces a slow load or a thrown error.** |
| Editor | Delete draft, save as template, undo/redo, duplicate, phone pass | **Done** | E2E, both sizes. |
| | Snap guides | **Partial** | Unit tested. **Not exercised by a drag in E2E.** |
| Templates | Delete confirm, rename, open in editor, preview | **Done** | E2E, both sizes. |
| Settings | Password, profile, sessions with revoke, create organization (Super Admins), invitations (send, resend, revoke, expiry, accept, wrong account), folders, Email panel | **Done** | E2E, both sizes. |
| | Webhook delivery log with redeliver | **Done** | E2E, both sizes, development run only (see above). |
| Signer | A clear screen for every end state | **Partial** | E2E covers completed, voided, declined, expired and invalid. **"Signed, waiting for others", link expired or replaced, revoked and network error are not asserted.** |
| | Download of the signed copy | **Done** | E2E, both sizes. |
| Accessibility | Touch targets ≥ 44 px; labels and focus | **Partial** | Sizes raised and labels added where found. **No automated size check, axe scan or screen-reader pass.** |

## Original P0

| # | Item | State | Notes |
|---|------|-------|-------|
| 1 | Orgs, users, roles, server-side RBAC | **Done** | Members join by invitation; direct add was retired (account enumeration). Roles: Super Admin (`SUPERADMIN_EMAILS`, every organization, console at `/admin`, actions logged), Admin, Manager, Member; Owner merged into Admin. Approval of Members' documents (submit, approve and send, send back, withdraw, whole bulk batch). Unit-tested rules (`tests/unit/roles.test.ts`); checked by hand against a local stack with a scripted run (45 checks). **No Playwright E2E for approval or the console yet.** |
| 2 | Upload PDF, immutable original + SHA-256 | **Done** | Immutability is a conditional write on S3 too (`If-None-Match: *`). A second write returning 412 was checked by hand against moto, not by a test. |
| 3 | Field editor | **Done** | **Gaps:** no copy/paste between documents, no multi-select. |
| 4 | Recipients, routing, sign it myself | **Done** | **"Sign it myself" is not E2E-covered.** |
| 5 | Signing | **Done** | The golden path signs at Pixel 7 with a drawn signature, in both runs. |
| 6 | Decline, void, resend, reassign, expiry, reminders | **Done** | Void, decline, expiry and remind are E2E; reassign is API smoke only. |
| 7 | Completion: flatten, certificate, seal, email | **Done** | **Gaps:** stamped text is Latin-only; no PAdES-LTV. |
| 8 | Audit trail, append-only and hash-chained | **Done** | Triggers survive `pg_dump`/`pg_restore` (tested). |
| 9 | Dashboard | **Done** | |
| 10 | Public verify page | **Done** | **Gap:** a TSA token's certificate chain is not validated. |

## Security (original list, updated)

| Item | State | Notes |
|------|-------|-------|
| Signing tokens: random, hashed, single purpose, expiring | **Done** | |
| Rate limits on auth, OTP and signing | **Done** | In force in the production-like run. **No test asserts that a limit triggers.** |
| Private buckets, short-lived signed URLs | **Done** | Proxy mode for both drivers; the S3 driver exercised against moto. **Not run against MinIO, AWS S3 or R2.** |
| Security headers | **Done** | |
| Everything else in the original list | **Done** | |

## Original P1 and P2

These are unchanged from the update pass.

- **Embedded recipients** still receive emails (no suppress flag).
- **Part 11** is **Partial**: the inactivity timeout is client-side only, there is no audit trail for auth events,
  and there is no IQ/OQ/PQ documentation.
- **Bulk send** is synchronous inside the request.
- **SMS OTP** uses MSG91 (`SMS_PROVIDER=msg91`, DLT template) or is off (`none`, the production default). The MSG91 request is unit-tested against a stubbed API; it has not been run against the live MSG91 service.
- **P2** (Aadhaar eSign, DSC, eStamp, IDV) is **Stubbed**: interfaces and mocks only.

## Deliverables

| Item | State | Notes |
|------|-------|-------|
| `docker-compose.dev.yml`, `docker-compose.prod.yml`, Dockerfile | **Partial** | Both compose files validate. **No stack started and no image built** (pulls denied). |
| `.env.example`, `prod.env.example` | **Done** | Includes `STORAGE_URL_MODE`, `S3_PUBLIC_ENDPOINT`, `SIGNUP_MODE`, `SIGNUP_ALLOWED_DOMAINS` and `ADMIN_BOOTSTRAP_EMAIL`. |
| README | **Done** | Adds file delivery modes (with the bucket CORS rule for presign), the production-like run, and a pointer to DEPLOY.md. The P12 encryption claim was corrected. |
| DEPLOY.md | **Partial** | See deploy-readiness item 6. |
| DECISIONS.md | **Done** | "Deploy-readiness pass", sections 1–8. |
| Unit tests | **Done** | 118 in 10 files. |
| E2E | **Done** | 33 tests; development run 30 passed + 3 skipped, production-like run 33 passed. |

## Verified by hand, or not tested

- TOTP 2FA: API script only. **The settings UI for 2FA was not clicked through.**
- Google login and Google sign-up restriction: **not tested** (no OAuth credentials).
- RFC 3161 timestamping: verified once against a public TSA, not in this pass.
- Rotated PDFs: the geometry is unit-tested, but no rotated PDF went through the UI.
