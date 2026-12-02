import { z } from "zod";
import { route, json, requestContext, enforceRateLimit, HttpError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { listEnvelopes, STATUS_FILTERS } from "@/lib/envelopes/views";
import { createEnvelopeFromPdf } from "@/lib/envelopes/service";
import { readMultipartFile } from "@/lib/upload";
import { docxConverter } from "@/lib/docx";
import { UploadValidationError } from "@/lib/pdf/inspect";

const listSchema = z.object({
  q: z.string().max(100).optional(),
  status: z.enum([...STATUS_FILTERS, "ACTION", "ALL"]).optional(),
  folderId: z.string().max(64).optional(),
  tag: z.string().max(50).optional(),
  page: z.coerce.number().int().min(1).max(10000).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

export const GET = route(async (req) => {
  const ctx = await requirePermission("envelope:read_own", req.headers);
  const q = listSchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const data = await listEnvelopes(ctx, q);
  return json({
    ...data,
    items: data.items.map((e) => ({
      id: e.id,
      title: e.title,
      status: e.status,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
      sentAt: e.sentAt,
      completedAt: e.completedAt,
      expiresAt: e.expiresAt,
      createdBy: e.createdBy.name,
      folder: e.folder,
      tags: e.tags,
      recipients: e.recipients,
    })),
  });
});

/** Upload a PDF (or DOCX, converted) and create a draft envelope. */
export const POST = route(async (req) => {
  const ctx = await requirePermission("envelope:create", req.headers);
  await enforceRateLimit(`upload:${ctx.user.id}`, 60, 3600);
  const { file, form } = await readMultipartFile(req, "file", ["pdf", "docx"]);
  const meta = z
    .object({ title: z.string().max(200).optional(), selfSign: z.enum(["true", "false"]).optional() })
    .parse({ title: form.get("title") ?? undefined, selfSign: form.get("selfSign") ?? undefined });
  let pdf = file.buf;
  if (file.kind === "docx") {
    if (!(await docxConverter.available())) throw new HttpError(415, "DOCX conversion is not available on this server. Upload a PDF.", "docx_unavailable");
    try {
      pdf = await docxConverter.toPdf(file.buf);
    } catch {
      throw new HttpError(422, "The DOCX file could not be converted.", "docx_failed");
    }
  }
  try {
    const envelope = await createEnvelopeFromPdf(
      ctx,
      {
        buf: pdf,
        filename: file.kind === "docx" ? file.filename.replace(/\.docx$/i, ".pdf") : file.filename,
        title: meta.title,
        selfSign: meta.selfSign === "true",
        sourceType: file.kind === "docx" ? "docx" : "pdf",
      },
      requestContext(req),
    );
    return json({ id: envelope.id }, { status: 201 });
  } catch (err) {
    if (err instanceof UploadValidationError) throw new HttpError(422, err.message, "invalid_pdf");
    throw err;
  }
});
