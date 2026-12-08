#!/usr/bin/env bash
# Runs ON the Lightsail server, as root, for every deploy (called by .github/workflows/deploy-lightsail.yml).
#   remote-deploy.sh <release-dir>
# The workflow has already unpacked the commit into <release-dir> (under /opt/xeal/releases) and written
# /opt/xeal/prod.env. This script sets up whatever does not exist yet and deploys:
#   1. a fresh Ubuntu server: Docker Engine + Compose, log rotation, swap, the `xc` shortcut   (first run only)
#   2. validates the compose config with the new release
#   3. RDS: Amazon's CA bundle, the CA that signs this database, connection check, the database itself if missing
#   4. dumps the database before the new code runs its migrations (when the app's tables exist)
#   5. builds the new images while the old containers keep serving
#   6. switches /opt/xeal/current to the new release and starts the containers (migrations run on app start)
#   7. waits until the app reports healthy, then prunes old releases
# It is idempotent: re-running it with the same release is safe.
set -euo pipefail

APP_ROOT=/opt/xeal
ENV_FILE="$APP_ROOT/prod.env"
COMPOSE_REL=deploy/lightsail/docker-compose.yml
PROJECT=xeal-prod
RDS_DIR="$APP_ROOT/rds"                 # mounted into the containers at /etc/xeal/rds
RDS_BUNDLE_URL=https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
REL="${1:?usage: remote-deploy.sh <release-dir>}"
KEEP_RELEASES=5
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-600}

log() { printf '\n[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
warn() { printf '\n[deploy] WARNING: %s\n' "$*" >&2; }
die() { printf '\n[deploy] ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"
[ -f "$REL/$COMPOSE_REL" ] || die "$REL has no $COMPOSE_REL"
[ -s "$ENV_FILE" ] || die "$ENV_FILE is missing or empty"
case "$(realpath "$REL")" in "$APP_ROOT"/releases/*) ;; *) die "release must be under $APP_ROOT/releases" ;; esac

# ---------------------------------------------------------------- 1. one-time server preparation
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  log "Installing Docker Engine and the Compose plugin"
  . /etc/os-release
  [ "${ID:-}" = "ubuntu" ] || die "automatic Docker install supports Ubuntu only (found ${ID:-unknown}); install Docker yourself"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -yq ca-certificates curl openssl
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
    > /etc/apt/sources.list.d/docker.list
  # Rotate container logs so they cannot fill the disk.
  mkdir -p /etc/docker
  [ -f /etc/docker/daemon.json ] || cat > /etc/docker/daemon.json <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }
EOF
  apt-get update -q
  apt-get install -yq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi
for tool in curl openssl; do command -v "$tool" >/dev/null 2>&1 || { apt-get update -q && apt-get install -yq "$tool"; }; done

# The production image build (Next.js + LibreOffice layer) needs more than 4 GB at peak: add swap once.
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  log "Adding a 4 GB swap file"
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Operator shortcut: `sudo xc ps`, `sudo xc logs -f app`, ...
cat > /usr/local/bin/xc <<EOF
#!/bin/sh
exec docker compose -p $PROJECT -f $APP_ROOT/current/$COMPOSE_REL --env-file $ENV_FILE "\$@"
EOF
chmod 755 /usr/local/bin/xc

chmod 600 "$ENV_FILE"
compose_new() { docker compose -p "$PROJECT" -f "$REL/$COMPOSE_REL" --env-file "$ENV_FILE" "$@"; }
compose_cur() { docker compose -p "$PROJECT" -f "$APP_ROOT/current/$COMPOSE_REL" --env-file "$ENV_FILE" "$@"; }

# ---------------------------------------------------------------- 2. validate
log "Validating compose configuration"
compose_new config -q || die "docker compose config failed: a required prod.env value is missing (see message above)"

# ---------------------------------------------------------------- 3. RDS
DATABASE_URL=$(sed -n 's/^DATABASE_URL=//p' "$ENV_FILE" | tail -1)
DATABASE_URL=${DATABASE_URL%\"}; DATABASE_URL=${DATABASE_URL#\"}; DATABASE_URL=${DATABASE_URL%\'}; DATABASE_URL=${DATABASE_URL#\'}
[ -n "$DATABASE_URL" ] || die "DATABASE_URL is not set in prod.env"
rest=${DATABASE_URL#*://}; rest=${rest##*@}
hostport=${rest%%/*}; DB_HOST=${hostport%%:*}; DB_PORT=${hostport##*:}; [ "$DB_PORT" = "$hostport" ] && DB_PORT=5432
dbpart=${rest#*/}; DB_NAME=${dbpart%%\?*}
[ -n "$DB_HOST" ] && [ -n "$DB_NAME" ] && [ "$DB_NAME" != "$rest" ] || die "could not read host and database name from DATABASE_URL"
# The same URL, on the always-present "postgres" database (to create the app's database if it is missing).
ADMIN_URL=$(printf '%s' "$DATABASE_URL" | sed -E "s#^([a-z]+://[^/]+)/[^?]*#\1/postgres#")
case "$DATABASE_URL" in
  *sslrootcert=/etc/xeal/rds/global-bundle.pem*) ;;
  *) warn "DATABASE_URL does not use sslrootcert=/etc/xeal/rds/global-bundle.pem, so the database certificate is not checked as documented (deploy/lightsail/README.md)" ;;
