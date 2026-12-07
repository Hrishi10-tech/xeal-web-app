# Deploying Xeal on a fresh Ubuntu server

This runbook takes a new Ubuntu 24.04 LTS server to a running Xeal at `https://sign.example.com`, using
`docker-compose.prod.yml`: Caddy for TLS, the app (web), a separate worker and Postgres, with documents stored in
a private AWS S3 bucket. The commands assume an AWS EC2 instance; elsewhere, use any S3-compatible store with
static keys. Replace `sign.example.com`, `example.com` and the e-mail addresses with your own throughout.

What has and has not been exercised is listed in STATUS.md ("Deploy readiness"). The compose files validate
(`docker compose config`), and the app passed the full E2E suite in a production-like run (production build,
S3 driver, separate worker, TLS front). This exact compose stack has not been started on a real server, so read
each step's "check" before moving on.

**Sizing.** 2 vCPU, 4 GB RAM and 40 GB disk are enough for a team. PDFs and sealing are CPU-bound for a few seconds
each. Disk grows with documents: every original and every sealed PDF is kept.

---

## 1. DNS

Create an `A` record (and an `AAAA` record if the server has IPv6) for the hostname, pointing at the server:

| Name                | Type | Value              | TTL |
|---------------------|------|--------------------|-----|
| `sign.example.com`  | A    | `203.0.113.10`     | 300 |
| `sign.example.com`  | AAAA | `2001:db8::10`     | 300 |

**Check:** `dig +short sign.example.com` returns the server's address. Caddy cannot obtain a certificate until
this resolves from the public internet.

## 1a. S3 buckets and the instance role (AWS)

Create two **private** buckets in the server's region: one for documents, one for database backups. Bucket names
are global, so add your account ID.

```bash
REGION=ap-south-1; ACCT=$(aws sts get-caller-identity --query Account --output text)
for B in "xeal-docs-$ACCT" "xeal-backups-$ACCT"; do
  aws s3api create-bucket --bucket "$B" --region "$REGION" --create-bucket-configuration LocationConstraint="$REGION"
  aws s3api put-public-access-block --bucket "$B" --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-versioning --bucket "$B" --versioning-configuration Status=Enabled
done
```

(In `us-east-1`, leave out `--create-bucket-configuration`.) Add a lifecycle rule on the backups bucket to expire
old dumps, for example after 35 days.

Create an IAM role for EC2 with this policy and attach it to the instance. Xeal only reads and writes objects
(HeadBucket, HeadObject, GetObject, PutObject), so it gets no delete permission: stored documents cannot be
removed or overwritten through the app.

```json
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::xeal-docs-<account>" },
  { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::xeal-docs-<account>/*" },
  { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::xeal-backups-<account>/*" }
]}
```

Containers reach the role through the instance metadata service, which needs one extra network hop. **Without
this, every upload fails:**

```bash
aws ec2 modify-instance-metadata-options --instance-id <i-…> --http-endpoint enabled --http-tokens required \
  --http-put-response-hop-limit 2
```

**Check:** `aws ec2 describe-instances --instance-ids <i-…> --query 'Reservations[0].Instances[0].MetadataOptions'`
shows `"HttpPutResponseHopLimit": 2`.

## 2. Prepare the server

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y ca-certificates curl git openssl jq

# Docker Engine + Compose plugin from Docker's repository
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"     # then log out and back in, so docker runs without sudo

# Firewall: SSH, HTTP (ACME challenge + redirect), HTTPS (TCP and UDP for HTTP/3)
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
sudo ufw --force enable

