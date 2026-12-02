#!/bin/sh
# Xeal container entrypoint.
#   web    → run migrations, then the Next.js server (with the inline worker unless WORKER_MODE=off)
#   worker → standalone background worker
#   seed   → load the demo workspace
set -e

if [ -z "$SIGNING_P12_BASE64" ] && [ -n "$SIGNING_P12_PATH" ] && [ ! -f "$SIGNING_P12_PATH" ]; then
  if [ "$ALLOW_DEV_CERT" = "1" ]; then
    echo "[xeal] no signing certificate at $SIGNING_P12_PATH; generating a self-signed DEVELOPMENT certificate"
    node scripts/gen-dev-cert.mjs "$SIGNING_P12_PATH"
  else
    echo "[xeal] FATAL: signing certificate not found at $SIGNING_P12_PATH (set SIGNING_P12_BASE64, mount a .p12, or ALLOW_DEV_CERT=1 for dev)" >&2
    exit 1
  fi
fi

case "${1:-web}" in
  web)
    npx prisma migrate deploy
    if [ "$SEED_DEMO" = "1" ]; then npx tsx prisma/seed.ts || true; fi
    exec npx next start -p "${PORT:-3000}" -H "${HOSTNAME:-0.0.0.0}"
    ;;
  worker)
    exec npx tsx src/worker-main.ts
    ;;
  seed)
    exec npx tsx prisma/seed.ts
    ;;
  *)
    exec "$@"
    ;;
esac
