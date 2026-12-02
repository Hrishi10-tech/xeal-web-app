import { test, expect, devices, type Browser, type Page } from "@playwright/test";
import path from "node:path";
import { writeFileSync } from "node:fs";
import { waitForMail, extractSigningLink, attachment } from "./mailpit";

/**
 * Golden path: sign up → upload → place fields → send to 2 signers in sequence →
 * both sign on a phone viewport → sealed PDF verifies → audit trail → emails in Mailpit.
 */

const run = Date.now().toString(36);
const owner = { name: "Olive Owner", email: `owner-${run}@e2e.xeal.test`, password: "golden-path-password-1" };
const signer1 = { name: "Sam Signer", email: `sam-${run}@e2e.xeal.test` };
const signer2 = { name: "Riya Reviewer", email: `riya-${run}@e2e.xeal.test` };
const SAMPLE = path.join(process.cwd(), "assets/sample/sample-agreement.pdf");
const SHOTS = process.env.E2E_SHOTS; // optional directory for design-review screenshots
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
};

async function clickOnPage(page: Page, pageIndex: number, fx: number, fy: number) {
  const el = page.locator(`[data-page-index="${pageIndex}"]`);
  await el.scrollIntoViewIfNeeded();
  const box = (await el.boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

/**
 * Handwriting-like strokes (normalized 0..1 of the pad): a looping capital, cursive humps built from a
 * trochoid, a descender loop, a dotted i and an underline flourish.
 */
function signatureStrokes(): [number, number][][] {
  const strokes: [number, number][][] = [];
  // Capital "S"
  const s: [number, number][] = [];
  for (let t = 0; t <= 1; t += 0.04) {
    const a = Math.PI * 1.6 * t + 0.4;
    s.push([0.16 - 0.07 * Math.sin(a * 1.25) + 0.02 * t, 0.2 + 0.5 * t + 0.08 * Math.cos(a * 1.25)]);
  }
  strokes.push(s);
  // Cursive body: loops of decreasing height with a tall loop and a descender
  const body: [number, number][] = [];
  const humps = 9;
  for (let t = 0; t <= humps * Math.PI * 2; t += 0.18) {
    const k = t / (humps * Math.PI * 2);
    const r = 0.028 + 0.012 * Math.sin(t * 0.37);
    let x = 0.22 + k * 0.62 - r * Math.sin(t) * 0.9;
    let y = 0.6 - (r * 3.2) * (1 - Math.cos(t)) * 0.5;
    if (k > 0.38 && k < 0.47) y -= 0.18 * Math.sin(((k - 0.38) / 0.09) * Math.PI); // tall loop (like "l")
    if (k > 0.62 && k < 0.7) y += 0.22 * Math.sin(((k - 0.62) / 0.08) * Math.PI); // descender (like "g")
    x += 0.004 * Math.sin(t * 2.3);
    body.push([x, y]);
  }
  strokes.push(body);
  // Dot over an "i"
  strokes.push([
    [0.555, 0.36],
    [0.558, 0.355],
  ]);
  // Underline flourish
  const u: [number, number][] = [];
  for (let t = 0; t <= 1; t += 0.05) u.push([0.12 + 0.76 * t, 0.8 - 0.06 * Math.sin(t * Math.PI) + 0.03 * t]);
  strokes.push(u);
  return strokes;
}

async function drawSignature(page: Page) {
  const pad = page.getByTestId("signature-canvas");
  const box = (await pad.boundingBox())!;
  for (const stroke of signatureStrokes()) {
    const [x0, y0] = stroke[0];
    await page.mouse.move(box.x + x0 * box.width, box.y + y0 * box.height);
    await page.mouse.down();
    for (const [x, y] of stroke.slice(1)) await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 2 });
    await page.mouse.up();
  }
}