esac

install -d -m 755 "$RDS_DIR"
if [ ! -s "$RDS_DIR/global-bundle.pem" ] || [ -n "$(find "$RDS_DIR/global-bundle.pem" -mtime +30 2>/dev/null)" ]; then
  log "Downloading Amazon's RDS certificate bundle"
  curl -fsSL --retry 3 "$RDS_BUNDLE_URL" -o "$RDS_DIR/global-bundle.pem.new" || die "could not download $RDS_BUNDLE_URL"
  grep -q 'BEGIN CERTIFICATE' "$RDS_DIR/global-bundle.pem.new" || die "the downloaded RDS bundle is not a certificate file"
  mv -f "$RDS_DIR/global-bundle.pem.new" "$RDS_DIR/global-bundle.pem"
fi
chmod 644 "$RDS_DIR/global-bundle.pem"

# Prisma's migration engine trusts only the first certificate of a file, so give it the one CA (out of the bundle)
# that actually verifies this server, found by trying each in turn against the live database (hostname included).
find_signing_ca() { # <host> <port> <bundle> <out>
  local host=$1 port=$2 bundle=$3 out=$4 dir c
  dir=$(mktemp -d)
  awk -v d="$dir" '/-----BEGIN CERTIFICATE-----/{n++; f=sprintf("%s/c%04d.pem", d, n)} n{print > f} /-----END CERTIFICATE-----/{close(f)}' "$bundle"
  for c in "$dir"/c*.pem; do
    if timeout 10 openssl s_client -starttls postgres -connect "$host:$port" -servername "$host" -verify_hostname "$host" \
        -verify_return_error -CAfile "$c" </dev/null >/dev/null 2>&1; then
      cp "$c" "$out"; rm -rf "$dir"; return 0
    fi
  done
  rm -rf "$dir"; return 1
}
log "Checking the network path to $DB_HOST:$DB_PORT"
timeout 10 bash -c "exec 3<>/dev/tcp/$DB_HOST/$DB_PORT" 2>/dev/null \
  || die "cannot reach $DB_HOST:$DB_PORT. Check: Lightsail → Account → Advanced → VPC peering is on for this region; the RDS security group allows TCP 5432 from this server's private IP ($(hostname -I 2>/dev/null | awk '{print $1}')/32); RDS 'Publicly accessible' is No."
if find_signing_ca "$DB_HOST" "$DB_PORT" "$RDS_DIR/global-bundle.pem" "$RDS_DIR/migrate-ca.pem.new"; then
  mv -f "$RDS_DIR/migrate-ca.pem.new" "$RDS_DIR/migrate-ca.pem"
  log "Database certificate verified: $(openssl x509 -in "$RDS_DIR/migrate-ca.pem" -noout -subject | sed 's/^subject=//')"
else
  rm -f "$RDS_DIR/migrate-ca.pem.new"; : > "$RDS_DIR/migrate-ca.pem"
  warn "no single certificate in Amazon's bundle verified $DB_HOST on its own; migrations will connect encrypted but without checking the certificate (the app itself still checks it against the full bundle)"
fi
chmod 644 "$RDS_DIR/migrate-ca.pem"

# psql / pg_dump in a throwaway container, with the CA files at the same path the app sees.
pg() { local image=$1; shift; docker run --rm -i --network host -v "$RDS_DIR:/etc/xeal/rds:ro" "$image" "$@"; }
log "Connecting to the database server"
SERVER_VERSION=$(pg postgres:16-alpine psql "$ADMIN_URL" -X -tAc "SHOW server_version_num" 2>/tmp/xeal-psql.err) \
  || { cat /tmp/xeal-psql.err >&2; die "could not log in to $DB_HOST (message above). Wrong user or password? A password with special characters must be URL-encoded in DATABASE_URL."; }
PG_MAJOR=$(( SERVER_VERSION / 10000 ))
log "Connected: PostgreSQL $PG_MAJOR on $DB_HOST"

