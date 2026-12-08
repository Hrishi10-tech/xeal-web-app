# Deploying to Lightsail + RDS with GitHub Actions

`.github/workflows/deploy-lightsail.yml` deploys every push to `main` (or a manual run from the Actions tab) to one
Lightsail server, with the database on Amazon RDS:

1. **build check**: builds the app exactly as the server will (the Dockerfile's build stage: `npm ci`, `next build`),
   and checks that [`docker-compose.yml`](docker-compose.yml) here lists the same app settings as
   `docker-compose.prod.yml`. No tests run. A failure stops the deploy.
2. **deploy**: validates `prod.env` (required values; `DATABASE_URL` points at RDS with the certificate checked),
   connects over SSH, uploads the commit to `/opt/xeal/releases/<time>-<sha>`, writes `/opt/xeal/prod.env`, and runs
   [`remote-deploy.sh`](remote-deploy.sh) on the server. That script sets up whatever does not exist yet, then deploys:
   - **fresh server**: installs Docker Engine and Compose, adds swap, sets up container log rotation;
   - **RDS**: downloads Amazon's RDS certificate bundle, checks the server can reach the database, finds the
     certificate that signs it, logs in, and **creates the database if it is missing**;
   - **existing data**: dumps the database to `/var/backups/xeal/pre-deploy-<ts>` before new migrations run;
   - builds the new images while the old containers keep serving, switches `/opt/xeal/current`, starts Caddy
     (automatic HTTPS), the app (which applies migrations, creating every table on the first run) and the worker,
     and waits until the app is healthy. It keeps the last 5 releases.
3. Checks `https://<XEAL_DOMAIN>/api/health` from outside.

## One-time setup

### 1. AWS

| What | How |
|------|-----|
| Lightsail instance | Ubuntu 24.04 LTS, **4 GB RAM / 2 vCPU** or larger (the image build needs it), same region as RDS. |
| Static IP | Lightsail → Networking → Create static IP, attach it to the instance. |
| Firewall | Instance → Networking → IPv4 firewall: TCP 22 (SSH, for GitHub Actions; GitHub's addresses change, so it is open and protected by the key), TCP 80, TCP 443, **UDP 443**. |
| DNS | An `A` record for your hostname pointing at the static IP. |
| VPC peering | Lightsail → Account → Advanced → **Enable VPC peering** for the region. RDS must be in that region's **default VPC**, with **Publicly accessible: No**. |
| RDS security group | Inbound **TCP 5432** from the Lightsail instance's **private IP**`/32` (shown on the instance page). A security-group source does not work for Lightsail. |
| S3 bucket | Private, Block Public Access on, versioning on (DEPLOY.md step 1a). |
| IAM user for the app | Lightsail cannot carry an IAM role, so create an IAM user with an access key and only this policy (replace the bucket name). Add the SES statement only if `MAIL_TRANSPORT=ses`. |

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::YOUR-BUCKET" },
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::YOUR-BUCKET/*" },
    { "Effect": "Allow", "Action": ["ses:SendRawEmail", "ses:SendEmail"], "Resource": "*" }
  ]
}
```

Email: an SMTP relay, or SES. Set up SPF, DKIM and DMARC for `MAIL_FROM`'s domain (DEPLOY.md step 6).

### 2. `prod.env` (goes into the `PROD_ENV` secret)

The same settings as [`prod.env.example`](../../prod.env.example) (DEPLOY.md steps 4 and 5), with three differences:

- **`DATABASE_URL`** replaces `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`:
  ```
  DATABASE_URL=postgresql://USER:PASSWORD@<rds-endpoint>:5432/xeal?sslmode=verify-full&sslrootcert=/etc/xeal/rds/global-bundle.pem
  ```
  Keep the ending exactly: the app checks the database's certificate against Amazon's bundle, which the deploy puts
  at that path. If the password has characters other than letters and digits, URL-encode it:
  `python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=''))" 'the-password'`.
  The database (`xeal` here) is created on the first deploy if it does not exist.
- **`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`** are required (the IAM user above).
- With `MAIL_TRANSPORT=ses`, **`SES_ACCESS_KEY_ID` / `SES_SECRET_ACCESS_KEY`** are required too.

Generate the secrets once and **never change `BETTER_AUTH_SECRET` after launch** (it would sign everyone out and
break pending links):

```bash
openssl rand -base64 32   # BETTER_AUTH_SECRET
```

Without a CA-issued seal certificate yet, generate a self-signed one to start with. It seals and verifies, but PDF
readers show an unknown signer. Replace it later (DEPLOY.md, "Rotate the seal certificate"):

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 1095 -subj "/CN=Xeal Seal/O=Your Company" \
  -addext "keyUsage=digitalSignature,nonRepudiation" -addext "extendedKeyUsage=emailProtection" \
  -keyout seal.key -out seal.crt
openssl pkcs12 -export -inkey seal.key -in seal.crt -out xeal-seal.p12 \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1      # choose the passphrase
base64 -w0 xeal-seal.p12                                          # → SIGNING_P12_BASE64
shred -u seal.key
```

### 3. GitHub

In the repository, go to **Settings → Environments** and create an environment named `production` (add required
reviewers there if every deploy should wait for an approval). Then, under **Settings → Secrets and variables →
Actions**, add:

| Name | Kind | Value |
|------|------|-------|
| `LIGHTSAIL_HOST` | secret | The Lightsail static IP (or a hostname pointing at it). |
| `LIGHTSAIL_SSH_KEY` | secret | The full private key (`.pem`) for the instance, including the BEGIN/END lines. For the default key: Lightsail → Account → SSH keys → download for the region. |
| `PROD_ENV` | secret | The complete contents of your `prod.env`. |
| `LIGHTSAIL_KNOWN_HOSTS` | secret, optional | Pins the server's host key. From your machine: `ssh-keyscan -t ed25519 <static IP>`. Without it, the key seen at deploy time is trusted. |
| `LIGHTSAIL_USER` | variable, optional | SSH user, default `ubuntu`. It needs passwordless `sudo`, as on Lightsail's Ubuntu images. |

### 4. Deploy

Push to `main`, or go to **Actions → Deploy to Lightsail → Run workflow**. The first run takes about 10–15 minutes
(Docker install and the first image build). Then open `https://<XEAL_DOMAIN>` and create the first account with
`ADMIN_BOOTSTRAP_EMAIL` (DEPLOY.md step 8); addresses in `SUPERADMIN_EMAILS` get the Super Admin console once
confirmed.

To change a setting later, edit the `PROD_ENV` secret and re-run the workflow.

## Operating the server

Connect with `ssh ubuntu@<static IP>` (or Lightsail's browser SSH) and run:

| Task | Command |
|------|---------|
| Status | `sudo xc ps` |
| Logs | `sudo xc logs --since 1h app worker` (`caddy` for TLS issues) |
| Restart | `sudo xc restart app worker` |
| Deployed commit | `cat /opt/xeal/current/REVISION` |

`xc` is `docker compose` with the right project, compose file and env file. The deploy installs it.

## Backups

- **RDS automated backups** (the retention period you chose) allow point-in-time restore from the RDS console.
- **Pre-deploy dumps** in `/var/backups/xeal/pre-deploy-<ts>/xeal.dump` (the last 10), taken before every deploy
  that could run migrations. They are on the server's own disk: copy them off if you need them elsewhere.

## Roll back

**The bad release had no migrations** (`prisma/migrations` unchanged). The fastest fix is to revert on `main` and
push. To do it on the server immediately:

```bash
sudo docker tag xeal-prod-app:previous xeal-prod-app:latest
sudo docker tag xeal-prod-worker:previous xeal-prod-worker:latest
sudo ln -sfn "$(ls -1dt /opt/xeal/releases/*/ | sed -n 2p)" /opt/xeal/current   # previous release
sudo xc up -d
```

**The bad release had migrations.** Migrations are forward-only. Roll the code back as above, then restore either
the pre-deploy dump or an RDS point-in-time copy from just before the deploy:

```bash
sudo xc stop app worker
# pg_restore into the same database (drops and recreates the objects in the dump):
sudo docker run --rm -i --network host -v /opt/xeal/rds:/etc/xeal/rds:ro postgres:16-alpine \
  pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" < /var/backups/xeal/pre-deploy-<ts>/xeal.dump
sudo xc start app worker
```

(Use the `DATABASE_URL` from `/opt/xeal/prod.env`, and a `postgres:<major>-alpine` image matching the RDS version.)

## When the database cannot be reached

The deploy stops before changing anything and says which check failed:

| Message | Fix |
|---------|-----|
| `cannot reach <host>:5432` | VPC peering is off, the RDS security group does not allow the Lightsail **private** IP on 5432, or RDS is publicly accessible (its name then resolves to a public address). |
| `could not log in` | Wrong user or password in `DATABASE_URL`, or a password with special characters that is not URL-encoded. |
| `could not create database` | The user lacks `CREATEDB`; create it yourself (`CREATE DATABASE xeal;`). |
| Warning: `no single certificate ... verified` | The app still checks the certificate; only the migration step connects without checking it. Report it: it means RDS changed how it presents its certificate. |
