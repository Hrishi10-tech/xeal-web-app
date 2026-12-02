/**
 * Provider registry. Each capability has an interface and a mock. To add a real vendor, implement the
 * interface in its own file and return it here for a new env value (e.g. AADHAAR_ESP_PROVIDER=nsdl).
 */
import { MockAadhaarEsignProvider, type AadhaarEsignProvider } from "@/lib/providers/aadhaar-esign";
import { MockDscProvider, type DscProvider } from "@/lib/providers/dsc";
import { MockEStampProvider, type EStampProvider } from "@/lib/providers/estamp";
import { MockIdvProvider, type IdvProvider } from "@/lib/providers/idv";
import { smsProvider, type SmsProvider } from "@/lib/providers/sms";

export function pick<T>(kind: string, value: string | undefined, registry: Record<string, () => T>): T {
  const key = value || "mock";
  const make = registry[key];
  if (!make) throw new Error(`Unknown ${kind} provider "${key}". Available: ${Object.keys(registry).join(", ")}`);
  return make();
}

const cache = new Map<string, unknown>();
function memo<T>(key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}

export const providers = {
  aadhaarEsign: (): AadhaarEsignProvider =>
    memo("aadhaar", () => pick("Aadhaar eSign", process.env.AADHAAR_ESP_PROVIDER, { mock: () => new MockAadhaarEsignProvider() })),
  dsc: (): DscProvider => memo("dsc", () => pick("DSC", process.env.DSC_PROVIDER, { mock: () => new MockDscProvider() })),
  estamp: (): EStampProvider => memo("estamp", () => pick("eStamp", process.env.ESTAMP_PROVIDER, { mock: () => new MockEStampProvider() })),
  idv: (): IdvProvider => memo("idv", () => pick("ID verification", process.env.IDV_PROVIDER, { mock: () => new MockIdvProvider() })),
  sms: (): SmsProvider => smsProvider(),
};
