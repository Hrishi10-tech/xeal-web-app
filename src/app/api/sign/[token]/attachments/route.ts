import { z } from "zod";
import { route, json, parseParams, requestContext, enforceRateLimit, badRequest } from "@/lib/http";
import { loadSignerContext, requireConsent } from "@/lib/signer";
import { readMultipartFile } from "@/lib/upload";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { sha256Hex } from "@/lib/crypto";
import { appendAudit } from "@/lib/audit";
import { recipientActor } from "@/lib/envelopes/service";
import { safeFilename } from "@/lib/utils-server";

type Ctx = { params: Promise<{ token: string }> };
const MAX_FILES = 5;
const CT = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg" } as const;

/** Signer attachments (e.g. ID copy, supporting documents): PDF/PNG/JPG up to 10 MB, 5 per signer. */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireConsent(c);
  await enforceRateLimit(`attach:${c.recipient.id}`, 20, 3600);
  const count = await prisma.signerAttachment.count({ where: { recipientId: c.recipient.id } });
  if (count >= MAX_FILES) throw badRequest(`At most ${MAX_FILES} attachments`);
  const { file } = await readMultipartFile(req, "file", ["pdf", "png", "jpg"], 10 * 1024 * 1024);
  const sha = sha256Hex(file.buf);
  const kind = file.kind as keyof typeof CT;
  const key = `attachments/${c.envelope.orgId}/${c.envelope.id}/${c.recipient.id}/${sha}.${kind}`;
  const s = storage();
  if (!(await s.exists(key))) await s.put(key, file.buf, { contentType: CT[kind], immutable: true });
  const a = await prisma.signerAttachment.create({
    data: { recipientId: c.recipient.id, name: safeFilename(file.filename), storageKey: key, sha256: sha, sizeBytes: file.buf.length, contentType: CT[kind] },
  });
  await appendAudit(c.envelope.id, "recipient.attachment_added", recipientActor(c.recipient), requestContext(req), { name: a.name, sha256: sha, bytes: a.sizeBytes });
  return json({ id: a.id, name: a.name, sizeBytes: a.sizeBytes }, { status: 201 });
});

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { token } = parseParams(await p, z.object({ token: z.string().min(20).max(100) }));
  const c = await loadSignerContext(token);
  requireConsent(c);
  const items = await prisma.signerAttachment.findMany({ where: { recipientId: c.recipient.id }, select: { id: true, name: true, sizeBytes: true } });
  return json({ items });
});