async function signOnPhone(browser: Browser, who: { name: string; email: string }, style: "draw" | "type" = "type") {
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await ctx.newPage();
  const mail = await waitForMail(who.email, /to sign/);
  await page.goto(extractSigningLink(mail));

  // Identity: email OTP
  await shot(page, `signer-${who.name.split(" ")[0]}-1-verify`);
  await page.getByTestId("send-otp").click();
  const otpMail = await waitForMail(who.email, /verification code/);
  const code = otpMail.Subject.match(/(\d{6})/)![1];
  await page.getByTestId("otp-input").fill(code);
  await page.getByTestId("verify-otp").click();

  // E-sign consent
  await expect(page.getByTestId("disclosure")).toBeVisible();
  await shot(page, `signer-${who.name.split(" ")[0]}-2-consent`);
  await page.getByTestId("consent-checkbox").click();
  await page.getByTestId("consent-continue").click();

  // Guided signing
  await expect(page.getByTestId("remaining-count")).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, `signer-${who.name.split(" ")[0]}-3-document`);
  for (let i = 0; i < 10; i++) {
    const next = page.getByTestId("next-field");
    if (!(await next.isVisible())) break;
    await next.click();
    const adopt = page.getByTestId("adopt-signature");
    const text = page.getByTestId("field-text-input");
    await expect(adopt.or(text)).toBeVisible();
    if (await adopt.isVisible()) {
      if (style === "draw") {
        await page.getByTestId("sig-tab-draw").click();
        await drawSignature(page);
      }
      // Otherwise the default "type" tab is prefilled with the signer's name (Caveat).
      await page.waitForTimeout(400);
      await shot(page, `signer-${who.name.split(" ")[0]}-4-signature`);
      await expect(adopt).toBeEnabled();
      await adopt.click();
    } else {
      await text.fill(who.name);
      await page.getByTestId("field-save").click();
    }
  }
  await page.getByTestId("finish").click();
  await page.getByTestId("confirm-sign").click();
  await expect(page.getByTestId("signer-done")).toBeVisible();
  await shot(page, `signer-${who.name.split(" ")[0]}-5-done`);
  await ctx.close();
}

