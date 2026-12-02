#!/usr/bin/env bash
# Production-like E2E run. Runs the full Playwright suite against:
#   - `next build` + `next start` with NODE_ENV=production and the boot guard untouched (no dev switch set,
#     no .env file loaded, https APP_URL, non-loopback SMTP host, a real-domain MAIL_FROM, a fresh P12)
#   - STORAGE_DRIVER=s3 against a local S3-compatible server, reached as objectstore:9000
#   - a separate worker process (`tsx src/worker-main.ts`, as the image runs it); the web runs WORKER_MODE=off
#   - SMTP to Mailpit, reached as smtp.xeal.internal:1025 (a non-loopback address)
#   - a TLS front (scripts/e2e/tls-front.mjs) standing in for Caddy, TRUSTED_PROXY_HOPS=1
# Plus two extra web servers on the same build for the sign-up mode checks: invite mode (same database), and
# bootstrap (an empty database).
#
# Prerequisites (not installed by this script): Postgres on localhost:5432 (user postgres/postgres),
# Mailpit with --enable-chaos (SMTP :1025 on all interfaces, API on localhost:8025), an S3-compatible
# server on :9000 on all interfaces (we use `moto_server -H 0.0.0.0 -p 9000`; MinIO works the same), openssl.
# Run as root (it adds three /etc/hosts entries). Exit code is Playwright's.
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
RUN=$(mktemp -d /tmp/xeal-prod-run.XXXXXX)
LOG="$RUN/logs"; mkdir -p "$LOG"
PIDS=()

HOST_IP=$(hostname -I | tr ' ' '\n' | grep -v '^127\.' | grep -v '^172\.17\.' | head -1)
[ -n "$HOST_IP" ] || { echo "no non-loopback address found" >&2; exit 2; }
for name in xeal.test smtp.xeal.internal objectstore; do
  grep -qE "[[:space:]]$name\$" /etc/hosts || echo "$HOST_IP $name" >> /etc/hosts
done

# Harness hostnames must never go through an outbound HTTP proxy that the host environment may configure.
for v in NO_PROXY no_proxy GLOBAL_AGENT_NO_PROXY; do
  export "$v=${!v:+${!v},}xeal.test,.xeal.internal,smtp.xeal.internal,objectstore,$HOST_IP"
done

cleanup() {
  # Every service runs in its own process group (setsid), so npx -> tsx -> node all go down together.
  for p in "${PIDS[@]:-}"; do kill -TERM -- "-$p" 2>/dev/null || true; done
  sleep 1
  for p in "${PIDS[@]:-}"; do kill -KILL -- "-$p" 2>/dev/null || true; done
  for port in 3100 3101 3102 8443 8444 8445; do fuser -k "$port/tcp" 2>/dev/null || true; done
  [ -f "$RUN/env.hold" ] && mv "$RUN/env.hold" "$ROOT/.env"
  echo "logs: $LOG"
}
trap cleanup EXIT

for port in 3100 3101 3102 8443 8444 8445; do
  if (exec 3<>/dev/tcp/127.0.0.1/$port) 2>/dev/null; then echo "port $port is busy; stop the previous run first" >&2; exit 2; fi
done

# A leftover worker from an earlier run would compete for jobs in the recreated database with stale settings.
if pgrep -f "src/worker-main.ts" > /dev/null; then echo "a worker (src/worker-main.ts) is already running; stop it first" >&2; exit 2; fi

# A production server must not read the developer's .env. Next loads .env in every mode, so park it.
[ -f .env ] && mv .env "$RUN/env.hold"

PG=postgresql://postgres:postgres@localhost:5432
MAIN_DB=xeal_prod_e2e
BOOT_DB=xeal_prod_e2e_boot
for db in $MAIN_DB $BOOT_DB; do
  psql "$PG/postgres" -qc "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db" >/dev/null
done

# Seal certificate: a fresh self-signed P12 (not the dev cert; ALLOW_DEV_CERT stays unset).
openssl req -x509 -newkey rsa:2048 -sha256 -days 30 -nodes -subj "/CN=Xeal E2E Seal/O=Xeal E2E" \
  -keyout "$RUN/seal.key" -out "$RUN/seal.crt" 2>/dev/null
P12_PASS=$(openssl rand -hex 16)
openssl pkcs12 -export -inkey "$RUN/seal.key" -in "$RUN/seal.crt" -out "$RUN/seal.p12" -passout "pass:$P12_PASS" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 2>/dev/null
# TLS certificate for the front
openssl req -x509 -newkey rsa:2048 -sha256 -days 30 -nodes -subj "/CN=xeal.test" -addext "subjectAltName=DNS:xeal.test" \
  -keyout "$RUN/tls.key" -out "$RUN/tls.crt" 2>/dev/null

