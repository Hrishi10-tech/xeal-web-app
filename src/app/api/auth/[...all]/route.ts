import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { env } from "@/lib/env";
import { withTrustedClientIp } from "@/lib/client-ip";

const handler = toNextJsHandler(auth);

/** Better Auth sees the client address Xeal trusts (TRUSTED_PROXY_HOPS), not its own X-Forwarded-For guess. */
export const GET = (req: Request) => handler.GET(withTrustedClientIp(req, env().TRUSTED_PROXY_HOPS));
export const POST = (req: Request) => handler.POST(withTrustedClientIp(req, env().TRUSTED_PROXY_HOPS));
