import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "off",
    screenshot: "only-on-failure",
    // The production-like run fronts the app with a self-signed TLS proxy (scripts/e2e-prod.sh).
    ignoreHTTPSErrors: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run dev",
        url: BASE_URL,
        reuseExistingServer: true,
        timeout: 120_000,
        env: {
          E2E_RELAXED_RATE_LIMITS: "1",
          EMAIL_MAX_ATTEMPTS: "2",
          EMAIL_RETRY_BASE_SECONDS: "2",
          WEBHOOK_ALLOW_PRIVATE: "1",
          SIGNUP_MODE: "domains",
          SIGNUP_ALLOWED_DOMAINS: "e2e.xeal.test",
        },
      },
});