export NODE_ENV=production
export BETTER_AUTH_SECRET=$(openssl rand -base64 32)
export SMTP_HOST=smtp.xeal.internal SMTP_PORT=1025 SMTP_SECURE=false SMTP_USER= SMTP_PASS=
export MAIL_FROM="Xeal E2E <no-reply@xeal.test>"
export STORAGE_DRIVER=s3 STORAGE_URL_MODE=proxy
export S3_ENDPOINT=http://objectstore:9000 S3_REGION=us-east-1 S3_BUCKET="xeal-$(date +%s)"
export S3_ACCESS_KEY_ID=e2e-access S3_SECRET_ACCESS_KEY=e2e-secret-key S3_FORCE_PATH_STYLE=true
export SIGNING_P12_PATH= SIGNING_P12_BASE64=$(base64 -w0 "$RUN/seal.p12") SIGNING_P12_PASSPHRASE=$P12_PASS
export TRUSTED_PROXY_HOPS=1
# Ordinary production settings, chosen so the SMTP-failure test finishes in seconds (not dev switches)
export EMAIL_MAX_ATTEMPTS=2 EMAIL_RETRY_BASE_SECONDS=2
# Dev switches explicitly unset; the boot guard refuses to start if any is set
unset ALLOW_DEV_CERT SEED_DEMO E2E_RELAXED_RATE_LIMITS WEBHOOK_ALLOW_PRIVATE

export DATABASE_URL=$PG/$MAIN_DB
npx prisma migrate deploy > "$LOG/migrate.log" 2>&1
DATABASE_URL=$PG/$BOOT_DB npx prisma migrate deploy >> "$LOG/migrate.log" 2>&1

if [ "${SKIP_BUILD:-}" = "1" ] && [ -f .next/BUILD_ID ]; then
  echo "[prod-run] reusing the existing production build (.next/BUILD_ID $(cat .next/BUILD_ID))"
else
  echo "[prod-run] building"
  APP_URL=https://xeal.test:8443 npm run build > "$LOG/build.log" 2>&1
fi

start_web() { # port app_url log, extra env via the environment of the caller
  PORT=$1 APP_URL=$2 WORKER_MODE=off setsid npx next start -p "$1" > "$LOG/$3.log" 2>&1 &
  PIDS+=($!)
}
SIGNUP_MODE=domains SIGNUP_ALLOWED_DOMAINS=e2e.xeal.test start_web 3100 https://xeal.test:8443 web
SIGNUP_MODE=invite start_web 3101 https://xeal.test:8444 web-invite
DATABASE_URL=$PG/$BOOT_DB SIGNUP_MODE=invite ADMIN_BOOTSTRAP_EMAIL=boot-admin@e2e.xeal.test start_web 3102 https://xeal.test:8445 web-bootstrap
APP_URL=https://xeal.test:8443 SIGNUP_MODE=domains SIGNUP_ALLOWED_DOMAINS=e2e.xeal.test setsid npx tsx src/worker-main.ts > "$LOG/worker.log" 2>&1 &
PIDS+=($!)
setsid node scripts/e2e/tls-front.mjs "$RUN/tls.crt" "$RUN/tls.key" 8443:3100 8444:3101 8445:3102 > "$LOG/tls-front.log" 2>&1 &
PIDS+=($!)

echo "[prod-run] waiting for /api/health (db, smtp, worker heartbeat)"
for i in $(seq 1 90); do
  # /api/health answers 200 only when db, smtp and the worker heartbeat are all ok (503 otherwise)
  if curl -fsk https://xeal.test:8443/api/health > /dev/null; then break; fi
  sleep 2
  [ "$i" = 90 ] && { echo "health never went green"; curl -sk https://xeal.test:8443/api/health; tail -30 "$LOG/web.log" "$LOG/worker.log"; exit 1; }
done
curl -sk https://xeal.test:8443/api/health > "$LOG/health.json"; cat "$LOG/health.json"; echo

set +e
E2E_BASE_URL=https://xeal.test:8443 E2E_INVITE_BASE=https://xeal.test:8444 E2E_BOOTSTRAP_BASE=https://xeal.test:8445 \
  E2E_BOOTSTRAP_EMAIL=boot-admin@e2e.xeal.test E2E_PRODUCTION=1 DATABASE_URL=$PG/$MAIN_DB \
  NODE_EXTRA_CA_CERTS="$RUN/tls.crt" \
  npx playwright test --trace off "$@" 2>&1 | tee "$LOG/playwright.log"
CODE=${PIPESTATUS[0]}
set -e
# Exactly one worker served this run (a stray worker would show up as a second heartbeat id)
echo "[prod-run] worker heartbeats in $MAIN_DB: $(psql "$PG/$MAIN_DB" -tAc 'SELECT count(*) FROM "WorkerHeartbeat"')"
echo "[prod-run] playwright exit $CODE"
exit "$CODE"
