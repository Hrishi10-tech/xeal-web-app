#!/usr/bin/env node
/**
 * Test harness only: a minimal TLS-terminating reverse proxy standing in for Caddy in the production-like
 * E2E run (scripts/e2e/prod-run.sh). Usage: tls-front.mjs <cert.pem> <key.pem> <listenPort>:<targetPort> ...
 *
 * Like Caddy with no trusted upstream proxies, it *replaces* X-Forwarded-For with the client address it saw,
 * and sets X-Forwarded-Proto/Host. Each TCP connection is given its own address from 198.18.0.0/15
 * (RFC 2544 benchmarking space), so separate browser contexts look like separate clients. The app's rate
 * limits stay fully in force; the suite simply looks like many users rather than one user making thousands
 * of requests. Not part of the product.
 */
import https from "node:https";
import http from "node:http";
import { readFileSync } from "node:fs";

const [certPath, keyPath, ...maps] = process.argv.slice(2);
if (!certPath || !keyPath || maps.length === 0) {
  console.error("usage: tls-front.mjs cert.pem key.pem listen:target [listen:target ...]");
  process.exit(2);
}
const tls = { cert: readFileSync(certPath), key: readFileSync(keyPath) };
let counter = 0;
const nextClientIp = () => {
  counter = (counter + 1) % 131000;
  return `198.${18 + (counter >> 16)}.${(counter >> 8) & 255}.${counter & 255 || 1}`;
};

for (const m of maps) {
  const [listen, target] = m.split(":").map(Number);
  const server = https.createServer(tls, (req, res) => {
    const socket = req.socket;
    socket.__clientIp ??= nextClientIp();
    const headers = { ...req.headers };
    headers["x-forwarded-for"] = socket.__clientIp;
    headers["x-forwarded-proto"] = "https";
    headers["x-forwarded-host"] = req.headers.host ?? "";
    const up = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, (ur) => {
      res.writeHead(ur.statusCode ?? 502, ur.headers);
      ur.pipe(res);
    });
    up.on("error", (err) => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end(`upstream error: ${err.message}`);
    });
    req.pipe(up);
  });
  server.keepAliveTimeout = 65_000;
  server.listen(listen, "0.0.0.0", () => console.log(`[tls-front] https://0.0.0.0:${listen} -> http://127.0.0.1:${target}`));
}
