import { z } from "zod";
import { prisma } from "@/lib/db";
import { appendAudit, type AuditContext } from "@/lib/audit";
import { badRequest } from "@/lib/http";
import { userActor } from "@/lib/envelopes/service";
import type { OrgContext } from "@/lib/rbac";
import type { Prisma, Template, RoutingMode } from "@/generated/prisma/client";
import { FIELD_TYPES, RECIPIENT_ROLES } from "@/lib/envelopes/schemas";

export const templateRoleSchema = z.object({
  roleName: z.string().trim().min(1).max(60),
  role: z.enum(RECIPIENT_ROLES),
  routingOrder: z.number().int().min(1).max(50),
  // CC roles keep the person they were created with, so templates and public links copy them automatically.
  fixedName: z.string().nullish(),
  fixedEmail: z.string().nullish(),
});
export const templateFieldSchema = z.object({
  roleName: z.string().min(1).max(60),
  type: z.enum(FIELD_TYPES),
  page: z.number().int().min(0),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  required: z.boolean(),
  label: z.string().nullish(),
  options: z.array(z.string()).optional(),
});
export type TemplateRole = z.infer<typeof templateRoleSchema>;
export type TemplateField = z.infer<typeof templateFieldSchema>;

export function templateRoles(t: Pick<Template, "roles">): TemplateRole[] {
  return z.array(templateRoleSchema).parse(t.roles);
}
export function templateFields(t: Pick<Template, "fields">): TemplateField[] {
  return z.array(templateFieldSchema).parse(t.fields);
}

/** Recipients of a template-editing draft get placeholder addresses on this reserved domain (RFC 2606). */
export const TEMPLATE_PLACEHOLDER_DOMAIN = "@template.xeal.invalid";

/** Roles, fields and document of a prepared draft, in template form. Recipient names become role names. */
async function templateDataFromEnvelope(envelopeId: string) {
  const e = await prisma.envelope.findUniqueOrThrow({
    where: { id: envelopeId },
    include: { documents: true, recipients: { orderBy: [{ routingOrder: "asc" }, { createdAt: "asc" }] }, fields: true },
  });
  if (e.recipients.length === 0) throw badRequest("Add at least one recipient (it becomes a role) before saving a template.");
  const seen = new Set<string>();
  const roleNameOf = new Map<string, string>();
  e.recipients.forEach((r, i) => {
    let roleName = (r.roleName || r.name || `Role ${i + 1}`).trim().slice(0, 60);
    while (seen.has(roleName.toLowerCase())) roleName = `${roleName} ${i + 1}`;
    seen.add(roleName.toLowerCase());
    roleNameOf.set(r.id, roleName);
  });
  const doc = e.documents[0];
  return {
    envelope: e,
    data: {
      title: e.title,
      message: e.message,
      routing: e.routing,
      documentKey: doc.storageKey,
      documentSha256: doc.sha256,
      documentName: doc.name,
      pageCount: doc.pageCount,
      pages: doc.pages as Prisma.InputJsonValue,
      roles: e.recipients.map((r) => ({
        roleName: roleNameOf.get(r.id)!,
        role: r.role,
        routingOrder: r.routingOrder,
        // Placeholder addresses used while editing a template are never kept as fixed people.
        ...(r.role === "CC" && !r.email.endsWith(TEMPLATE_PLACEHOLDER_DOMAIN) ? { fixedName: r.name, fixedEmail: r.email } : {}),
      })),
      fields: e.fields.map((f) => ({
        roleName: roleNameOf.get(f.recipientId)!,
        type: f.type,
        page: f.page,
        x: f.x,
        y: f.y,
        w: f.w,
        h: f.h,
        required: f.required,
        label: f.label,
        options: f.options,
      })),
    },
  };
}

/** Turns a prepared draft into a reusable template. */
export async function templateFromEnvelope(ctx: OrgContext, envelopeId: string, name: string) {
  const { data } = await templateDataFromEnvelope(envelopeId);
  return prisma.template.create({ data: { orgId: ctx.org.id, createdById: ctx.user.id, name: name.slice(0, 120), ...data } });
}

/** Opens a template in the editor: a hidden-on-apply draft whose recipients are the roles (placeholder addresses). */
export async function templateEditDraft(ctx: OrgContext, t: Template, reqCtx: AuditContext) {
  const roles = templateRoles(t);
  const assignments = roles.map((r, i) => ({
    roleName: r.roleName,
    name: r.fixedName && r.fixedEmail ? r.fixedName : r.roleName,
    email: r.fixedEmail || `${r.roleName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "role"}-${i + 1}${TEMPLATE_PLACEHOLDER_DOMAIN}`,
  }));
  return envelopeFromTemplate(ctx, t, assignments, reqCtx, { source: "template_edit" });
}

/** Writes an edited draft back into its template and discards the draft. */
export async function applyTemplateEdit(t: Template, envelopeId: string) {
  const { envelope, data } = await templateDataFromEnvelope(envelopeId);
  if (envelope.templateId !== t.id || envelope.source !== "template_edit" || envelope.status !== "DRAFT") throw badRequest("This draft is not an edit of that template.");
  await prisma.$transaction([
    prisma.template.update({ where: { id: t.id }, data }),
    prisma.envelope.update({ where: { id: envelopeId }, data: { discardedAt: new Date() } }),
  ]);
}

