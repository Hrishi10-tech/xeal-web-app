import { prisma } from "@/lib/db";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { unauthorized, enforceRateLimit } from "@/lib/http";
import type { OrgContext } from "@/lib/rbac";

/** API keys look like `xeal_<prefix>_<secret>`. Only the SHA-256 of the full key is stored. */
export function generateApiKey() {
  const prefix = randomToken(6).replace(/[-_]/g, "x").slice(0, 8);
  const secret = randomToken(32);
  const key = `xeal_${prefix}_${secret}`;
  return { key, prefix, hash: hashApiKey(key) };
}

export function hashApiKey(key: string) {
  return sha256Hex(`xeal:apikey:${key}`);
}

export function parseBearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  if (!h) return null;
  const m = h.match(/^Bearer\s+(xeal_[A-Za-z0-9]{8}_[A-Za-z0-9_-]{20,})$/);
  return m ? m[1] : null;
}

/**
 * Authenticates an API request. The key acts as its creator, with that person's current role in the org;
 * removing the creator from the org disables their keys.
 */
export async function requireApiKey(req: Request): Promise<OrgContext & { apiKeyId: string }> {
  const raw = parseBearer(req);
  if (!raw) throw unauthorized("Missing or malformed API key (Authorization: Bearer xeal_…)");
  const key = await prisma.apiKey.findUnique({ where: { keyHash: hashApiKey(raw) }, include: { org: true } });
  if (!key || key.revokedAt) throw unauthorized("Invalid API key");
  await enforceRateLimit(`api:${key.id}`, 600, 60);
  const m = await prisma.membership.findUnique({ where: { orgId_userId: { orgId: key.orgId, userId: key.createdById } }, include: { user: true } });
  if (!m) throw unauthorized("The owner of this API key is no longer a member");
  if (!m.user.emailVerified) throw unauthorized("The owner of this API key has not confirmed their email");
  void prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  return {
    apiKeyId: key.id,
    user: { id: m.user.id, email: m.user.email, name: m.user.name, twoFactorEnabled: Boolean(m.user.twoFactorEnabled), emailVerified: m.user.emailVerified },
    sessionId: `api:${key.id}`,
    org: {
      id: key.org.id,
      name: key.org.name,
      slug: key.org.slug,
      part11Enabled: key.org.part11Enabled,
      sessionTimeoutMinutes: key.org.sessionTimeoutMinutes,
      brandSenderName: key.org.brandSenderName,
      brandLogoKey: key.org.brandLogoKey,
    },
    role: m.role,
  };
}
