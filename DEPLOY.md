# Deploying Xeal on a fresh Ubuntu server

This runbook takes a new Ubuntu 24.04 LTS server to a running Xeal at `https://sign.example.com`, using
`docker-compose.prod.yml`: Caddy for TLS, the app (web), a separate worker, Postgres and MinIO. Replace
`sign.example.com`, `example.com` and the e-mail addresses with your own throughout.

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

Only Caddy publishes ports (80 and 443). Postgres and MinIO are reachable only on the compose network.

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
| `MAIL_FROM` | `Xeal <sign@example.com>`, on a domain you authenticate in step 6. |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `openssl rand -hex 12` / `openssl rand -hex 24`. These become MinIO's root credentials. Keep them hex: the backup commands put them in a URL. |
| `SIGNING_P12_BASE64` / `SIGNING_P12_PASSPHRASE` | The contents of `xeal-seal.p12.b64` / its passphrase. |
| `TSA_URL` | Optional RFC 3161 timestamp URL (your CA's, or e.g. `http://timestamp.digicert.com`). |
| `SIGNUP_MODE` | Leave `invite`. Use `domains` with `SIGNUP_ALLOWED_DOMAINS=example.com` to let colleagues self-register. |
| `ADMIN_BOOTSTRAP_EMAIL` | The first administrator's address, e.g. `it@example.com` (step 8). |
| `STORAGE_URL_MODE` | Leave unset (`proxy`): browsers fetch files through the app, and MinIO is never exposed. |
| `MAIL_MAX_ATTACHMENT_MB` | `8`. Larger sealed PDFs are emailed as a download link. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional. The redirect URI is `https://sign.example.com/api/auth/callback/google`. |

To use AWS S3 or Cloudflare R2 instead of the bundled MinIO, set `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION` and
`S3_FORCE_PATH_STYLE=false`, and remove the `objectstore` service and its `depends_on` entries.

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
4. Settings → Workspace: rename the workspace. Under **Invitations**, invite colleagues as Admin or Member.
   Invitations last 7 days and can be resent or revoked.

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

Back up the database first, then the object store. Every stored file is written *before* the database row that
references it, and files are never modified, so this order guarantees every file the dump refers to is in the
copy. Back up `prod.env` and `xeal-seal.p12` once, offline (a password manager or vault): without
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
S3KEY=$(envval S3_ACCESS_KEY_ID); S3SECRET=$(envval S3_SECRET_ACCESS_KEY); BUCKET=$(envval S3_BUCKET); BUCKET=${BUCKET:-xeal}
TS=$(date -u +%Y%m%dT%H%M%SZ); DEST=/var/backups/xeal/$TS; mkdir -p "$DEST"
C="docker compose -f /opt/xeal/docker-compose.prod.yml --env-file $ENVF"
# 1. Postgres (custom format; includes the audit trail, the delivery log and the job queue)
$C exec -T postgres pg_dump -U "$PGUSER" -Fc "$PGDB" > "$DEST/xeal.dump"
# 2. Object store, mirrored as plain files with the MinIO client on the compose network
docker run --rm --network xeal-prod_default -v "$DEST:/backup" \
  -e MC_HOST_src="http://$S3KEY:$S3SECRET@objectstore:9000" \
  minio/mc mirror --quiet "src/$BUCKET" /backup/objects
sha256sum "$DEST/xeal.dump" > "$DEST/SHA256SUMS"
find /var/backups/xeal -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +   # keep 14 days locally
EOF
sudo chmod 700 /usr/local/sbin/xeal-backup
sudo /usr/local/sbin/xeal-backup && sudo ls -la /var/backups/xeal/
( sudo crontab -l 2>/dev/null; echo "23 2 * * * /usr/local/sbin/xeal-backup >> /var/log/xeal-backup.log 2>&1" ) | sudo crontab -
```

Copy `/var/backups/xeal` off the server every day (for example `rclone sync` or `restic` to another provider).
A backup on the same disk is not a backup.

**Check:** `sudo pg_restore --list /var/backups/xeal/<ts>/xeal.dump | head` lists tables (install
`postgresql-client` for `pg_restore` on the host), and `sudo ls /var/backups/xeal/<ts>/objects` shows
`originals/` and `sealed/`.

## 11. Restore

Restore into a stopped stack. Use the same `prod.env` that the backup came from: same `BETTER_AUTH_SECRET` and
same bucket name.

```bash
cd /opt/xeal
B=/var/backups/xeal/<timestamp>
envval() { sed -n "s/^$1=//p" /opt/xeal/prod.env | tail -1; }   # prod.env is not a shell script; never source it
PGUSER=$(envval POSTGRES_USER); PGDB=$(envval POSTGRES_DB); PGDB=${PGDB:-xeal}
S3KEY=$(envval S3_ACCESS_KEY_ID); S3SECRET=$(envval S3_SECRET_ACCESS_KEY); BUCKET=$(envval S3_BUCKET); BUCKET=${BUCKET:-xeal}
sudo sha256sum -c "$B/SHA256SUMS" --ignore-missing    # the dump is intact
xc stop app worker
# Database: recreate empty, then restore. Data is loaded before the append-only audit triggers are recreated.
xc exec -T postgres dropdb -U "$PGUSER" --if-exists "$PGDB"
xc exec -T postgres createdb -U "$PGUSER" "$PGDB"
sudo cat "$B/xeal.dump" | xc exec -T postgres pg_restore -U "$PGUSER" --no-owner -d "$PGDB"
# Objects
sudo docker run --rm --network xeal-prod_default -v "$B:/backup:ro" --entrypoint sh \
  -e MC_HOST_dst="http://$S3KEY:$S3SECRET@objectstore:9000" \
  minio/mc -c "mc mb --ignore-existing dst/$BUCKET && mc mirror --overwrite /backup/objects dst/$BUCKET"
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
| Disk used by documents | `docker system df -v \| grep objectdata` |
| Rotate the seal certificate | Put the new P12 in `SIGNING_P12_BASE64` / `SIGNING_P12_PASSPHRASE`, add the *old* certificate's fingerprint (step 4) to `SEAL_TRUSTED_FINGERPRINTS`, then `xc up -d`. Envelopes keep the fingerprint they were sealed with. |
| OS updates | `sudo apt-get update && sudo apt-get -y upgrade`, then reboot. Containers restart on their own (`restart: unless-stopped`). |
