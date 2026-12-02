import { z } from "zod";

export const FIELD_TYPES = ["SIGNATURE", "INITIALS", "DATE_SIGNED", "NAME", "EMAIL", "COMPANY", "TEXT", "CHECKBOX", "DROPDOWN"] as const;
export const RECIPIENT_ROLES = ["SIGNER", "APPROVER", "CC"] as const;

const frac = z.number().min(0).max(1);

export const draftRecipientSchema = z.object({
  key: z.string().min(1).max(64),
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1, "Recipient name is required").max(100),
  email: z.string().trim().toLowerCase().email("Invalid email").max(254),
  role: z.enum(RECIPIENT_ROLES),
  routingOrder: z.number().int().min(1).max(50),
  accessCode: z.string().trim().min(4).max(32).nullish(),
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in international format, e.g. +14155550123")
    .nullish()
    .or(z.literal("").transform(() => null)),
  keepAccessCode: z.boolean().optional(),
});

export const draftFieldSchema = z.object({
  recipientKey: z.string().min(1).max(64),
  type: z.enum(FIELD_TYPES),
  page: z.number().int().min(0).max(1000),
  x: frac,
  y: frac,
  w: z.number().min(0.005).max(1),
  h: z.number().min(0.005).max(1),
  required: z.boolean(),
  label: z.string().max(100).nullish(),
  options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
});

export const draftSchema = z.object({
  title: z.string().trim().min(1).max(200),
  message: z.string().max(5000).nullish(),
  routing: z.enum(["SEQUENTIAL", "PARALLEL"]),
  expiresAt: z.coerce.date().nullish(),
  reminderEveryDays: z.number().int().min(1).max(30).nullish(),
  notifyOnSign: z.boolean().optional(),
  recipients: z.array(draftRecipientSchema).max(50),
  fields: z.array(draftFieldSchema).max(500),
  folderId: z.string().max(64).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

export type DraftPayload = z.infer<typeof draftSchema>;