export interface RoleAssignment {
  roleName: string;
  name: string;
  email: string;
}

/** Creates a DRAFT envelope from a template with people assigned to its roles. */
export async function envelopeFromTemplate(
  ctx: OrgContext,
  t: Template,
  assignments: RoleAssignment[],
  reqCtx: AuditContext,
  opts: { title?: string; source?: string; bulkBatchId?: string } = {},
) {
  const roles = templateRoles(t);
  const fields = templateFields(t);
  const byRole = new Map(assignments.map((a) => [a.roleName.toLowerCase(), a]));
  for (const r of roles) {
    const given = byRole.get(r.roleName.toLowerCase());
    if ((!given || !given.email.trim()) && r.fixedEmail) byRole.set(r.roleName.toLowerCase(), { roleName: r.roleName, name: r.fixedName || r.roleName, email: r.fixedEmail });
  }
  for (const r of roles) {
    const a = byRole.get(r.roleName.toLowerCase());
    if (!a || !a.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())) {
      throw badRequest(`Provide a name and valid email for the "${r.roleName}" role.`);
    }
  }
  return prisma.$transaction(async (tx) => {
    const env = await tx.envelope.create({
      data: {
        orgId: ctx.org.id,
        createdById: ctx.user.id,
        title: (opts.title || t.title).slice(0, 200),
        message: t.message,
        routing: t.routing as RoutingMode,
        templateId: t.id,
        part11: ctx.org.part11Enabled,
        source: opts.source ?? "template",
        bulkBatchId: opts.bulkBatchId,
        documents: {
          create: {
            orgId: ctx.org.id,
            name: t.documentName,
            storageKey: t.documentKey,
            sha256: t.documentSha256,
            sizeBytes: 0,
            pageCount: t.pageCount,
            pages: t.pages as Prisma.InputJsonValue,
          },
        },
      },
    });
    const idByRole = new Map<string, string>();
    for (const r of roles) {
      const a = byRole.get(r.roleName.toLowerCase())!;
      const rec = await tx.recipient.create({
        data: {
          envelopeId: env.id,
          name: a.name.trim().slice(0, 100),
          email: a.email.trim().toLowerCase(),
          role: r.role,
          routingOrder: r.routingOrder,
          roleName: r.roleName,
        },
      });
      idByRole.set(r.roleName, rec.id);
    }
    if (fields.length) {
      await tx.field.createMany({
        data: fields.map((f) => ({
          envelopeId: env.id,
          recipientId: idByRole.get(f.roleName)!,
          type: f.type,
          page: f.page,
          x: f.x,
          y: f.y,
          w: f.w,
          h: f.h,
          required: f.required,
          label: f.label ?? null,
          options: f.options ?? [],
        })),
      });
    }
    await appendAudit(env.id, "envelope.created", userActor(ctx), reqCtx, { templateId: t.id, template: t.name, source: opts.source ?? "template" }, tx);
    await appendAudit(env.id, "document.uploaded", userActor(ctx), reqCtx, { name: t.documentName, sha256: t.documentSha256, pages: t.pageCount, fromTemplate: true }, tx);
    return env;
  });
}

/** Org context acting as the template owner (used by public links and the API). */
export async function ownerContext(t: Template): Promise<OrgContext> {
  const [user, org, m] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: t.createdById } }),
    prisma.org.findUniqueOrThrow({ where: { id: t.orgId } }),
    prisma.membership.findUnique({ where: { orgId_userId: { orgId: t.orgId, userId: t.createdById } } }),
  ]);
  return {
    user: { id: user.id, email: user.email, name: user.name, twoFactorEnabled: Boolean(user.twoFactorEnabled), emailVerified: user.emailVerified },
    sessionId: "system",
    org: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      part11Enabled: org.part11Enabled,
      sessionTimeoutMinutes: org.sessionTimeoutMinutes,
      brandSenderName: org.brandSenderName,
      brandLogoKey: org.brandLogoKey,
    },
    role: m?.role === "SUPER_ADMIN" && !user.emailVerified ? "ADMIN" : (m?.role ?? "MEMBER"),
  };
}

// ───────────── CSV bulk send ─────────────

/** Expected CSV header: for each role R, columns "R name" and "R email". Optional "title". */
export function bulkCsvHeader(roles: TemplateRole[]) {
  return [...roles.filter((r) => !r.fixedEmail).flatMap((r) => [`${r.roleName} name`, `${r.roleName} email`]), "title"];
}

export function parseBulkRows(rows: Record<string, string>[], roles: TemplateRole[]) {
  const norm = (s: string) => s.trim().toLowerCase();
  return rows.map((row, i) => {
    const lookup = new Map(Object.entries(row).map(([k, v]) => [norm(k), (v ?? "").trim()]));
    const assignments: RoleAssignment[] = roles.map((r) => ({
      roleName: r.roleName,
      name: lookup.get(norm(`${r.roleName} name`)) || r.fixedName || "",
      email: lookup.get(norm(`${r.roleName} email`)) || r.fixedEmail || "",
    }));
    const missing = assignments.filter((a) => !a.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)).map((a) => a.roleName);
    return { line: i + 2, assignments, title: lookup.get("title") || undefined, error: missing.length ? `Missing or invalid name/email for: ${missing.join(", ")}` : null };
  });
}
