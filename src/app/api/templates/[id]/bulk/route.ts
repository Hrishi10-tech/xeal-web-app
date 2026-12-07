import { z } from "zod";
import Papa from "papaparse";
import { randomUUID } from "node:crypto";
import { route, json, parseParams, idSchema, requestContext, badRequest, enforceRateLimit, HttpError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac";
import { requireTemplate } from "@/lib/template-access";
import { envelopeFromTemplate, parseBulkRows, templateRoles } from "@/lib/templates";
import { sendOrSubmit } from "@/lib/envelopes/approval";
import { limitedFormData } from "@/lib/upload";

type Ctx = { params: Promise<{ id: string }> };
const MAX_ROWS = 500;

/** Bulk send: one envelope per CSV row. Columns: "<Role> name", "<Role> email" per role, optional "title". */
export const POST = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requirePermission("envelope:create", req.headers);
  await enforceRateLimit(`bulk:${ctx.org.id}`, 10, 3600);
  const t = await requireTemplate(ctx, id, "use");
  const form = await limitedFormData(req, 2 * 1024 * 1024);
  const file = form.get("file");
  if (!file || typeof file === "string") throw badRequest("Upload a CSV file");
  if (file.size > 2 * 1024 * 1024) throw new HttpError(413, "CSV must be under 2 MB");
  const text = (await file.text()).replace(/^﻿/, "");
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
  if (parsed.data.length === 0) throw badRequest("The CSV has no rows");
  if (parsed.data.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} rows per bulk send`);
  const rows = parseBulkRows(parsed.data, templateRoles(t));
  const invalid = rows.filter((r) => r.error);
  // All-or-nothing validation so a typo on row 300 does not leave a half-sent batch.
  if (invalid.length) {
    return json({ ok: false, errors: invalid.slice(0, 50).map((r) => ({ line: r.line, error: r.error })), invalid: invalid.length }, { status: 400 });
  }
  const batchId = randomUUID();
  const created: string[] = [];
  let submitted = 0;
  const failures: { line: number; error: string }[] = [];
  for (const row of rows) {
    try {
      const env = await envelopeFromTemplate(ctx, t, row.assignments, requestContext(req), { title: row.title, source: "bulk", bulkBatchId: batchId });
      // Members' bulk sends wait for approval; the approver can approve the whole batch at once.
      const r = await sendOrSubmit(ctx, env.id, requestContext(req));
      if (r.submitted) submitted++;
      created.push(env.id);
    } catch (err) {
      failures.push({ line: row.line, error: (err as Error).message });
    }
  }
  return json({ ok: failures.length === 0, batchId, sent: created.length - submitted, submitted, failures });
});
