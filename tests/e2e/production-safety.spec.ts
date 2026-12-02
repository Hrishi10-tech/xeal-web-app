import { test, expect, devices } from "@playwright/test";
import { BASE, uid, signUpVerified, createDraft, verifyFromEmail } from "./helpers";

for (const viewport of ["desktop", "phone"] as const) {
  test(`unverified users see the banner and cannot send until they confirm (${viewport})`, async ({ browser }) => {
    const id = uid();
    const user = { name: "Una Verified", email: `unverified-${id}@e2e.xeal.test`, password: "unverified-password-1" };
    const ctx = await browser.newContext(viewport === "phone" ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 860 } });
    const signup = await ctx.request.post(`${BASE}/api/auth/sign-up/email`, { data: user, headers: { Origin: BASE } });
    expect(signup.ok()).toBe(true);
    const page = await ctx.newPage();
    await page.goto("/dashboard");
    await expect(page.getByTestId("verify-email-banner")).toBeVisible();

    const { id: envId } = await createDraft(ctx.request, {
      title: "Needs verification",
      routing: "SEQUENTIAL",
      recipients: [{ key: "a", name: "Someone", email: `someone-${id}@e2e.xeal.test`, role: "SIGNER", routingOrder: 1 }],
    });
    const blocked = await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } });
    expect(blocked.status()).toBe(403);
    expect((await blocked.json()).code).toBe("email_unverified");
    const keyBlocked = await ctx.request.post(`${BASE}/api/org/api-keys`, { data: { name: "nope" }, headers: { Origin: BASE } });
    expect(keyBlocked.status()).toBe(403);

    await verifyFromEmail(ctx.request, user.email);
    await page.reload();
    await expect(page.getByTestId("verify-email-banner")).toHaveCount(0);
    expect((await ctx.request.post(`${BASE}/api/envelopes/${envId}/send`, { headers: { Origin: BASE } })).ok()).toBe(true);
    await ctx.close();
  });
}

test("oversized uploads are rejected while streaming, even without Content-Length", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Big File", email: `big-${id}@e2e.xeal.test`, password: "big-file-password-1" });
  const cookies = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const boundary = "----xealtest";
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.7\n`);
  const chunk = Buffer.alloc(1024 * 1024, 0x20);
  let sent = 0;
  // A chunked stream (no Content-Length) of 40 MB; the limit is 25 MB.
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === 0) controller.enqueue(head);
      if (sent >= 40) {
        controller.enqueue(Buffer.from(`\r\n--${boundary}--\r\n`));
        controller.close();
        return;
      }
      controller.enqueue(chunk);
      sent++;
    },
  });
  const res = await fetch(`${BASE}/api/envelopes`, {
    method: "POST",
    headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, cookie: cookies, Origin: BASE },
    body,
    duplex: "half",
  } as RequestInit).catch((e) => ({ status: -1, statusText: String(e) }) as Response);
  expect(res.status).toBe(413);
  // The server stopped reading well before the whole body.
  expect(sent).toBeLessThan(40);
  await ctx.close();
});

test("discarded drafts disappear from lists and return 404", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Dee Discard", email: `discard-${id}@e2e.xeal.test`, password: "discard-password-1" });
  const { id: envId } = await createDraft(ctx.request, { title: `Throwaway ${id}`, routing: "SEQUENTIAL", recipients: [] });
  expect((await ctx.request.delete(`${BASE}/api/envelopes/${envId}`, { headers: { Origin: BASE } })).ok()).toBe(true);
  expect((await ctx.request.get(`${BASE}/api/envelopes/${envId}`)).status()).toBe(404);
  const list = await (await ctx.request.get(`${BASE}/api/envelopes?status=ALL`)).json();
  expect(list.items.map((e: { id: string }) => e.id)).not.toContain(envId);
  const voided = await (await ctx.request.get(`${BASE}/api/envelopes?status=VOIDED`)).json();
  expect(voided.total).toBe(0);
  await ctx.close();
});

test("pages carry a nonce CSP and render without CSP violations, hydration errors or page errors", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  // Signed in, with a webhook and an API key so Settings renders every section
  await signUpVerified(ctx, { name: "Hy Drate", email: `hydrate-${id}@e2e.xeal.test`, password: "hydrate-password-1" });
  const { id: envId } = await createDraft(ctx.request, { title: `Hydrate ${id}`, routing: "SEQUENTIAL", recipients: [{ key: "a", name: "Hy Signer", email: `hydrate-s-${id}@e2e.xeal.test`, role: "SIGNER", routingOrder: 1 }] });
  await ctx.request.post(`${BASE}/api/org/api-keys`, { data: { name: "hydration check" }, headers: { Origin: BASE } });
  const page = await ctx.newPage();
  const problems: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to|Hydration failed|did not match|hydration mismatch/i.test(m.text())) problems.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message.slice(0, 300)}`));
  for (const path of ["/", "/verify", "/dashboard", "/templates", "/settings", `/envelopes/${envId}/edit`, "/envelopes/new"]) {
    const res = await page.goto(path);
    const csp = res!.headers()["content-security-policy"];
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    await page.locator("html[data-hydrated]").waitFor({ state: "attached" });
    await page.waitForLoadState("networkidle");
  }
  const anon = await browser.newPage();
  anon.on("console", (m) => {
    if (/Content Security Policy|Refused to|Hydration failed/i.test(m.text())) problems.push(m.text().slice(0, 300));
  });
  for (const path of ["/login", "/signup", "/forgot-password"]) {
    await anon.goto(path);
    await anon.locator("html[data-hydrated]").waitFor({ state: "attached" });
    await anon.waitForLoadState("networkidle");
  }
  expect(problems).toEqual([]);
  await anon.close();
  await ctx.close();
});

