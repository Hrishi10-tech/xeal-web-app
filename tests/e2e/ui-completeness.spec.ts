import { test, expect, devices, type Browser, type BrowserContext, type Page } from "@playwright/test";
import http from "node:http";
import { BASE, uid, signUpVerified, createDraft, signViaApi, PNG_SIGNATURE, SAMPLE_PDF, waitFor } from "./helpers";
import { waitForMail } from "./mailpit";

/** Every new P1 screen, at Pixel 7 and desktop sizes. */
const VIEWPORTS = ["desktop", "phone"] as const;
type Viewport = (typeof VIEWPORTS)[number];

async function newCtx(browser: Browser, v: Viewport): Promise<BrowserContext> {
  return browser.newContext(v === "phone" ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 900 } });
}

/** Fill after hydration: a fill that lands before React attaches is lost, so retry until the control reflects it. */
async function fillUntil(page: Page, label: string, value: string, enabledTestId?: string) {
  await expect(async () => {
    await page.getByLabel(label, { exact: true }).fill(value);
    if (enabledTestId) await expect(page.getByTestId(enabledTestId)).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
}

/** Navigate and wait until React has hydrated (see HydrationMark). */
async function ready(page: Page, url?: string) {
  if (url) await page.goto(url);
  else await page.reload();
  await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
  // Page content sits inside the (app) loading Suspense boundary and hydrates after the root; its effects fetch on mount.
  await page.waitForLoadState("networkidle");
}

async function tapPage(page: Page, pageIndex: number, fx: number, fy: number) {
  const el = page.locator(`[data-page-index="${pageIndex}"]`);
  await el.scrollIntoViewIfNeeded();
  const box = (await el.boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

for (const v of VIEWPORTS) {
  test.describe(`${v}`, () => {
    test(`editor: undo/redo, duplicate, save-as-template dialog, delete draft (${v})`, async ({ browser }) => {
      const id = uid();
      const ctx = await newCtx(browser, v);
      await signUpVerified(ctx, { name: "Ed Itor", email: `editor-${id}@e2e.xeal.test`, password: "editor-password-1" });
      const page = await ctx.newPage();
      await ready(page, "/envelopes/new");
      await page.getByTestId("file-input").setInputFiles(SAMPLE_PDF);
      await page.getByTestId("upload-continue").click();
      await expect(page).toHaveURL(/\/edit$/);
      const r0 = page.getByTestId("recipient-0");
      await r0.getByLabel("Recipient name").fill("Tenant");
      await r0.getByLabel("Recipient email").fill(`tenant-${id}@e2e.xeal.test`);
      await page.getByRole("tab", { name: "fields" }).click();
      await page.getByTestId("palette-SIGNATURE").click();
      await tapPage(page, 1, 0.3, 0.47);
      const sigs = page.locator('[data-field-type="SIGNATURE"]');
      await expect(sigs).toHaveCount(1);

      await page.getByRole("button", { name: "Duplicate field" }).first().click();
      await expect(sigs).toHaveCount(2);
      await page.getByTestId("undo").click();
      await expect(sigs).toHaveCount(1);
      await page.getByTestId("redo").click();
      await expect(sigs).toHaveCount(2);
      if (v === "desktop") {
        // Keyboard shortcuts on desktop
        await page.locator("body").click({ position: { x: 5, y: 5 } });
        await page.keyboard.press("Control+z");
        await expect(sigs).toHaveCount(1);
        await page.keyboard.press("Control+Shift+z");
        await expect(sigs).toHaveCount(2);
      }

      // Save as template: themed dialog, never window.prompt
      page.on("dialog", () => {
        throw new Error("Native dialog shown");
      });
      await page.getByTestId("save-as-template").click();
      await page.getByTestId("prompt-dialog-input").fill(`Lease ${id}`);
      await page.getByTestId("prompt-dialog-ok").click();
      await expect(page.getByText("Template saved")).toBeVisible();

      // Delete draft with a confirm dialog
      await page.getByTestId("delete-draft").click();
      await expect(page.getByRole("dialog")).toContainText("Delete this draft?");
      await page.getByTestId("confirm-dialog-ok").click();
      await expect(page).toHaveURL(/\/dashboard/);
      // Empty state: the discarded draft is gone and nothing else was created
      await expect(page.getByText("No documents yet")).toBeVisible();
      await expect(page.getByRole("link", { name: "Upload a document" })).toBeVisible();

      // Templates: rename, preview, edit fields in the editor, delete with confirm
      await ready(page, "/templates");
      const card = page.getByTestId("template-list").locator("li").filter({ hasText: `Lease ${id}` });
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Rename" }).click();
      await page.getByTestId("prompt-dialog-input").fill(`Lease v2 ${id}`);
      await page.getByTestId("prompt-dialog-ok").click();
      const card2 = page.getByTestId("template-list").locator("li").filter({ hasText: `Lease v2 ${id}` });
      await expect(card2).toBeVisible();

      await card2.getByRole("link", { name: "Preview" }).click();
      await expect(page.getByRole("heading", { name: `Lease v2 ${id}` })).toBeVisible();
      await expect(page.getByLabel("Roles")).toContainText("Tenant");
      await expect(page.locator('[data-page-index="1"] canvas')).toBeAttached();
      await page.goBack();

      await card2.getByRole("button", { name: "Edit fields" }).click();
      await expect(page.getByTestId("update-template")).toBeVisible();
      await page.getByRole("tab", { name: "fields" }).click();
      await page.getByTestId("palette-DATE_SIGNED").click();
      await tapPage(page, 1, 0.7, 0.47);
      await page.getByTestId("update-template").click();
      await expect(page).toHaveURL(/\/templates$/);
      const t = await (await ctx.request.get(`${BASE}/api/templates`)).json();
      const mine = t.items.find((x: { name: string }) => x.name === `Lease v2 ${id}`);
      const detail = await (await ctx.request.get(`${BASE}/api/templates/${mine.id}`)).json();
      expect(detail.fields.map((f: { type: string }) => f.type).sort()).toEqual(["DATE_SIGNED", "SIGNATURE", "SIGNATURE"]);
      // The edit draft never shows up as a document
      const docs = await (await ctx.request.get(`${BASE}/api/envelopes?status=ALL`)).json();
      expect(docs.total).toBe(0);

      await page.getByTestId("template-list").locator("li").filter({ hasText: `Lease v2 ${id}` }).getByRole("button", { name: /Delete template/ }).click();
      await page.getByTestId("confirm-dialog-ok").click();
      await expect(page.getByTestId("template-list").locator("li").filter({ hasText: `Lease v2 ${id}` })).toHaveCount(0);
      await ctx.close();
    });

    test(`settings: profile, password, sessions, workspace, invitations, folders, email panel, webhook log (${v})`, async ({ browser }) => {
      const id = uid();
      const ctx = await newCtx(browser, v);
      const admin = { name: "Sel Admin", email: `settings-${id}@e2e.xeal.test`, password: "settings-password-1" };
      await signUpVerified(ctx, admin);
      const page = await ctx.newPage();

      // Profile name
      await ready(page, "/settings");
      await fillUntil(page, "Your name", "Selma Admin", "save-profile");
      await page.getByTestId("save-profile").click();
      await expect(page.getByText("Name updated")).toBeVisible();

      // Password
      await fillUntil(page, "Current password", admin.password);
      await fillUntil(page, "New password", "settings-password-2", "change-password");
      await page.getByTestId("change-password").click();
      await expect(page.getByText(/Password changed/)).toBeVisible();
      const relogin = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { data: { email: admin.email, password: "settings-password-2" }, headers: { Origin: BASE } });
      expect(relogin.ok()).toBe(true);

      // Sessions
      await ready(page);
      await expect(page.getByTestId("sessions-list")).toContainText("this device");

      // Email panel: SMTP status + test email with its real outcome
      await expect(page.getByTestId("smtp-status")).toHaveText("Mail server reachable");
      await page.getByTestId("send-test-email").click();
      await expect(page.getByTestId("test-email-result")).toContainText("Delivered to the mail server", { timeout: 30_000 });
      await waitForMail(admin.email, /Xeal test email/);

      // Folders: rename and delete
      const f = await (await ctx.request.post(`${BASE}/api/folders`, { data: { name: `Q1 ${id}` }, headers: { Origin: BASE } })).json();
      await ready(page);
      const folders = page.getByTestId("folders-admin");
      await folders.getByRole("button", { name: "Rename" }).click();
      await page.getByTestId("prompt-dialog-input").fill(`Q2 ${id}`);
      await page.getByTestId("prompt-dialog-ok").click();
      await expect(folders).toContainText(`Q2 ${id}`);
      await folders.getByRole("button", { name: `Delete folder Q2 ${id}` }).click();
      await page.getByTestId("confirm-dialog-ok").click();
      await expect(page.getByTestId("folders-admin")).toHaveCount(0);
      expect(f.id).toBeTruthy();

      // Webhook delivery log + redeliver
      if (process.env.E2E_PRODUCTION) {
        // Production: the SSRF guard refuses a private receiver (WEBHOOK_ALLOW_PRIVATE is refused by the boot guard),
        // so the delivery log is covered by the development run only.
        const refused = await ctx.request.post(`${BASE}/api/org/webhooks`, { data: { url: "http://127.0.0.1:9/hook", events: ["envelope.sent"] }, headers: { Origin: BASE } });
        expect(refused.status()).toBe(400);
      } else {
        const received: string[] = [];
        const srv = http.createServer((req, res) => {
          received.push(String(req.headers["xeal-event"]));
          res.writeHead(200).end();
        });
        await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
        const port = (srv.address() as { port: number }).port;
        await ctx.request.post(`${BASE}/api/org/webhooks`, { data: { url: `http://127.0.0.1:${port}/hook`, events: ["envelope.sent"] }, headers: { Origin: BASE } });
        const { id: envId } = await createDraft(ctx.request, { title: `Hooked ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Hook Signer", email: `hook-${id}@e2e.xeal.test`, role: "SIGNER", routingOrder: 1 }] });
        await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } });
        await waitFor(async () => received.length >= 1);
        await ready(page);
        const hookRow = page.locator('[data-testid^="webhook-log-"]').first();
        await hookRow.click();
        const log = page.locator('[data-testid^="webhook-deliveries-"]').first();
        await expect(log.locator('[data-delivered="true"]')).toHaveCount(1);
        await log.getByRole("button", { name: "Redeliver" }).first().click();
        await waitFor(async () => received.length >= 2);
        srv.close();
      }

      // Create workspace, then invite someone by email
      await page.getByTestId("create-workspace").click();
      await page.getByTestId("prompt-dialog-input").fill(`Second ${id}`);
      await page.getByTestId("prompt-dialog-ok").click();
      await expect(page).toHaveURL(/\/dashboard/);
      await ready(page, "/settings");
      await expect(page.getByText(`Second ${id} · you are owner`)).toBeVisible();

      const invitee = `invitee-${id}@e2e.xeal.test`;
      await page.getByTestId("invite-email").fill(invitee);
      await page.getByTestId("send-invite").click();
      await expect(page.getByTestId("pending-invitations")).toContainText(invitee);
      // Same response for an address that does not exist yet (above) and one that does (the admin's own)
      const again = await ctx.request.post(`${BASE}/api/org/invitations`, { data: { email: admin.email, role: "MEMBER" }, headers: { Origin: BASE } });
      expect(again.status()).toBe(202);

      // Revoke-and-reinvite path
      const second = `second-${id}@e2e.xeal.test`;
      await page.getByTestId("invite-email").fill(second);
      await page.getByTestId("send-invite").click();
      const row = page.getByTestId("pending-invitations").locator("li").filter({ hasText: second });
      await row.getByRole("button", { name: "Revoke" }).click();
      await page.getByTestId("confirm-dialog-ok").click();
      await expect(page.getByTestId("pending-invitations").locator("li").filter({ hasText: second })).toHaveCount(0);

      // Invitee accepts: sign up from the link, confirm email, accept
      const inviteMail = await waitForMail(invitee, /invited you to Second/);
      const inviteUrl = inviteMail.Text.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0];
      const ictx = await newCtx(browser, v);
      const ipage = await ictx.newPage();
      await ready(ipage, inviteUrl);
      await expect(ipage.getByTestId("invite-card")).toContainText(`Join Second ${id}`);
      await ipage.getByRole("link", { name: "Create an account" }).click();
      await expect(ipage.getByLabel("Work email")).toHaveValue(invitee);
      await ipage.getByLabel("Full name").fill("Ivy Invitee");
      await ipage.getByLabel("Password").fill("invitee-password-1");
      await ipage.getByRole("button", { name: "Create account" }).click();
      await expect(ipage).toHaveURL(/\/invite\//);
      const verify = await waitForMail(invitee, /Confirm your email/);
      await ipage.goto(verify.Text.match(/https?:\/\/\S+verify-email\S+/)![0]);
      await expect(ipage).toHaveURL(/\/invite\//);
      await ipage.getByTestId("accept-invitation").click();
      await expect(ipage).toHaveURL(/\/dashboard/);
      await ready(ipage, "/settings");
      await expect(ipage.getByText(`Second ${id} · you are member`)).toBeVisible();
      await ready(page);
      await expect(page.getByText("Ivy Invitee")).toBeVisible();
      await ictx.close();
      await ctx.close();
    });

    test(`envelope page and signer end states with download (${v})`, async ({ browser }) => {
      const id = uid();
      const ctx = await newCtx(browser, v);
      await signUpVerified(ctx, { name: "Pat Page", email: `page-${id}@e2e.xeal.test`, password: "page-password-1" });
      const signer = `end-${id}@e2e.xeal.test`;
      const { id: envId } = await createDraft(ctx.request, { title: `Ends ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "End Signer", email: signer, role: "SIGNER", routingOrder: 1 }] });
      await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } });
      await waitForMail(signer, /to sign/);

      const page = await ctx.newPage();
      await ready(page, `/envelopes/${envId}`);
      await expect(page.getByTestId("email-chip").first()).toHaveAttribute("data-email-status", "SENT");
      await expect(page.getByTestId("email-activity")).toContainText("Signing request");
      await page.getByTestId("toggle-preview").click();
      await expect(page.locator('[data-page-index="1"] canvas')).toBeAttached();
      await expect(page.getByText("Automatic reminders")).toBeVisible();

      // Signer signs; the link then shows the end state with the signed copy
      const token = await signViaApi(ctx.request, signer, PNG_SIGNATURE);
      const sctx = await newCtx(browser, v);
      const spage = await sctx.newPage();
      await expect
        .poll(async () => {
          await ready(spage, `/s/${token}`);
          return spage.getByTestId("signer-end-state").getAttribute("data-state");
        }, { timeout: 60_000 })
        .toBe("completed");
      const dl = spage.getByTestId("signer-download");
      await expect(dl).toBeVisible();
      const res = await sctx.request.get(`${BASE}/api/download/${token}`);
      expect(res.ok()).toBe(true);
      expect((await res.body()).subarray(0, 5).toString()).toBe("%PDF-");

      // A voided envelope's link explains itself
      const vs = `void-${id}@e2e.xeal.test`;
      const { id: env2 } = await createDraft(ctx.request, { title: `Voided ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Void Signer", email: vs, role: "SIGNER", routingOrder: 1 }] });
      await ctx.request.post(`${BASE}/api/envelopes/${env2}/send`, { headers: { Origin: BASE } });
      const link = (await waitForMail(vs, /to sign/)).Text.match(/\/s\/([A-Za-z0-9_-]+)/)![1];
      await ctx.request.post(`${BASE}/api/envelopes/${env2}/void`, { data: { reason: "Wrong version" }, headers: { Origin: BASE } });
      await ready(spage, `/s/${link}`);
      await expect(spage.getByTestId("signer-end-state")).toHaveAttribute("data-state", "voided");
      await expect(spage.getByTestId("signer-error")).toHaveText("The sender voided this document");
      await waitForMail(vs, /^Voided:/);

      // A declined envelope's link explains itself
      const ds = `decline-${id}@e2e.xeal.test`;
      const { id: env3 } = await createDraft(ctx.request, { title: `Declined ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Dee Cliner", email: ds, role: "SIGNER", routingOrder: 1 }] });
      await ctx.request.post(`${BASE}/api/envelopes/${env3}/send`, { headers: { Origin: BASE } });
      const dtok = (await waitForMail(ds, /to sign/)).Text.match(/\/s\/([A-Za-z0-9_-]+)/)![1];
      const sapi = (p: string, data: unknown = {}) => sctx.request.post(`${BASE}/api/sign/${dtok}${p}`, { data, headers: { Origin: BASE } });
      expect((await sapi("/otp/send", { channel: "email" })).ok()).toBe(true);
      const code = (await waitForMail(ds, /verification code/)).Subject.match(/(\d{6})/)![1];
      expect((await sapi("/otp/verify", { code })).ok()).toBe(true);
      expect((await sapi("/decline", { reason: "Terms are wrong" })).ok()).toBe(true);
      await ready(spage, `/s/${dtok}`);
      await expect(spage.getByTestId("signer-end-state")).toHaveAttribute("data-state", "declined");
      await waitForMail(`page-${id}@e2e.xeal.test`, /declined/i);

      // Bad link
      await ready(spage, `/s/${"x".repeat(43)}`);
      await expect(spage.getByTestId("signer-end-state")).toHaveAttribute("data-state", "invalid");
      await sctx.close();
      await ctx.close();
    });
  });
}
