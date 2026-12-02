import { z } from "zod";
import { route, json, parseJson, enforceRateLimit } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { readMultipartFile } from "@/lib/upload";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { sha256Hex } from "@/lib/crypto";

/** Upload an org logo (PNG/JPG ≤ 1 MB, magic bytes checked). Shown on signer pages and in emails. */
export const POST = route(async (req) => {
  const ctx = await requirePermission("org:manage_settings", req.headers);
  await enforceRateLimit(`logo:${ctx.org.id}`, 20, 3600);
  const { file } = await readMultipartFile(req, "file", ["png", "jpg"], 1024 * 1024);
  const ext = file.kind === "jpg" ? "jpg" : "png";
  const key = `branding/${ctx.org.id}/${sha256Hex(file.buf).slice(0, 24)}.${ext}`;
  const s = storage();
  if (!(await s.exists(key))) await s.put(key, file.buf, { contentType: ext === "jpg" ? "image/jpeg" : "image/png" });
  await prisma.org.update({ where: { id: ctx.org.id }, data: { brandLogoKey: key } });
  return json({ ok: true });
});

export const PATCH = route(async (req) => {
  const ctx = await requirePermission("org:manage_settings", req.headers);
  const { senderName, resetLogo } = await parseJson(req, z.object({ senderName: z.string().trim().max(100).nullable().optional(), resetLogo: z.boolean().optional() }));
  await prisma.org.update({
    where: { id: ctx.org.id },
    data: { brandSenderName: senderName === undefined ? undefined : senderName || null, brandLogoKey: resetLogo ? null : undefined },
  });
  return json({ ok: true });
});