test("files are served through the app: signed, ranged, typed and never cached", async ({ browser }) => {
  const id = uid();
  const ctx = await browser.newContext();
  await signUpVerified(ctx, { name: "Fil Es", email: `files-${id}@e2e.xeal.test`, password: "files-password-1" });
  const { id: envId } = await createDraft(ctx.request, { title: `Files ${id}`, routing: "SEQUENTIAL", recipients: [] });
  const { url } = await (await ctx.request.get(`${BASE}/api/envelopes/${envId}/document`)).json();
  // Same origin as the app, whatever the storage driver
  expect(new URL(url).origin).toBe(new URL(BASE).origin);
  expect(new URL(url).pathname).toBe("/api/files");

  const anon = await browser.newContext(); // the signed URL is the credential, no session needed
  const full = await anon.request.get(url);
  expect(full.status()).toBe(200);
  expect(full.headers()["content-type"]).toBe("application/pdf");
  expect(full.headers()["cache-control"]).toBe("no-store");
  expect(full.headers()["accept-ranges"]).toBe("bytes");
  // Next strips Content-Length from route-handler responses (chunked instead); Content-Range carries the size.
  const size = (await full.body()).length;
  expect(size).toBeGreaterThan(100);

  const part = await anon.request.get(url, { headers: { Range: "bytes=0-4" } });
  expect(part.status()).toBe(206);
  expect(part.headers()["content-range"]).toBe(`bytes 0-4/${size}`);
  expect((await part.body()).toString()).toBe("%PDF-");
  const tail = await anon.request.get(url, { headers: { Range: `bytes=${size}-` } });
  expect(tail.status()).toBe(416);
  expect(tail.headers()["content-range"]).toBe(`bytes */${size}`);
  const head = await anon.request.head(url);
  expect(head.status()).toBe(200);
  expect(head.headers()["content-type"]).toBe("application/pdf");
  expect((await head.body()).length).toBe(0);

  const u = new URL(url);
  u.searchParams.set("t", "text/html");
  expect((await anon.request.get(u.toString())).status()).toBe(403);
  u.searchParams.set("e", "1");
  expect((await anon.request.get(u.toString())).status()).toBe(403);
  await anon.close();
  await ctx.close();
});
