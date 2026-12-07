/**
 * Pure routing logic (unit-tested). Decides who may act now and what the envelope status is.
 *
 * Model:
 *  - SEQUENTIAL: recipients act in ascending routingOrder. Recipients sharing an order act in parallel
 *    (a "routing group"). A group opens only when every signer/approver in all lower groups is COMPLETED.
 *  - PARALLEL: every signer/approver acts at once; routingOrder is ignored.
 *  - CC recipients never act. They are notified at send and receive the final PDF at completion.
 */

export type RRole = "SIGNER" | "APPROVER" | "CC";
export type RStatus = "CREATED" | "SENT" | "VIEWED" | "COMPLETED" | "DECLINED";
export type EStatus = "DRAFT" | "AWAITING_APPROVAL" | "SENT" | "VIEWED" | "PARTIALLY_SIGNED" | "COMPLETED" | "DECLINED" | "VOIDED" | "EXPIRED";

export interface RoutingRecipient {
  id: string;
  role: RRole;
  routingOrder: number;
  status: RStatus;
}

export const isActor = (r: Pick<RoutingRecipient, "role">) => r.role !== "CC";

/** The routing order currently open in a sequential envelope, or null if all actors are done. */
export function currentOrder(recipients: RoutingRecipient[]): number | null {
  const pending = recipients.filter((r) => isActor(r) && r.status !== "COMPLETED");
  if (pending.length === 0) return null;
  return Math.min(...pending.map((r) => r.routingOrder));
}

/** Recipients who are allowed to act right now. */
export function activeRecipients(mode: "SEQUENTIAL" | "PARALLEL", recipients: RoutingRecipient[]): RoutingRecipient[] {
  if (recipients.some((r) => r.status === "DECLINED")) return [];
  const open = recipients.filter((r) => isActor(r) && r.status !== "COMPLETED");
  if (mode === "PARALLEL") return open;
  const order = currentOrder(recipients);
  if (order === null) return [];
  return open.filter((r) => r.routingOrder === order);
}

/** Recipients that must be notified now (active but never notified). */
export function recipientsToNotify(mode: "SEQUENTIAL" | "PARALLEL", recipients: RoutingRecipient[]): RoutingRecipient[] {
  return activeRecipients(mode, recipients).filter((r) => r.status === "CREATED");
}

export function canRecipientAct(mode: "SEQUENTIAL" | "PARALLEL", recipients: RoutingRecipient[], recipientId: string): boolean {
  return activeRecipients(mode, recipients).some((r) => r.id === recipientId);
}

export function allActorsComplete(recipients: RoutingRecipient[]): boolean {
  const actors = recipients.filter(isActor);
  return actors.length > 0 && actors.every((r) => r.status === "COMPLETED");
}

/**
 * Derived envelope status for an envelope in flight. Terminal statuses (VOIDED, EXPIRED, COMPLETED,
 * DECLINED) and DRAFT are sticky and passed through.
 */
export function deriveStatus(current: EStatus, recipients: RoutingRecipient[]): EStatus {
  if (current === "DRAFT" || current === "AWAITING_APPROVAL" || current === "VOIDED" || current === "EXPIRED" || current === "COMPLETED") return current;
  if (recipients.some((r) => r.status === "DECLINED")) return "DECLINED";
  const actors = recipients.filter(isActor);
  const done = actors.filter((r) => r.status === "COMPLETED").length;
  if (actors.length > 0 && done === actors.length) return "COMPLETED";
  if (done > 0) return "PARTIALLY_SIGNED";
  if (actors.some((r) => r.status === "VIEWED")) return "VIEWED";
  return "SENT";
}

export interface RoutingValidationError {
  message: string;
}

/** Validates a recipient list before sending. */
export function validateRecipients(
  recipients: { email: string; name: string; role: RRole; routingOrder: number }[],
  fields: { recipientIndex: number; type: string }[],
): RoutingValidationError[] {
  const errors: RoutingValidationError[] = [];
  const actors = recipients.filter(isActor);
  if (actors.length === 0) errors.push({ message: "Add at least one signer or approver." });
  recipients.forEach((r, i) => {
    if (r.routingOrder < 1) errors.push({ message: `Recipient ${i + 1}: routing order must be 1 or more.` });
    if (r.role === "SIGNER" && !fields.some((f) => f.recipientIndex === i && f.type === "SIGNATURE")) {
      errors.push({ message: `${r.name || r.email} is a signer but has no signature field.` });
    }
    if (r.role === "CC" && fields.some((f) => f.recipientIndex === i)) {
      errors.push({ message: `${r.name || r.email} is CC and cannot be assigned fields.` });
    }
  });
  return errors;
}