test("golden path: two sequential signers on mobile, sealed and verified", async ({ page, browser }) => {
  // 1. Sign up
  await page.goto("/signup");
  await page.waitForLoadState("networkidle"); // let the dev server finish compiling and hydrating
  await page.getByLabel("Full name").fill(owner.name);
  await page.getByLabel("Work email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByTestId("verify-email-banner")).toBeVisible();
  await shot(page, "dashboard-empty");
  // Confirm the address from the email (sending requires it)
  const verifyMail = await waitForMail(owner.email, /Confirm your email/);
  await page.goto(verifyMail.Text.match(/https?:\/\/\S+verify-email\S+/)![0]);
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByTestId("verify-email-banner")).toHaveCount(0);

  // 2. Upload
  await page.goto("/envelopes/new");
  await page.getByTestId("file-input").setInputFiles(SAMPLE);
  await page.getByTestId("upload-continue").click();
  await expect(page).toHaveURL(/\/envelopes\/[^/]+\/edit/);
  const envelopeId = page.url().split("/envelopes/")[1].split("/")[0];

  // 3. Recipients (sequential by default)
  const r0 = page.getByTestId("recipient-0");
  await r0.getByLabel("Recipient name").fill(signer1.name);
  await r0.getByLabel("Recipient email").fill(signer1.email);
  await page.getByRole("button", { name: "Add recipient" }).click();
  const r1 = page.getByTestId("recipient-1");
  await r1.getByLabel("Recipient name").fill(signer2.name);
  await r1.getByLabel("Recipient email").fill(signer2.email);
  await expect(r1.getByLabel("Signing order")).toHaveValue("2");

  // 4. Fields: tap palette, tap page (works the same with touch)
  await page.getByRole("tab", { name: "fields" }).click();
  await page.getByTestId("active-recipient-0").click();
  await page.getByTestId("palette-SIGNATURE").click();
  await clickOnPage(page, 1, 0.25, 0.47);
  await page.getByTestId("palette-DATE_SIGNED").click();
  await clickOnPage(page, 1, 0.68, 0.47);
  await page.getByTestId("palette-NAME").click();
  await clickOnPage(page, 1, 0.25, 0.53);
  await page.getByTestId("active-recipient-1").click();
  await page.getByTestId("palette-SIGNATURE").click();
  await clickOnPage(page, 1, 0.25, 0.66);
  await page.getByTestId("palette-DATE_SIGNED").click();
  await clickOnPage(page, 1, 0.68, 0.66);
  await expect(page.locator('[data-field-type="SIGNATURE"]')).toHaveCount(2);
  await shot(page, "editor-fields");

  // Drag a field from the palette with the mouse, then move it.
  await page.getByTestId("active-recipient-0").click();
  await page.locator('[data-page-index="0"]').scrollIntoViewIfNeeded();
  const palette = (await page.getByTestId("palette-TEXT").boundingBox())!;
  const target = (await page.locator('[data-page-index="0"]').boundingBox())!;
  await page.mouse.move(palette.x + palette.width / 2, palette.y + palette.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 200, Math.max(target.y, 0) + 200, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('[data-field-type="TEXT"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Delete field" }).click();
  await expect(page.locator('[data-field-type="TEXT"]')).toHaveCount(0);

  // 5. Send
  await page.getByTestId("send-envelope").click();
  await expect(page).toHaveURL(new RegExp(`/envelopes/${envelopeId}$`));
  await expect(page.getByTestId("recipient-list")).toContainText(signer1.email);

  // Second signer must not get a link before the first signs (sequential).
  await waitForMail(signer1.email, /to sign/);
  await new Promise((r) => setTimeout(r, 1500));
  const early = await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${signer2.email} subject:"to sign"`)}`).then((r) => r.json());
  expect(early.messages_count ?? early.messages?.length ?? 0).toBe(0);

  // 6. Both sign on a phone viewport, in order
  await signOnPhone(browser, signer1, "draw");
  await signOnPhone(browser, signer2, "type");

  // 7. Completion: sealed + audit trail
  await expect
    .poll(async () => {
      await page.reload();
      return page.locator('[data-status]').first().getAttribute("data-status");
    }, { timeout: 60_000, intervals: [1000] })
    .toBe("COMPLETED");
  const trail = page.getByTestId("audit-trail");
  for (const ev of ["envelope.created", "envelope.sent", "recipient.viewed", "recipient.otp_passed", "recipient.consented", "recipient.signed", "document.sealed", "envelope.completed"]) {
    await shot(page, "envelope-completed");
  await expect(trail.locator(`[data-event="${ev}"]`).first()).toBeAttached();
  }
  await expect(page.getByTestId("chain-status")).toContainText("Hash chain intact");
  const sealedSha = (await page.getByTestId("sealed-sha").textContent())!.trim();

  // 8. Emails: everyone gets the sealed PDF
  const completedMails = await Promise.all([owner.email, signer1.email, signer2.email].map((e) => waitForMail(e, /^Completed:/)));
  for (const m of completedMails) {
    expect(m.Attachments.map((a) => a.FileName).join(",")).toMatch(/\(signed\)\.pdf/);
  }
  const att = completedMails[0].Attachments.find((a) => a.FileName.endsWith(".pdf"))!;
  const pdf = await attachment(completedMails[0].ID, att.PartID);
  if (process.env.E2E_SAVE_PDF) writeFileSync(process.env.E2E_SAVE_PDF, pdf);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

  // 9. Public verify page confirms hash and seal
  const verify = await browser.newPage();
  await verify.goto("/verify");
  await verify.getByTestId("verify-input").setInputFiles({ name: "signed.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(verify.getByTestId("verify-result")).toHaveAttribute("data-verdict", "authentic");
  await expect(verify.getByTestId("verify-result")).toContainText(sealedSha);
  await shot(verify, "verify-authentic");

  // ...and a tampered copy fails
  const tampered = Buffer.from(pdf);
  tampered[Math.floor(tampered.length / 2)] ^= 0x01;
  await verify.getByRole("button", { name: "Check another file" }).click();
  await verify.getByTestId("verify-input").setInputFiles({ name: "tampered.pdf", mimeType: "application/pdf", buffer: tampered });
  await expect(verify.getByTestId("verify-result")).toHaveAttribute("data-verdict", "tampered");
});
