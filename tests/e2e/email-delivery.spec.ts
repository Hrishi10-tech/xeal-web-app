import { test, expect, devices } from "@playwright/test";
import { BASE, uid, signUpVerified, createDraft, signViaApi, PNG_SIGNATURE, countMail, setSmtpChaos, waitFor } from "./helpers";
import { waitForMail } from "./mailpit";
import { sql } from "./db";

/**
 * Email reliability. Requires Mailpit started with --enable-chaos and the app running with
 * EMAIL_MAX_ATTEMPTS=2 EMAIL_RETRY_BASE_SECONDS=2 (see playwright.config.ts).
 */

test.afterEach(async () => {
  await setSmtpChaos(0);
});

test("exactly one email per recipient per event across send, remind and complete", async ({ browser }) => {
  const id = uid();
  const owner = { name: "Edna Exact", email: `exact-owner-${id}@e2e.xeal.test`, password: "exactly-once-password" };
  const a = { key: "a", name: "Ana Once", email: `exact-a-${id}@e2e.xeal.test`, role: "SIGNER" as const, routingOrder: 1 };
  const b = { key: "b", name: "Ben Once", email: `exact-b-${id}@e2e.xeal.test`, role: "SIGNER" as const, routingOrder: 1 };
  const cc = { key: "c", name: "Cy Copy", email: `exact-cc-${id}@e2e.xeal.test`, role: "CC" as const, routingOrder: 1 };
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  await signUpVerified(ctx, owner);
  const { id: envId } = await createDraft(ctx.request, { title: "Exactly once", routing: "PARALLEL", recipients: [a, b, cc] });
  expect((await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } })).ok()).toBe(true);

  await waitForMail(a.email, /to sign/);
  await waitForMail(b.email, /to sign/);
  await waitForMail(cc.email, /copied you/);

  // Send reminder now (UI, phone viewport)
  const page = await ctx.newPage();
  await page.goto(`/envelopes/${envId}`);
  const recA = (await (await ctx.request.get(`${BASE}/api/envelopes/${envId}`)).json()).recipients.find((r: { email: string }) => r.email === a.email);
  await page.getByTestId(`remind-${recA.id}`).click();
  await waitForMail(a.email, /^Reminder:/);

  await signViaApi(ctx.request, a.email, PNG_SIGNATURE);
  await signViaApi(ctx.request, b.email, PNG_SIGNATURE);
  for (const to of [owner.email, a.email, b.email, cc.email]) await waitForMail(to, /^Completed:/, { timeoutMs: 60_000 });

  // Give any duplicate (retry, sweeper, double-dispatch) time to show up before counting.
  await page.waitForTimeout(5000);
  expect(await countMail(a.email, /sent you "Exactly once" to sign/)).toBe(2); // the original + the reminder
  expect(await countMail(a.email, /^Reminder:/)).toBe(1);
  expect(await countMail(b.email, /sent you "Exactly once" to sign/)).toBe(1);
  expect(await countMail(b.email, /^Reminder:/)).toBe(0);
  expect(await countMail(cc.email, /copied you/)).toBe(1);
  for (const to of [owner.email, a.email, b.email, cc.email]) expect(await countMail(to, /^Completed:/)).toBe(1);
  expect(await countMail(owner.email, /Ana Once signed/)).toBe(1);
  expect(await countMail(owner.email, /Ben Once signed/)).toBe(1);

  // The envelope page only says "Emailed" once the server accepted the message.
  await page.reload();
  await expect(page.getByTestId("email-chip").first()).toHaveAttribute("data-email-status", "SENT");
  await expect(page.getByTestId("email-activity").locator('[data-delivery-type="completed"][data-delivery-status="SENT"]')).toHaveCount(4);
  await ctx.close();
});

