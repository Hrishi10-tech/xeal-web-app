import { z } from "zod";
import { route, json, parseParams, idSchema } from "@/lib/http";
import { requireOrg, requireEnvelope } from "@/lib/rbac";
import { loadChain } from "@/lib/audit";
import { verifyChain } from "@/lib/audit-chain";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route<Ctx>(async (req, { params: p }) => {
  const { id } = parseParams(await p, z.object({ id: idSchema }));
  const ctx = await requireOrg(req.headers);
  await requireEnvelope(ctx, id, "read");
  const events = await loadChain(id);
  return json({ events, verification: verifyChain(events) });
});