# Clock: signatures and the audit trail are timestamped by this server
timedatectl status | grep -E "synchronized|NTP"
```

**Check:** `docker compose version` prints v2 or later, and `timedatectl` shows `System clock synchronized: yes`.

Install the AWS CLI for the backup script (step 10): `sudo snap install aws-cli --classic`. On EC2 it uses the
instance role, so it needs no keys. **Check:** `aws sts get-caller-identity` names the role from step 1a.

Only Caddy publishes ports (80 and 443). Postgres is reachable only on the compose network.

## 3. Get the code

```bash
sudo mkdir -p /opt/xeal && sudo chown "$USER" /opt/xeal
git clone https://github.com/<your-org>/xeal.git /opt/xeal
cd /opt/xeal
git checkout <release tag or commit>      # deploy a fixed revision, never a moving branch
git rev-parse HEAD > ~/xeal-deployed-commit   # needed for rollback (step 12)
```

## 4. Convert the signing certificate

Xeal seals every completed PDF with a PKCS#12 certificate. Use a document-signing certificate from a CA; for
"trusted" status in Adobe Reader, it must be on the Adobe Approved Trust List (AATL). Xeal reads P12 files with
node-forge. Both OpenSSL 3's default encryption (PBES2/AES-256) and the legacy 3DES form were tested to load.
CAs ship P12s in many variants, though, so re-wrap the file into a known-good form:

```bash
# On a trusted workstation, not in the repository
openssl pkcs12 -in ca-issued.p12 -nodes -out bundle.pem          # asks for the CA file's password
# If that fails with "unsupported algorithm" (OpenSSL 3), add -legacy to the line above
openssl pkcs12 -export -in bundle.pem -out xeal-seal.p12 \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1       # choose a new passphrase
shred -u bundle.pem
openssl pkcs12 -in xeal-seal.p12 -info -noout                     # check: asks for the passphrase, lists 3DES
base64 -w0 xeal-seal.p12 > xeal-seal.p12.b64                      # value for SIGNING_P12_BASE64
```

Keep the intermediate certificates in the bundle so readers can build the chain. Record the certificate's
SHA-256 fingerprint; you need it when you rotate certificates later:

```bash
openssl pkcs12 -in xeal-seal.p12 -nokeys -clcerts | openssl x509 -noout -fingerprint -sha256
```

## 5. Fill in `prod.env`

```bash
cd /opt/xeal
cp prod.env.example prod.env
chmod 600 prod.env
```

Set every value. Compose refuses to start when a required one is empty. The app's boot guard refuses to start
with a default secret, a development mail sink, a `.local` sender, a non-https URL or any development switch set.

| Variable | Value |
|----------|-------|
| `XEAL_DOMAIN` | `sign.example.com`. `APP_URL` becomes `https://sign.example.com`. |
| `ACME_EMAIL` | An address for Let's Encrypt expiry notices. |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 32`. **Never change it after launch:** it encrypts users' 2FA secrets and signs session cookies and file URLs. |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `xeal` / `openssl rand -hex 24` / `xeal` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | Your relay, e.g. `email-smtp.eu-west-1.amazonaws.com` / `587` / `false` (`465` with `true` for implicit TLS). |
| `SMTP_USER` / `SMTP_PASS` | Relay credentials. |
| `MAIL_TRANSPORT` | `smtp` (default) uses the `SMTP_*` values. `ses` sends through the Amazon SES API over HTTPS instead: set `SES_REGION`, leave the `SMTP_*` values empty, and add `ses:SendRawEmail` to the instance role (no keys needed on EC2). Use it where outgoing SMTP ports are blocked. |
| `MAIL_FROM` | `Xeal <sign@example.com>`, on a domain you authenticate in step 6. |
| `S3_BUCKET` / `S3_REGION` | The documents bucket and its region from step 1a, e.g. `xeal-docs-123456789012` / `ap-south-1`. |
| `S3_ENDPOINT` / `S3_FORCE_PATH_STYLE` | Leave the endpoint empty and path style `false` for AWS S3. For R2 or another S3-compatible store, set its endpoint (usually with path style `true`). |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | **Leave both empty on EC2:** the app uses the instance role from step 1a. Set them only for a static IAM user or a non-AWS store. |
| `SIGNING_P12_BASE64` / `SIGNING_P12_PASSPHRASE` | The contents of `xeal-seal.p12.b64` / its passphrase. |
| `TSA_URL` | Optional RFC 3161 timestamp URL (your CA's, or e.g. `http://timestamp.digicert.com`). |
| `SIGNUP_MODE` | Leave `invite`. Use `domains` with `SIGNUP_ALLOWED_DOMAINS=example.com` to let colleagues self-register. |
| `ADMIN_BOOTSTRAP_EMAIL` | The first administrator's address, e.g. `it@example.com` (step 8). |
| `SUPERADMIN_EMAILS` | Comma-separated addresses of Super Admins, who see and manage every organization (see "Roles and approval"). Usually your own address. |
| `STORAGE_URL_MODE` | Leave unset (`proxy`): browsers fetch files through the app, and the bucket stays private. |
| `MAIL_MAX_ATTACHMENT_MB` | `8`. Larger sealed PDFs are emailed as a download link. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional. The redirect URI is `https://sign.example.com/api/auth/callback/google`. |

The stack no longer bundles an object store: the MinIO community image it used can no longer be pulled, and
storage on the same disk as everything else is a single point of failure. The app refuses to start in production
unless `STORAGE_DRIVER` is `s3`, which `docker-compose.prod.yml` sets.

## 6. SPF, DKIM and DMARC

Signing requests that fail authentication go to spam. Before launch, publish the following for the domain in
`MAIL_FROM` (`example.com` here). The README section "SPF, DKIM and DMARC" has the details per provider.

| Name | Type | Value |
|------|------|-------|
| `example.com` | TXT | `v=spf1 include:<provider's SPF domain> -all`. Merge with any existing SPF record; only one is allowed per name. |
| `<selector>._domainkey.example.com` | CNAME or TXT | Exactly what your provider's console generates. |
| `_dmarc.example.com` | TXT | `v=DMARC1; p=none; rua=mailto:dmarc@example.com`. Move to `p=quarantine` after two clean weeks of reports. |

**Check:** after step 7, use Settings → Email → **Send test email**. In the received message, "Show original" (or
your client's equivalent) shows `spf=pass`, `dkim=pass` and `dmarc=pass`.

## 7. First boot

```bash
cd /opt/xeal
docker compose -f docker-compose.prod.yml --env-file prod.env config > /dev/null && echo "config ok"
docker compose -f docker-compose.prod.yml --env-file prod.env up -d --build
docker compose -f docker-compose.prod.yml --env-file prod.env ps
docker compose -f docker-compose.prod.yml --env-file prod.env logs -f app worker caddy   # Ctrl-C to stop following
```

On start, the app runs `prisma migrate deploy`, then the boot guard, then `next start`. The worker registers its
schedules (reminders every 15 minutes, expiry every 5, outbox sweep every 2, cleanup hourly at :17). Caddy obtains
the certificate within a minute once DNS resolves.

If the app exits immediately, read its log. A boot guard refusal lists every reason, e.g.
`Refusing to start in production: - SMTP_HOST "localhost" is a development mail sink`. Fix `prod.env`, then rerun
`up -d`.

To shorten the commands that follow:

```bash
alias xc='docker compose -f /opt/xeal/docker-compose.prod.yml --env-file /opt/xeal/prod.env'
```

## 8. Create the first administrator

With `SIGNUP_MODE=invite`, only invited addresses can create accounts. The one exception is
`ADMIN_BOOTSTRAP_EMAIL`, which may create the first account while the database has no users.

1. Open `https://sign.example.com/signup`. It says "This server has no accounts yet". Sign up with exactly the
   `ADMIN_BOOTSTRAP_EMAIL` address. Any other address is refused.
2. Confirm the address from the email Xeal sends. Until it is confirmed you cannot send documents or invite.
3. Settings → Account → **Two-factor authentication**: turn it on and save the backup codes.
4. Settings → Organization: rename the organization. Under **Invitations**, invite colleagues as Admin, Manager
   or Member. Invitations last 7 days and can be resent or revoked.

The first account gets the first organization, as its Admin. Later sign-ups get no organization of their own: they
join by invitation. Put your own address in `SUPERADMIN_EMAILS` to create more organizations (see below).

## Roles and approval

| Role | Where | Can |
| --- | --- | --- |
| Super Admin | Every organization | Everything an Admin can, in any organization; create organizations; turn off Part 11. Set by `SUPERADMIN_EMAILS` (the address must be confirmed), never from inside the app. Opening an organization they do not belong to, reading its documents and changing its people is logged in the console. |
| Admin | Their organizations | People, settings, API keys, webhooks, every document; approves Members' documents. An organization always keeps one Admin (only a Super Admin can remove the last). |
| Manager | Their organizations | Every Member's document (not Admins' or other Managers'); approves or sends them back; folders and public template links. No people or settings. |
| Member | Their organizations | Their own documents. When the organization requires approval, Send becomes **Submit for approval**. |

**Approval** (Settings → Organization → Approval, on by default for new organizations): a Member's document waits as
*Awaiting approval*, and the organization's Managers and Admins are emailed (Super Admins only when there are none).
**Approve and send** sends it at once; **Send back** returns it to the Member as a draft with a reason. Members can
withdraw it to edit. Documents a Member only signs themselves, public template links and Managers' and Admins' own
documents are never held. Every step is in the document's audit trail.

**Super Admin console:** `/admin` (also in the account menu): every organization with its people and documents,
every account, **Create organization**, **Open**, and the log of Super Admin actions.

**Upgrading from a version with Owners:** the migration makes every Owner an Admin and leaves approval **off** for
existing organizations, so nobody is blocked. Set `SUPERADMIN_EMAILS`, then switch approval on per organization.

After the first account exists, the bootstrap address has no effect; you can leave it set or remove it. The sign-up
page now says "Invitation only".

## 9. Health check

```bash
curl -fsS https://sign.example.com/api/health | jq
```

A healthy server answers `200` with `"ok": true`:

```json
{ "ok": true, "checks": { "db": { "ok": true }, "worker": { "ok": true, "ageSeconds": 12 },
  "smtp": { "ok": true }, "email": { "queued": 0, "overdueOver10m": 0, "failedLastHour": 0 } } }
```

It answers `503` when the database is unreachable, or when the worker has not sent a heartbeat for 90 seconds
(check with `xc logs worker`). `smtp.ok: false` means the relay refused a connection or login: emails queue and
retry, and nothing is lost. `failedLastHour > 0` means some emails gave up; they appear on each envelope with a
Retry button.

Point an uptime monitor at `/api/health` and alert on any non-200. Then send a test document to yourself end to
end: upload, sign on a phone, and open the sealed PDF from the completion email. Upload that PDF to
`https://sign.example.com/verify` and expect "Authentic".

## 10. Backups

Documents are protected by S3 itself: the bucket keeps several copies, versioning keeps every version, and the
app's role cannot delete objects. For disaster recovery across regions, add S3 Cross-Region Replication to the
documents bucket. The database is backed up nightly with `pg_dump`, uploaded to the backups bucket. Every stored
file is written *before* the database row that references it, so every file a dump refers to is already in S3.
Back up `prod.env` and `xeal-seal.p12` once, offline (a password manager or vault): without
`BETTER_AUTH_SECRET`, users' 2FA stops working.

```bash
sudo mkdir -p /var/backups/xeal && sudo chmod 700 /var/backups/xeal
sudo tee /usr/local/sbin/xeal-backup > /dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
ENVF=/opt/xeal/prod.env
# Read single values: prod.env is a compose env file, not a shell script (MAIL_FROM contains "<").
envval() { sed -n "s/^$1=//p" "$ENVF" | tail -1; }
PGUSER=$(envval POSTGRES_USER); PGDB=$(envval POSTGRES_DB); PGDB=${PGDB:-xeal}
BACKUP_BUCKET=xeal-backups-<account>      # the backups bucket from step 1a
TS=$(date -u +%Y%m%dT%H%M%SZ); DEST=/var/backups/xeal/$TS; mkdir -p "$DEST"
C="docker compose -f /opt/xeal/docker-compose.prod.yml --env-file $ENVF"
# 1. Postgres (custom format; includes the audit trail, the delivery log and the job queue)
$C exec -T postgres pg_dump -U "$PGUSER" -Fc "$PGDB" > "$DEST/xeal.dump"
sha256sum "$DEST/xeal.dump" > "$DEST/SHA256SUMS"
# 2. Off the server: upload to the backups bucket (instance role; versioned, expired by its lifecycle rule)
aws s3 cp --only-show-errors "$DEST/xeal.dump" "s3://$BACKUP_BUCKET/db/$TS/xeal.dump"
aws s3 cp --only-show-errors "$DEST/SHA256SUMS" "s3://$BACKUP_BUCKET/db/$TS/SHA256SUMS"
find /var/backups/xeal -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +   # keep 14 days locally
EOF
sudo chmod 700 /usr/local/sbin/xeal-backup
sudo /usr/local/sbin/xeal-backup && sudo ls -la /var/backups/xeal/
( sudo crontab -l 2>/dev/null; echo "23 2 * * * /usr/local/sbin/xeal-backup >> /var/log/xeal-backup.log 2>&1" ) | sudo crontab -
```

The local copy is for quick restores. The copy in the backups bucket is the real backup: a backup on the same disk
is not a backup.

**Check:** `sudo pg_restore --list /var/backups/xeal/<ts>/xeal.dump | head` lists tables (install
`postgresql-client` for `pg_restore` on the host), and `aws s3 ls s3://xeal-backups-<account>/db/` lists the
night's folder.

## 11. Restore

Restore into a stopped stack. Use the same `prod.env` that the backup came from: same `BETTER_AUTH_SECRET` and
same documents bucket. Documents need no restore: they stay in S3, and the restored database points at them.

```bash
cd /opt/xeal
B=/var/backups/xeal/<timestamp>
# Not on this server any more? Fetch it: aws s3 cp --recursive s3://xeal-backups-<account>/db/<timestamp>/ "$B"
envval() { sed -n "s/^$1=//p" /opt/xeal/prod.env | tail -1; }   # prod.env is not a shell script; never source it
PGUSER=$(envval POSTGRES_USER); PGDB=$(envval POSTGRES_DB); PGDB=${PGDB:-xeal}
sudo sha256sum -c "$B/SHA256SUMS" --ignore-missing    # the dump is intact
xc stop app worker
# Database: recreate empty, then restore. Data is loaded before the append-only audit triggers are recreated.
xc exec -T postgres dropdb -U "$PGUSER" --if-exists "$PGDB"
xc exec -T postgres createdb -U "$PGUSER" "$PGDB"
sudo cat "$B/xeal.dump" | xc exec -T postgres pg_restore -U "$PGUSER" --no-owner -d "$PGDB"
xc start app worker
curl -fsS https://sign.example.com/api/health | jq .ok
```

**Check:** open a completed envelope and download its sealed PDF, then upload it to `/verify` and expect
"Authentic". Rehearse a restore on a spare server before you rely on your backups.

## 12. Upgrade and roll back

**Upgrade.** Back up, keep the current image, then deploy a new revision:

```bash
cd /opt/xeal
sudo /usr/local/sbin/xeal-backup                       # step 10; the restore point for a rollback
PREV=$(git rev-parse HEAD); echo "$PREV" > ~/xeal-previous-commit
docker tag xeal-prod-app:latest xeal-prod-app:"$PREV"
docker tag xeal-prod-worker:latest xeal-prod-worker:"$PREV"
git fetch --tags && git checkout <new tag>
git diff --stat "$PREV" -- prisma/migrations           # does this release change the database?
xc up -d --build
curl -fsS https://sign.example.com/api/health | jq .ok
```

Migrations run automatically when the app starts, and they are forward-only.

**Roll back when the release had no migrations** (the `git diff` above was empty). Return to the previous code
and image:

```bash
cd /opt/xeal
git checkout "$(cat ~/xeal-previous-commit)"
xc up -d --build          # or, faster: retag the kept images and run `xc up -d --no-build`
```

**Roll back when the release had migrations.** The old code may not understand the new schema, so restore the
pre-upgrade backup (step 11) *after* checking out the previous commit:

```bash
cd /opt/xeal
git checkout "$(cat ~/xeal-previous-commit)"
xc up -d --build --no-start
# then follow step 11 with the backup taken just before the upgrade
```

Anything signed between the upgrade and the rollback is lost from Xeal in this case. Sealed PDFs that participants
already received keep their valid digital seal, but `/verify` reports them as "valid seal, no record on this
server", because their records were rolled back. Prefer fixing forward when a release has migrations and has already taken real signatures.

## 13. Routine operations

| Task | Command |
|------|---------|
| Status | `xc ps` and `curl -fsS https://sign.example.com/api/health \| jq` |
| Logs | `xc logs --since 1h app worker` |
| Restart | `xc restart app worker` |
| Storage used by documents | `aws s3 ls s3://xeal-docs-<account> --recursive --summarize \| tail -2` |
| Rotate the seal certificate | Put the new P12 in `SIGNING_P12_BASE64` / `SIGNING_P12_PASSPHRASE`, add the *old* certificate's fingerprint (step 4) to `SEAL_TRUSTED_FINGERPRINTS`, then `xc up -d`. Envelopes keep the fingerprint they were sealed with. |
| OS updates | `sudo apt-get update && sudo apt-get -y upgrade`, then reboot. Containers restart on their own (`restart: unless-stopped`). |

---

## Appendix: deploying on Railway

Railway builds the `Dockerfile` from the repository and terminates HTTPS itself, for its `*.up.railway.app` domain
and for custom domains. `docker-compose.prod.yml` and Caddy are not used, so every setting is a Railway variable.

**Services**

| Service | Setup |
|---------|-------|
| Postgres | Add Railway's PostgreSQL. |
| App | Deploy from the GitHub repo. Settings → Networking → generate a domain. Health check path: `/api/health`. |
| Worker (optional) | The same repo as a second service, start command `xeal-entrypoint worker`, same variables, and `WORKER_MODE=off` on the app. For a single instance, skip it and set `WORKER_MODE=inline` on the app. |

**Email.** Railway's Hobby plan blocks outgoing SMTP ports (25, 465, 587), so SMTP times out with `ETIMEDOUT`.
Use `MAIL_TRANSPORT=ses`, which sends through the Amazon SES API over HTTPS (port 443). Verify the sending domain
in SES (DKIM, custom MAIL FROM, DMARC) and request production access first.

**IAM user.** Railway has no AWS instance role, so create one IAM user (no console access) with an access key for
"Application running outside AWS", and this policy:

```json
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::xeal-docs-<account>" },
  { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::xeal-docs-<account>/*" },
  { "Effect": "Allow", "Action": "ses:SendRawEmail", "Resource": "arn:aws:ses:<region>:<account>:identity/*" }
]}
```

**Variables** (on the app, and the worker if you run one):

```ini
NODE_ENV=production
APP_URL=https://<app>.up.railway.app            # or the custom domain
BETTER_AUTH_URL=https://<app>.up.railway.app
BETTER_AUTH_SECRET=<openssl rand -base64 32>
DATABASE_URL=${{Postgres.DATABASE_URL}}
TRUSTED_PROXY_HOPS=1
WORKER_MODE=inline                               # or off, with the worker service
MAIL_TRANSPORT=ses
SES_REGION=<region where the domain is verified>
SES_ACCESS_KEY_ID=<IAM user key>
SES_SECRET_ACCESS_KEY=<IAM user secret>
MAIL_FROM=Xeal <sign@yourcompany.com>            # on the SES-verified domain
STORAGE_DRIVER=s3
S3_BUCKET=xeal-docs-<account>
S3_REGION=<bucket region>
S3_ACCESS_KEY_ID=<IAM user key>
S3_SECRET_ACCESS_KEY=<IAM user secret>
SIGNING_P12_BASE64=<base64 -w0 xeal-seal.p12>
SIGNING_P12_PASSPHRASE=<passphrase>
TSA_URL=http://timestamp.digicert.com
SIGNUP_MODE=invite
ADMIN_BOOTSTRAP_EMAIL=you@yourcompany.com
SUPERADMIN_EMAILS=you@yourcompany.com         # every organization, see "Roles and approval"
LEGAL_NAME=Your Company Pvt Ltd                  # shown on /privacy
LEGAL_CONTACT_EMAIL=privacy@yourcompany.com      # privacy requests and grievances; a mailbox you read
LEGAL_ADDRESS=Street, City, PIN, India
GOOGLE_CLIENT_ID=                                # optional, see "Google sign-in" below
GOOGLE_CLIENT_SECRET=
SMS_PROVIDER=none                                # or msg91, see "SMS codes" below
MSG91_AUTH_KEY=
MSG91_TEMPLATE_ID=
```

**SMS codes (optional, MSG91, India).** Signers whose sender added a mobile number can get their one-time code by
text as well as by email. Indian rules (TRAI DLT) require every business SMS to use a registered sender and template,
and approval takes days, so start early:

1. Create an MSG91 account and finish its KYC.
2. On a DLT portal (Jio, Airtel, Vodafone Idea, ...): register your company (entity), a 6-letter sender ID (header)
   and a **Service Implicit** content template with exactly this text:
   `{#var#} is your OTP to sign "{#var#}". It expires in 10 minutes. Do not share it. -Xelements Health`
   The brand at the end must match your registered company (entity) and header: DLT rejects a template that names
   a different brand ("Brand Name is mismatched as per Entity/Header"), which is why it is not signed "-Xeal".
3. In MSG91: add the entity ID and sender ID, then create an SMS template with the same text written as
   `##otp## is your OTP to sign "##title##". It expires in 10 minutes. Do not share it. -Xelements Health`
   and the DLT template ID. Copy MSG91's **template ID** and your **auth key**, and add credit.
4. Set `SMS_PROVIDER=msg91`, `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID`. The app refuses to start if either is missing.
5. Test: put your own mobile number (`+91...`) on a recipient, open the signing link and press **Text me**. If MSG91
   refuses, the signer sees "We could not text your code. Try the email code instead." and the deploy log shows
   MSG91's reason (template mismatch, no credit, wrong key).

The text Xeal sends must match the template exactly; the document title is cut to 30 characters (the DLT limit per
variable). Do not edit the wording in `src/lib/providers/sms.ts` without registering the new text first.

**Google sign-in (optional).** In Google Cloud → Google Auth Platform: Branding (app name, support email, home page
`https://<domain>`, privacy policy `https://<domain>/privacy`, authorized domain), Audience (External, then
**Publish app**), Clients → Web application with JavaScript origin `https://<domain>` and redirect URI
`https://<domain>/api/auth/callback/google`. Copy the client ID and secret (the secret is shown once) into the two
variables. `APP_URL` must be the same domain. Google sign-ups follow `SIGNUP_MODE` like any other sign-up.

**Check:** the deploy log shows `[xeal] Amazon SES API connection verified`, `/api/health` answers `200`, and
Settings → Email → **Send test email** arrives with SPF, DKIM and DMARC passing. After the first signing, the
Certificate of Completion should show the signer's real IP address; if it shows a Railway address, adjust
`TRUSTED_PROXY_HOPS`.
