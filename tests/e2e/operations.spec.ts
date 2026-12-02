import { test, expect, devices, type Browser } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { BASE, uid, signUpVerified, createDraft, signViaApi, PNG_SIGNATURE, setSmtpChaos, countMail, waitFor } from "./helpers";
import { waitForMail } from "./mailpit";
import { sql } from "./db";
import { runJobNow } from "./jobs";

/** Paths that had no automated test before the deploy-readiness pass. */
const VIEWPORTS = ["desktop", "phone"] as const;
const origin = { headers: { Origin: BASE } };
const ctxFor = (browser: Browser, v: (typeof VIEWPORTS)[number]) => browser.newContext(v === "phone" ? { ...devices["Pixel 7"] } : {});

async function hydrated(page: import("@playwright/test").Page) {
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  await page.waitForLoadState("networkidle");
}

test.afterEach(async () => {
  await setSmtpChaos(0);
});

test("OTP email failure returns 503 with a retry message, is logged FAILED, and works again once SMTP recovers", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Otto Pee", email: `otp-owner-${id}@e2e.xeal.test`, password: "otp-owner-password" });
  const signer = `otp-s-${id}@e2e.xeal.test`;
  const { id: envId } = await createDraft(ctx.request, { title: `OTP ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Os Signer", email: signer, role: "SIGNER", routingOrder: 1 }] });
  await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, origin);
  const token = (await waitForMail(signer, /to sign/)).Text.match(/\/s\/([A-Za-z0-9_-]+)/)![1];

  await setSmtpChaos(100);
  const res = await ctx.request.post(`${BASE}/api/sign/${token}/otp/send`, { data: { channel: "email" }, ...origin });
  expect(res.status()).toBe(503);
  const body = await res.json();
  expect(body.error).toBe("We could not send your code, try again.");
  expect(body.code).toBe("email_unavailable");
  const rows = await sql<{ status: string; lastError: string | null }>(`SELECT status, "lastError" FROM "EmailDelivery" WHERE "toEmail" = $1 AND type = 'otp' ORDER BY "queuedAt" DESC`, [signer]);
  expect(rows[0].status).toBe("FAILED");
  expect(rows[0].lastError).toBeTruthy();
  expect(await countMail(signer, /verification code/)).toBe(0);

  await setSmtpChaos(0);
  const again = await ctx.request.post(`${BASE}/api/sign/${token}/otp/send`, { data: { channel: "email" }, ...origin });
  expect(again.status()).toBe(200);
  await waitForMail(signer, /verification code/);
  await ctx.close();
});

/** A valid two-page PDF of about `mb` megabytes (incompressible embedded file). */
async function bigPdf(mb: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) doc.addPage([612, 792]).drawText(`Large agreement, page ${i + 1}`, { x: 72, y: 700, size: 18, font });
  await doc.attach(randomBytes(Math.round(mb * 1024 * 1024)), "exhibit.bin", { mimeType: "application/octet-stream", description: "Exhibit" });
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

for (const v of VIEWPORTS) {
  test(`sealed PDF over the attachment limit: recipients get a download page, the sender a link (${v})`, async ({ browser }) => {
    const id = uid();
    const ctx = await ctxFor(browser, v);
    const owner = `big-owner-${id}@e2e.xeal.test`;
    await signUpVerified(ctx, { name: "Bea Big", email: owner, password: "big-owner-password" });
    const signer = `big-s-${id}@e2e.xeal.test`;
    const pdf = await bigPdf(9); // MAIL_MAX_ATTACHMENT_MB defaults to 8
    const { id: envId } = await createDraft(ctx.request, { title: `Big ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Bo Signer", email: signer, role: "SIGNER", routingOrder: 1 }] }, { pdf });
    await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, origin);
    await signViaApi(ctx.request, signer, PNG_SIGNATURE);

    const toSigner = await waitForMail(signer, /^Completed:/, { timeoutMs: 90_000 });
    expect(toSigner.Attachments).toHaveLength(0);
    const link = toSigner.Text.match(/https?:\/\/\S+\/d\/[A-Za-z0-9_-]+/)![0];
    expect(toSigner.Text).toContain("Do not forward");
    const toOwner = await waitForMail(owner, /^Completed:/, { timeoutMs: 30_000 });
    expect(toOwner.Attachments).toHaveLength(0);
    expect(toOwner.Text).toContain(`/envelopes/${envId}`);
    expect(toOwner.Text).not.toMatch(/\/d\/[A-Za-z0-9_-]+/);

    // The download page, opened by someone with no account
    const anon = await ctxFor(browser, v);
    const page = await anon.newPage();
    await page.goto(new URL(link).pathname);
    await expect(page.getByRole("heading")).toContainText(`Big ${id}`);
    const dl = page.getByTestId("download-signed");
    await expect(dl).toBeVisible();
    const href = await dl.getAttribute("href");
    const file = await anon.request.get(`${BASE}${href}`);
    expect(file.ok()).toBe(true);
    const bytes = await file.body();
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(8 * 1024 * 1024);
    await anon.close();
    await ctx.close();
  });
}

