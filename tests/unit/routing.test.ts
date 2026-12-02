import { describe, it, expect } from "vitest";
import {
  activeRecipients,
  recipientsToNotify,
  canRecipientAct,
  currentOrder,
  deriveStatus,
  allActorsComplete,
  validateRecipients,
  type RoutingRecipient,
} from "@/lib/routing";

const r = (id: string, routingOrder: number, status: RoutingRecipient["status"] = "CREATED", role: RoutingRecipient["role"] = "SIGNER"): RoutingRecipient => ({
  id,
  routingOrder,
  status,
  role,
});

describe("sequential routing", () => {
  it("opens only the lowest order first", () => {
    const rs = [r("a", 1), r("b", 2), r("c", 3)];
    expect(activeRecipients("SEQUENTIAL", rs).map((x) => x.id)).toEqual(["a"]);
    expect(canRecipientAct("SEQUENTIAL", rs, "b")).toBe(false);
  });

  it("advances to the next order when the current group completes", () => {
    const rs = [r("a", 1, "COMPLETED"), r("b", 2), r("c", 3)];
    expect(currentOrder(rs)).toBe(2);
    expect(recipientsToNotify("SEQUENTIAL", rs).map((x) => x.id)).toEqual(["b"]);
  });

  it("treats recipients sharing an order as a parallel group", () => {
    const rs = [r("a", 1, "COMPLETED"), r("b", 2, "SENT"), r("c", 2), r("d", 3)];
    expect(activeRecipients("SEQUENTIAL", rs).map((x) => x.id).sort()).toEqual(["b", "c"]);
    expect(recipientsToNotify("SEQUENTIAL", rs).map((x) => x.id)).toEqual(["c"]);
  });

  it("does not open the next group until every member of the current group is done", () => {
    const rs = [r("a", 1, "COMPLETED"), r("b", 1, "VIEWED"), r("c", 2)];
    expect(canRecipientAct("SEQUENTIAL", rs, "c")).toBe(false);
  });

  it("ignores CC recipients for routing", () => {
    const rs = [r("cc", 1, "SENT", "CC"), r("a", 2)];
    expect(currentOrder(rs)).toBe(2);
    expect(activeRecipients("SEQUENTIAL", rs).map((x) => x.id)).toEqual(["a"]);
  });

  it("stops routing after a decline", () => {
    const rs = [r("a", 1, "DECLINED"), r("b", 2)];
    expect(activeRecipients("SEQUENTIAL", rs)).toEqual([]);
  });
});

describe("parallel routing", () => {
  it("opens every signer and approver at once", () => {
    const rs = [r("a", 1), r("b", 5), r("c", 9, "CREATED", "APPROVER"), r("cc", 1, "CREATED", "CC")];
    expect(activeRecipients("PARALLEL", rs).map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("excludes completed recipients", () => {
    const rs = [r("a", 1, "COMPLETED"), r("b", 1, "SENT")];
    expect(activeRecipients("PARALLEL", rs).map((x) => x.id)).toEqual(["b"]);
  });
});

describe("status derivation", () => {
  it("passes through draft and terminal states", () => {
    for (const s of ["DRAFT", "VOIDED", "EXPIRED", "COMPLETED"] as const) expect(deriveStatus(s, [r("a", 1, "COMPLETED")])).toBe(s);
  });
  it("goes SENT → VIEWED → PARTIALLY_SIGNED → COMPLETED", () => {
    expect(deriveStatus("SENT", [r("a", 1, "SENT"), r("b", 2)])).toBe("SENT");
    expect(deriveStatus("SENT", [r("a", 1, "VIEWED"), r("b", 2)])).toBe("VIEWED");
    expect(deriveStatus("VIEWED", [r("a", 1, "COMPLETED"), r("b", 2, "SENT")])).toBe("PARTIALLY_SIGNED");
    expect(deriveStatus("PARTIALLY_SIGNED", [r("a", 1, "COMPLETED"), r("b", 2, "COMPLETED")])).toBe("COMPLETED");
  });
  it("any decline declines the envelope", () => {
    expect(deriveStatus("PARTIALLY_SIGNED", [r("a", 1, "COMPLETED"), r("b", 2, "DECLINED")])).toBe("DECLINED");
  });
  it("CCs do not block completion", () => {
    const rs = [r("a", 1, "COMPLETED"), r("cc", 2, "SENT", "CC")];
    expect(allActorsComplete(rs)).toBe(true);
    expect(deriveStatus("SENT", rs)).toBe("COMPLETED");
  });
  it("an envelope with only CCs is never complete", () => {
    expect(allActorsComplete([r("cc", 1, "SENT", "CC")])).toBe(false);
  });
});

describe("validation", () => {
  it("requires a signature field per signer and forbids fields on CC", () => {
    const errs = validateRecipients(
      [
        { email: "a@x.com", name: "A", role: "SIGNER", routingOrder: 1 },
        { email: "b@x.com", name: "B", role: "CC", routingOrder: 1 },
      ],
      [{ recipientIndex: 1, type: "TEXT" }],
    );
    expect(errs.map((e) => e.message).join(" ")).toMatch(/no signature field/);
    expect(errs.map((e) => e.message).join(" ")).toMatch(/CC and cannot be assigned/);
  });
  it("requires at least one actor", () => {
    expect(validateRecipients([{ email: "b@x.com", name: "B", role: "CC", routingOrder: 1 }], [])[0].message).toMatch(/at least one/);
  });
  it("approvers need no signature field", () => {
    expect(validateRecipients([{ email: "a@x.com", name: "A", role: "APPROVER", routingOrder: 1 }], [])).toEqual([]);
  });
});
