import { test, expect, devices, type Browser } from "@playwright/test";
import { BASE, uid, signUpVerified } from "./helpers";
import { waitForMail } from "./mailpit";

/**
 * SIGNUP_MODE. The main server runs in `domains` mode with SIGNUP_ALLOWED_DOMAINS=e2e.xeal.test (see
 * playwright.config.ts and scripts/e2e-prod.sh), so every other spec exercises the allowed path.
 * The invite-mode and bootstrap checks need their own servers; they run when E2E_INVITE_BASE and
 * E2E_BOOTSTRAP_BASE are set (the production-like run starts them) and are skipped otherwise.
 */
const INVITE_BASE = process.env.E2E_INVITE_BASE;
const BOOTSTRAP_BASE = process.env.E2E_BOOTSTRAP_BASE;

const post = (base: string) => ({ headers: { Origin: base } });

async function inviteOutsider(browser: Browser, invitee: string) {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Ina Admin", email: `inviter-${id}@e2e.xeal.test`, password: "inviter-password-1" });
  const res = await ctx.request.post(`${BASE}/api/org/invitations`, { data: { email: invitee, role: "MEMBER" }, ...post(BASE) });
  expect(res.status()).toBe(202);
  const mail = await waitForMail(invitee, /invited you to/);
  await ctx.close();
  return mail.Text.match(/\/invite\/([A-Za-z0-9_-]+)/)![1];
}

for (const v of ["desktop", "phone"] as const) {
  test(`domains mode: outsiders are refused server-side, the form says which domains, invitations still work (${v})`, async ({ browser }) => {
    const id = uid();
    const ctx = await browser.newContext(v === "phone" ? { ...devices["Pixel 7"] } : {});
    const outsider = `outsider-${id}@elsewhere.test`;

    // Server-side: the API refuses an address outside the allowed domains
    const refused = await ctx.request.post(`${BASE}/api/auth/sign-up/email`, { data: { name: "Out Sider", email: outsider, password: "outsider-password-1" }, ...post(BASE) });
    expect(refused.status()).toBe(403);
    expect(await refused.text()).toContain("@e2e.xeal.test");

    // UI: the form is shown with the rule, and a refused attempt explains itself
    const page = await ctx.newPage();
    await page.goto("/signup");
    await expect(page.getByTestId("signup-note")).toContainText("@e2e.xeal.test");
    await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Full name").fill("Out Sider");
    await page.getByLabel("Work email").fill(outsider);
    await page.getByLabel("Password").fill("outsider-password-1");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/limited to @e2e\.xeal\.test/)).toBeVisible();
    await expect(page).toHaveURL(/\/signup/);

    // An invitation opens sign-up for exactly the invited address
    const token = await inviteOutsider(browser, outsider);
    await page.goto(`/signup?next=${encodeURIComponent(`/invite/${token}`)}`);
    await expect(page.getByTestId("signup-note")).toContainText("You were invited");
    await expect(page.getByLabel("Work email")).toHaveValue(outsider);
    await expect(page.getByLabel("Work email")).toHaveAttribute("readonly", "");
    const ok = await ctx.request.post(`${BASE}/api/auth/sign-up/email`, { data: { name: "Out Sider", email: outsider, password: "outsider-password-1" }, ...post(BASE) });
    expect(ok.status()).toBe(200);
    await ctx.close();
  });
}

test.describe("invite mode", () => {
  test.skip(!INVITE_BASE, "needs a server with SIGNUP_MODE=invite (E2E_INVITE_BASE); the production-like run starts one");

  for (const v of ["desktop", "phone"] as const) {
    test(`hides sign-up, refuses strangers, accepts invited addresses (${v})`, async ({ browser }) => {
      const base = INVITE_BASE!;
      const id = uid();
      const ctx = await browser.newContext({ ...(v === "phone" ? devices["Pixel 7"] : {}), baseURL: base });
      const page = await ctx.newPage();
      await page.goto(`${base}/signup`);
      await expect(page.getByTestId("signup-closed")).toBeVisible();
      await expect(page.getByLabel("Work email")).toHaveCount(0);
      await page.goto(`${base}/login`);
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);

      const stranger = `stranger-${id}@e2e.xeal.test`;
      const refused = await ctx.request.post(`${base}/api/auth/sign-up/email`, { data: { name: "Stran Ger", email: stranger, password: "stranger-password-1" }, ...post(base) });
      expect(refused.status()).toBe(403);
      expect(await refused.text()).toMatch(/invitation/);

      // Same database as the main server: an invitation made there opens sign-up here
      const invitee = `invited-${id}@elsewhere.test`;
      const token = await inviteOutsider(browser, invitee);
      await page.goto(`${base}/signup?next=${encodeURIComponent(`/invite/${token}`)}`);
      await expect(page.getByLabel("Work email")).toHaveValue(invitee);
      const ok = await ctx.request.post(`${base}/api/auth/sign-up/email`, { data: { name: "In Vited", email: invitee, password: "invited-password-1" }, ...post(base) });
      expect(ok.status()).toBe(200);
      await ctx.close();
    });
  }
});

test.describe("bootstrap", () => {
  test.skip(!BOOTSTRAP_BASE, "needs a server on an empty database with ADMIN_BOOTSTRAP_EMAIL (E2E_BOOTSTRAP_BASE); the production-like run starts one");

  test("only ADMIN_BOOTSTRAP_EMAIL can create the first account, then sign-up closes", async ({ browser }) => {
    const base = BOOTSTRAP_BASE!;
    const admin = process.env.E2E_BOOTSTRAP_EMAIL!;
    const ctx = await browser.newContext({ baseURL: base });
    const page = await ctx.newPage();
    await page.goto(`${base}/signup`);
    await expect(page.getByTestId("signup-note")).toContainText("no accounts yet");

    const other = await ctx.request.post(`${base}/api/auth/sign-up/email`, { data: { name: "Not Admin", email: `not-admin-${uid()}@e2e.xeal.test`, password: "not-admin-password-1" }, ...post(base) });
    expect(other.status()).toBe(403);
    const ok = await ctx.request.post(`${base}/api/auth/sign-up/email`, { data: { name: "First Admin", email: admin, password: "first-admin-password-1" }, ...post(base) });
    expect(ok.status()).toBe(200);

    const fresh = await browser.newContext({ baseURL: base });
    const p2 = await fresh.newPage();
    await p2.goto(`${base}/signup`);
    await expect(p2.getByTestId("signup-closed")).toBeVisible();
    await fresh.close();
    await ctx.close();
  });
});