test("expiry: the job expires the envelope, emails the sender and the pending signer once each, and the link explains it", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  const owner = `exp-owner-${id}@e2e.xeal.test`;
  await signUpVerified(ctx, { name: "Ex Pirer", email: owner, password: "expiry-password-1" });
  const signer = `exp-s-${id}@e2e.xeal.test`;
  const cc = `exp-cc-${id}@e2e.xeal.test`;
  const { id: envId } = await createDraft(ctx.request, {
    title: `Expiring ${id}`,
    routing: "SEQUENTIAL",
    recipients: [
      { key: "a", name: "Ed Signer", email: signer, role: "SIGNER", routingOrder: 1 },
      { key: "c", name: "Cee Copy", email: cc, role: "CC", routingOrder: 1 },
    ],
  });
  await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, origin);
  const token = (await waitForMail(signer, /to sign/)).Text.match(/\/s\/([A-Za-z0-9_-]+)/)![1];

  await sql(`UPDATE "Envelope" SET "expiresAt" = now() - interval '1 minute' WHERE id = $1`, [envId]);
  await runJobNow("cron.expiry");

  const env = await (await ctx.request.get(`${BASE}/api/envelopes/${envId}`)).json();
  expect(env.status).toBe("EXPIRED");
  await waitForMail(owner, /^Expired:/);
  await waitForMail(signer, /^Expired:/);
  // Running the job again must not send anything twice
  await runJobNow("cron.expiry");
  await new Promise((r) => setTimeout(r, 2000));
  expect(await countMail(owner, /^Expired:/)).toBe(1);
  expect(await countMail(signer, /^Expired:/)).toBe(1);
  expect(await countMail(cc, /^Expired:/)).toBe(0);

  const page = await (await browser.newContext()).newPage();
  await page.goto(`/s/${token}`);
  await expect(page.getByTestId("signer-end-state")).toHaveAttribute("data-state", "expired");
  await ctx.close();
});

