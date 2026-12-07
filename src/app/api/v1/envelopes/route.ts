import { z } from "zod";
import { route, json, requestContext, HttpError, badRequest, forbidden } from "@/lib/http";
import { requireApiKey } from "@/lib/api-auth";
import { can } from "@/lib/rbac";
import { listEnvelopes, STATUS_FILTERS } from "@/lib/envelopes/views";
import { createEnvelopeFromPdf, saveDraft } from "@/lib/envelopes/service";
import { sendOrSubmit } from "@/lib/envelopes/approval";
import { readMultipartFile } from "@/lib/upload";
import { draftSchema } from "@/lib/envelopes/schemas";
import { apiEnvelope } from "@/lib/api-v1";
import { UploadValidationError } from "@/lib/pdf/inspect";
import { prisma } from "@/lib/db";

/**
 * GET  /api/v1/envelopes?status=&q=&page=
 * POST /api/v1/envelopes  multipart: file=<pdf>, data=<JSON draft + {"send": true}>
 */
export const GET = route(async (req) => {
  const ctx = await requireApiKey(req);
  const q = z
    .object({ q: z.string().max(100).optional(), status: z.enum([...STATUS_FILTERS, "ACTION", "ALL"]).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(100).optional() })
    .parse(Object.fromEntries(new URL(req.url).searchParams));
  const data = await listEnvelopes(ctx, q);
  return json({
    page: data.page,
    pageSize: data.pageSize,
    total: data.total,
    items: data.items.map((e) => ({ id: e.id, title: e.title, status: e.status, createdAt: e.createdAt, completedAt: e.completedAt, recipients: e.recipients })),
  });
});

const createData = draftSchema.extend({ send: z.boolean().default(false) });

export const POST = route(async (req) => {
  const ctx = await requireApiKey(req);
  if (!can(ctx.role, "envelope:create")) throw forbidden();
  const { file, form } = await readMultipartFile(req, "file", ["pdf"]);
  const rawData = form.get("data");
  if (typeof rawData !== "string") throw badRequest('Missing "data" field (JSON)');
  let data: z.infer<typeof createData>;
  try {
    data = createData.parse(JSON.parse(rawData));
  } catch (err) {
    if (err instanceof SyntaxError) throw badRequest('"data" is not valid JSON');
    throw err;
  }
  let envelopeId: string;
  try {
    const env = await createEnvelopeFromPdf(ctx, { buf: file.buf, filename: file.filename, title: data.title, source: "api" }, requestContext(req));
    envelopeId = env.id;
    const doc = await prisma.document.findFirstOrThrow({ where: { envelopeId } });
    await saveDraft(env, data, doc.pageCount);
  } catch (err) {
    if (err instanceof UploadValidationError) throw new HttpError(422, err.message, "invalid_pdf");
    throw err;
  }
  if (data.send) await sendOrSubmit(ctx, envelopeId, requestContext(req));
  return json(await apiEnvelope(envelopeId), { status: 201 });
});