for (const viewport of ["desktop", "phone"] as const) {
  test(`SMTP failure shows Failed, notifies the sender and Retry works (${viewport})`, async ({ browser }) => {
    const id = uid();
    const owner = { name: "Fay Failure", email: `fail-owner-${id}@e2e.xeal.test`, password: "smtp-failure-password" };
    const s = { key: "s", name: "Sid Signer", email: `fail-s-${id}@e2e.xeal.test`, role: "SIGNER" as const, routingOrder: 1 };
    const ctx = await browser.newContext(viewport === "phone" ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 860 } });
    await signUpVerified(ctx, owner);
    const { id: envId } = await createDraft(ctx.request, { title: `Unreachable ${id}`, routing: "SEQUENTIAL", recipients: [s] });

    await setSmtpChaos(100);
    expect((await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } })).ok()).toBe(true);
    // Wait for the signing request to exhaust its attempts, then let SMTP recover so the sender notice gets through.
    await waitFor(async () => {
      const r = await (await ctx.request.get(`${BASE}/api/envelopes/${envId}/deliveries`)).json();
      return r.items.some((d: { type: string; status: string }) => d.type === "sign_request" && d.status === "FAILED");
    }, 60_000, 150);
    await setSmtpChaos(0);

    const page = await ctx.newPage();
    await page.goto(`/envelopes/${envId}`);
    await expect(page.getByTestId("delivery-failed-banner")).toBeVisible();
    const chip = page.getByTestId("email-chip").first();
    await expect(chip).toHaveAttribute("data-email-status", "FAILED");
    // The dashboard surfaces the failure too, linking back to the envelope.
    await page.goto("/dashboard");
    await expect(page.getByTestId("dashboard-delivery-banner")).toContainText(`Unreachable ${id}`);
    await page.goto(`/envelopes/${envId}`);

    // Sender is told by email (the notice is retried until SMTP is back).
    const notice = await waitForMail(owner.email, /We could not email Sid Signer/, { timeoutMs: 60_000 });
    expect(notice.Text).toContain(s.email);

    // Retry from the UI delivers exactly one signing email.
    await chip.getByRole("button", { name: "Retry" }).click();
    await waitForMail(s.email, /to sign/, { timeoutMs: 30_000 });
    await expect
      .poll(async () => {
        await page.reload();
        return page.getByTestId("email-chip").first().getAttribute("data-email-status");
      }, { timeout: 30_000 })
      .toBe("SENT");
    await page.waitForTimeout(3000);
    expect(await countMail(s.email, /to sign/)).toBe(1);
    await ctx.close();
  });
}

test("Retry never resets an email a worker is sending (live lease)", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Lea Se", email: `lease-${id}@e2e.xeal.test`, password: "lease-password-1" });
  const s = { key: "s", name: "Lee Signer", email: `lease-s-${id}@e2e.xeal.test`, role: "SIGNER" as const, routingOrder: 1 };
  const { id: envId } = await createDraft(ctx.request, { title: `Lease ${id}`, routing: "SEQUENTIAL", recipients: [s] });
  await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } });
  await waitForMail(s.email, /to sign/);
  const [d] = await sql<{ id: string }>(`SELECT id FROM "EmailDelivery" WHERE "envelopeId" = $1 AND type = 'sign_request'`, [envId]);

  // Simulate a worker mid-send: QUEUED, attempt 1 in flight, lease held for another minute
  await sql(`UPDATE "EmailDelivery" SET status = 'QUEUED', attempts = 1, "lockedUntil" = now() + interval '1 minute', "sentAt" = NULL WHERE id = $1`, [d.id]);
  const busy = await ctx.request.post(`${BASE}/api/envelopes/${envId}/deliveries/${d.id}/retry`, { headers: { Origin: BASE } });
  expect(busy.status()).toBe(409);
  expect((await busy.json()).error).toMatch(/being sent right now/);
  const [still] = await sql<{ attempts: number; lockedUntil: Date | null }>(`SELECT attempts, "lockedUntil" FROM "EmailDelivery" WHERE id = $1`, [d.id]);
  expect(still.attempts).toBe(1);
  expect(still.lockedUntil).not.toBeNull();

  // Once the lease has expired (crashed worker), Retry resets it and it is delivered
  await sql(`UPDATE "EmailDelivery" SET "lockedUntil" = now() - interval '1 second' WHERE id = $1`, [d.id]);
  const ok = await ctx.request.post(`${BASE}/api/envelopes/${envId}/deliveries/${d.id}/retry`, { headers: { Origin: BASE } });
  expect(ok.status()).toBe(200);
  await waitFor(async () => (await sql<{ status: string }>(`SELECT status FROM "EmailDelivery" WHERE id = $1`, [d.id]))[0].status === "SENT");
  await ctx.close();
});