for (const v of VIEWPORTS) {
  test(`password reset end to end (${v})`, async ({ browser }) => {
    const id = uid();
    const email = `reset-${id}@e2e.xeal.test`;
    const setup = await browser.newContext();
    await signUpVerified(setup, { name: "Ree Set", email, password: "old-password-123" });
    await setup.close();

    const ctx = await ctxFor(browser, v);
    const page = await ctx.newPage();
    await page.goto("/forgot-password");
    await hydrated(page);
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("If an account exists for that email")).toBeVisible();

    // Same answer for an unknown address, and no email is sent to it
    const ghost = `ghost-${id}@e2e.xeal.test`;
    await page.goto("/forgot-password");
    await hydrated(page);
    await page.getByLabel("Email").fill(ghost);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("If an account exists for that email")).toBeVisible();

    const mail = await waitForMail(email, /Reset your Xeal password/);
    expect(mail.Text).toContain("Do not forward");
    const link = mail.Text.match(/https?:\/\/\S+reset-password\S+/)![0];
    await page.goto(link);
    await expect(page).toHaveURL(/\/reset-password\?token=/);
    await hydrated(page);
    await page.getByLabel("New password").fill("new-password-456");
    await page.getByRole("button", { name: "Update password" }).click();
    await expect(page).toHaveURL(/\/login/);

    await hydrated(page);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password", { exact: true }).fill("new-password-456");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    const old = await (await browser.newContext()).request.post(`${BASE}/api/auth/sign-in/email`, { data: { email, password: "old-password-123" }, ...origin });
    expect(old.status()).toBe(401);
    // The reset link is single use
    const resetToken = new URL(link).pathname.split("/").pop();
    const reuse = await (await browser.newContext()).request.post(`${BASE}/api/auth/reset-password`, {
      data: { newPassword: "third-password-789", token: resetToken },
      ...origin,
    });
    expect(reuse.ok()).toBe(false);
    expect(await countMail(ghost, /Reset your Xeal password/)).toBe(0);
    await ctx.close();
  });

  test(`session revoke signs the other device out (${v})`, async ({ browser }) => {
    const id = uid();
    const user = { name: "Sue Session", email: `sess-${id}@e2e.xeal.test`, password: "session-password-1" };
    const a = await ctxFor(browser, v);
    await signUpVerified(a, user);
    const b = await browser.newContext({ userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0" });
    expect((await b.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: user.email, password: user.password }, ...origin })).ok()).toBe(true);
    expect((await (await b.request.get(`${BASE}/api/auth/get-session`)).json())?.user?.email).toBe(user.email);

    const page = await a.newPage();
    await page.goto("/settings");
    await hydrated(page);
    const list = page.getByTestId("sessions-list");
    await expect(list.locator("li")).toHaveCount(2);
    await list.locator("li").filter({ hasNotText: "this device" }).getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("Device signed out")).toBeVisible();
    await expect(list.locator("li")).toHaveCount(1);

    expect(await (await b.request.get(`${BASE}/api/auth/get-session`)).json()).toBeNull();
    const bp = await b.newPage();
    await bp.goto("/dashboard");
    await expect(bp).toHaveURL(/\/login/);
    // The revoking device stays signed in
    expect((await (await a.request.get(`${BASE}/api/auth/get-session`)).json())?.user?.email).toBe(user.email);
    await a.close();
    await b.close();
  });

  test(`invitation resend replaces the link; invitations expire after 7 days; wrong account is refused (${v})`, async ({ browser }) => {
    const id = uid();
    const ctx = await ctxFor(browser, v);
    await signUpVerified(ctx, { name: "Res End", email: `resend-${id}@e2e.xeal.test`, password: "resend-password-1" });
    const invitee = `resent-${id}@e2e.xeal.test`;
    const page = await ctx.newPage();
    await page.goto("/settings");
    await hydrated(page);
    await page.getByTestId("invite-email").fill(invitee);
    await page.getByTestId("send-invite").click();
    const row = page.getByTestId("pending-invitations").locator("li").filter({ hasText: invitee });
    await expect(row).toBeVisible();
    const first = await waitForMail(invitee, /invited you to/);
    const link1 = first.Text.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];

    // Expires 7 days after sending
    const [inv] = await sql<{ expiresAt: Date; createdAt: Date }>(`SELECT "expiresAt", "createdAt" FROM "Invitation" WHERE email = $1`, [invitee]);
    const days = (new Date(inv.expiresAt).getTime() - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);

    await row.getByRole("button", { name: "Resend" }).click();
    await expect(page.getByText(`Invitation resent to ${invitee}`)).toBeVisible();
    const second = await waitForMail(invitee, /invited you to/, { exclude: [first.ID] });
    const link2 = second.Text.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];
    expect(link2).not.toBe(link1);

    const guest = await ctxFor(browser, v);
    const gp = await guest.newPage();
    await gp.goto(new URL(link1).pathname);
    await expect(gp.getByTestId("invite-card")).toContainText("This invitation link is not valid");
    await gp.goto(new URL(link2).pathname);
    await expect(gp.getByTestId("invite-card")).toContainText("Join");

    // Signed in as someone else: the page says so and the API refuses
    const other = await browser.newContext();
    await signUpVerified(other, { name: "Not Them", email: `not-them-${id}@e2e.xeal.test`, password: "not-them-password" });
    const token2 = new URL(link2).pathname.split("/").pop()!;
    const wrong = await other.request.post(`${BASE}/api/invitations/${token2}/accept`, origin);
    expect(wrong.status()).toBe(403);
    expect((await wrong.json()).error).toContain(invitee);
    await other.close();

    // Past the expiry the link explains itself and cannot be accepted
    await sql(`UPDATE "Invitation" SET "expiresAt" = now() - interval '1 second' WHERE email = $1`, [invitee]);
    await gp.goto(new URL(link2).pathname);
    await expect(gp.getByTestId("invite-card")).toContainText("This invitation has expired");
    await signUpVerified(guest, { name: "Too Late", email: invitee, password: "too-late-password" });
    const late = await guest.request.post(`${BASE}/api/invitations/${token2}/accept`, origin);
    expect(late.status()).toBe(410);
    await page.goto("/settings");
    await expect(page.getByTestId("pending-invitations").locator("li").filter({ hasText: invitee })).toHaveCount(0);
    await guest.close();
    await ctx.close();
  });
}

