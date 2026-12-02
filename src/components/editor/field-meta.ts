import type { IconName } from "@/components/app/icons";

export type FieldType = "SIGNATURE" | "INITIALS" | "DATE_SIGNED" | "NAME" | "EMAIL" | "COMPANY" | "TEXT" | "CHECKBOX" | "DROPDOWN";

export const FIELD_META: Record<FieldType, { label: string; icon: IconName; w: number; h: number; square?: boolean }> = {
  SIGNATURE: { label: "Signature", icon: "signature", w: 0.26, h: 0.06 },
  INITIALS: { label: "Initials", icon: "initials", w: 0.1, h: 0.05 },
  DATE_SIGNED: { label: "Date signed", icon: "calendar", w: 0.18, h: 0.03 },
  NAME: { label: "Name", icon: "user", w: 0.24, h: 0.03 },
  EMAIL: { label: "Email", icon: "mail", w: 0.28, h: 0.03 },
  COMPANY: { label: "Company", icon: "building", w: 0.24, h: 0.03 },
  TEXT: { label: "Text", icon: "text", w: 0.24, h: 0.03 },
  CHECKBOX: { label: "Checkbox", icon: "checkbox", w: 0.03, h: 0.03, square: true },
  DROPDOWN: { label: "Dropdown", icon: "dropdown", w: 0.22, h: 0.03 },
};

export const FIELD_ORDER: FieldType[] = ["SIGNATURE", "INITIALS", "DATE_SIGNED", "NAME", "EMAIL", "COMPANY", "TEXT", "CHECKBOX", "DROPDOWN"];