if [ "$(pg postgres:16-alpine psql "$ADMIN_URL" -X -tAc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME//\'/\'\'}'")" != "1" ]; then
  log "Creating database \"$DB_NAME\" (first deploy)"
  pg postgres:16-alpine psql "$ADMIN_URL" -X -v ON_ERROR_STOP=1 -qc "CREATE DATABASE \"${DB_NAME//\"/\"\"}\"" \
    || die "could not create database \"$DB_NAME\". Create it yourself (CREATE DATABASE $DB_NAME;) or give the user CREATEDB."
fi

# ---------------------------------------------------------------- 4. pre-deploy database dump
# Migrations are forward-only (DEPLOY.md step 12): this dump is the restore point if the release must be rolled back.
# RDS also keeps its own automated backups (point-in-time restore) for the retention period you chose.
if [ "$(pg postgres:16-alpine psql "$DATABASE_URL" -X -tAc "SELECT to_regclass('public._prisma_migrations') IS NOT NULL")" = "t" ]; then
  TS=$(date -u +%Y%m%dT%H%M%SZ)
  DEST=/var/backups/xeal/pre-deploy-$TS
  log "Dumping the database to $DEST"
  mkdir -p "$DEST" && chmod 700 /var/backups/xeal "$DEST"
  # pg_dump must be at least the server's major version.
  pg "postgres:${PG_MAJOR}-alpine" pg_dump -Fc "$DATABASE_URL" > "$DEST/xeal.dump" \
    || die "pre-deploy database dump failed; nothing was changed"
  (cd "$DEST" && sha256sum xeal.dump > SHA256SUMS)
  # Keep the 10 most recent pre-deploy dumps.
  ls -1dt /var/backups/xeal/pre-deploy-* 2>/dev/null | tail -n +11 | xargs -r rm -rf
else
  log "Empty database: the app creates its tables when it starts"
fi

# ---------------------------------------------------------------- 5. build while the old version keeps serving
log "Pulling base images and building the release (this takes several minutes)"
compose_new pull --quiet --ignore-buildable caddy
# Keep the running images under :previous for a quick manual rollback.
for svc in app worker; do
  docker image inspect "$PROJECT-$svc:latest" >/dev/null 2>&1 && docker tag "$PROJECT-$svc:latest" "$PROJECT-$svc:previous"
done
compose_new build --pull app worker

# ---------------------------------------------------------------- 6. switch and start
log "Switching $APP_ROOT/current to $REL"
ln -sfn "$REL" "$APP_ROOT/current.tmp" && mv -Tf "$APP_ROOT/current.tmp" "$APP_ROOT/current"
compose_cur up -d --remove-orphans
# Docker resolves the `current` symlink when it creates the Caddy container, so a changed Caddyfile only takes
# effect when Caddy is recreated.
CADDY_SUM=$(sha256sum "$REL/docker/Caddyfile" | cut -d' ' -f1)
if [ "$CADDY_SUM" != "$(cat "$APP_ROOT/.caddyfile.sha256" 2>/dev/null || true)" ]; then
  log "Caddyfile changed: recreating caddy"
  compose_cur up -d --force-recreate --no-deps caddy
  echo "$CADDY_SUM" > "$APP_ROOT/.caddyfile.sha256"
fi

# ---------------------------------------------------------------- 7. wait for health
# The image's HEALTHCHECK calls /api/health, which needs the database and a worker heartbeat.
log "Waiting up to ${HEALTH_TIMEOUT}s for the app to report healthy"
deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
status=unknown
while [ "$(date +%s)" -lt "$deadline" ]; do
  cid=$(compose_cur ps -q app || true)
  status=$( [ -n "$cid" ] && docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || echo missing)
  [ "$status" = "healthy" ] && break
  sleep 10
done
if [ "$status" != "healthy" ]; then
  compose_cur ps || true
  echo "---- app / worker logs (last 120 lines) ----"
  compose_cur logs --no-color --tail 120 app worker || true
  die "app did not become healthy (last status: $status). The previous images are tagged :previous; see deploy/lightsail/README.md (Roll back)."
fi
compose_cur ps
log "App is healthy"

# ---------------------------------------------------------------- cleanup
ls -1dt "$APP_ROOT"/releases/*/ 2>/dev/null | tail -n +$((KEEP_RELEASES + 1)) | while read -r old; do
  [ "$(realpath "$old")" = "$(realpath "$APP_ROOT/current")" ] || rm -rf "$old"
done
docker image prune -f >/dev/null
docker builder prune -f --filter until=168h >/dev/null || true
log "Deploy finished: $(basename "$REL")"