test("hourly cleanup: scheduled at :17, deletes only what is past retention", async ({ browser }) => {
  const [sched] = await sql<{ cron: string }>(`SELECT cron FROM pgboss.schedule WHERE name = 'cron.cleanup'`);
  expect(sched?.cron).toBe("17 * * * *");

  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Clea Nup", email: `clean-${id}@e2e.xeal.test`, password: "cleanup-password-1" });
  const recipients = [1, 2].map((n) => ({ key: `r${n}`, name: `Tok ${n}`, email: `clean-${n}-${id}@e2e.xeal.test`, role: "SIGNER" as const, routingOrder: 1 }));
  const { id: envId } = await createDraft(ctx.request, { title: `Cleanup ${id}`, routing: "PARALLEL", recipients });
  await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, origin);
  await waitFor(async () => (await sql(`SELECT 1 FROM "SigningToken" t JOIN "Recipient" r ON r.id = t."recipientId" WHERE r."envelopeId" = $1`, [envId])).length === 2);
  const toks = await sql<{ id: string }>(`SELECT t.id FROM "SigningToken" t JOIN "Recipient" r ON r.id = t."recipientId" WHERE r."envelopeId" = $1 ORDER BY t.id`, [envId]);
  await sql(`UPDATE "SigningToken" SET "revokedAt" = now() - interval '31 days' WHERE id = $1`, [toks[0].id]);
  await sql(`UPDATE "SigningToken" SET "revokedAt" = now() - interval '29 days' WHERE id = $1`, [toks[1].id]);
  await sql(`INSERT INTO "AppRateLimit" (key, count, "windowStart") VALUES ($1, 1, now() - interval '25 hours'), ($2, 1, now() - interval '23 hours')`, [`e2e-old-${id}`, `e2e-new-${id}`]);
  await sql(`INSERT INTO "WorkerHeartbeat" (id, "startedAt", "beatAt") VALUES ($1, now() - interval '9 days', now() - interval '8 days'), ($2, now() - interval '2 days', now() - interval '6 days')`, [`e2e-old-${id}`, `e2e-new-${id}`]);
  const auditBefore = (await sql<{ n: string }>(`SELECT count(*) AS n FROM "AuditEvent" WHERE "envelopeId" = $1`, [envId]))[0].n;

  await runJobNow("cron.cleanup");

  const remainingTokens = (await sql<{ id: string }>(`SELECT id FROM "SigningToken" WHERE id = ANY($1)`, [toks.map((t) => t.id)])).map((t) => t.id);
  expect(remainingTokens).toEqual([toks[1].id]);
  expect((await sql(`SELECT key FROM "AppRateLimit" WHERE key = ANY($1)`, [[`e2e-old-${id}`, `e2e-new-${id}`]])).map((r) => r.key)).toEqual([`e2e-new-${id}`]);
  expect((await sql(`SELECT id FROM "WorkerHeartbeat" WHERE id = ANY($1)`, [[`e2e-old-${id}`, `e2e-new-${id}`]])).map((r) => r.id)).toEqual([`e2e-new-${id}`]);
  // Never touches the audit trail
  expect((await sql<{ n: string }>(`SELECT count(*) AS n FROM "AuditEvent" WHERE "envelopeId" = $1`, [envId]))[0].n).toBe(auditBefore);
  await sql(`DELETE FROM "WorkerHeartbeat" WHERE id = $1`, [`e2e-new-${id}`]);
  await sql(`DELETE FROM "AppRateLimit" WHERE key = $1`, [`e2e-new-${id}`]);
  await ctx.close();
});
