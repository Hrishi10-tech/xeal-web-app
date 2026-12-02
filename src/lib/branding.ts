import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { wordmarkPng } from "@/lib/mail";

export interface OrgBranding {
  senderName: string;
  logo: Buffer;
  logoContentType: string;
  /** Signed URL for the signer page; null means use the Xeal wordmark */
  logoUrl: string | null;
  custom: boolean;
}

/** Per-org branding with the Xeal theme as the default. */
export async function brandingForOrg(orgId: string): Promise<OrgBranding> {
  const org = await prisma.org.findUnique({ where: { id: orgId } });
  if (org?.brandLogoKey) {
    try {
      const s = storage();
      const logo = await s.get(org.brandLogoKey);
      const ct = org.brandLogoKey.endsWith(".jpg") ? "image/jpeg" : "image/png";
      return {
        senderName: org.brandSenderName || org.name,
        logo,
        logoContentType: ct,
        logoUrl: await s.signedUrl(org.brandLogoKey, { ttlSeconds: 3600, contentType: ct }),
        custom: true,
      };
    } catch (err) {
      console.error("[xeal] failed to load org logo, falling back to Xeal", err);
    }
  }
  return {
    senderName: org?.brandSenderName || org?.name || "Xeal",
    logo: await wordmarkPng(),
    logoContentType: "image/png",
    logoUrl: null,
    custom: false,
  };
}
