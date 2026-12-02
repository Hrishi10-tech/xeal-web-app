import { NextResponse } from "next/server";
import { z, ZodError, type ZodType } from "zod";
import { rateLimit } from "@/lib/rate-limit";
import { parseClientIp } from "@/lib/client-ip";
import { env } from "@/lib/env";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const badRequest = (m = "Bad request", code?: string) => new HttpError(400, m, code);
export const unauthorized = (m = "Not signed in") => new HttpError(401, m, "unauthorized");
export const forbidden = (m = "You do not have access to this resource") => new HttpError(403, m, "forbidden");
export const notFound = (m = "Not found") => new HttpError(404, m, "not_found");
export const conflict = (m: string, code?: string) => new HttpError(409, m, code);
export const gone = (m: string, code?: string) => new HttpError(410, m, code);

export function json<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function errorResponse(err: unknown) {
  if (err instanceof HttpError) {
    return NextResponse.json(
      { error: err.message, code: err.code, ...err.extra },
      { status: err.status, headers: err.status === 429 ? { "Retry-After": String(err.extra?.retryAfter ?? 60) } : undefined },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json({ error: "Invalid input", code: "validation", issues: err.issues }, { status: 400 });
  }
  console.error("[xeal] unhandled route error", err);
  return NextResponse.json({ error: "Something went wrong", code: "internal" }, { status: 500 });
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/** Wraps a route handler: converts thrown HttpError/ZodError into JSON responses. */
export function route<C = { params: Promise<Record<string, string>> }>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      return await handler(req, ctx);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export async function parseJson<T extends ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Body must be JSON");
  }
  return schema.parse(body);
}

export function parseParams<T extends ZodType>(params: unknown, schema: T): z.infer<T> {
  const r = schema.safeParse(params);
  if (!r.success) throw notFound();
  return r.data;
}

/**
 * Client address used for audit and rate limits: the X-Forwarded-For entry TRUSTED_PROXY_HOPS positions
 * from the right (never the client-controlled first value). "unknown" when no trusted proxy supplied one.
 */
export function clientIp(req: Request | Headers): string {
  const h = req instanceof Headers ? req : req.headers;
  return parseClientIp(h.get("x-forwarded-for"), env().TRUSTED_PROXY_HOPS) ?? "unknown";
}

export function userAgent(req: Request | Headers): string {
  const h = req instanceof Headers ? req : req.headers;
  return (h.get("user-agent") ?? "unknown").slice(0, 500);
}

export function requestContext(req: Request | Headers) {
  return { ip: clientIp(req), userAgent: userAgent(req) };
}

export async function enforceRateLimit(key: string, limit: number, windowSeconds: number) {
  const r = await rateLimit(key, limit, windowSeconds);
  if (!r.ok) {
    throw new HttpError(429, "Too many requests. Please wait and try again.", "rate_limited", {
      retryAfter: r.retryAfterSeconds,
    });
  }
}

export const idSchema = z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/);
