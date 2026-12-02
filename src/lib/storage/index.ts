import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl as s3SignedUrl } from "@aws-sdk/s3-request-presigner";
import { env, appUrl } from "@/lib/env";
import { hmacHex, safeEqual } from "@/lib/crypto";

export interface PutOptions {
  contentType: string;
  /** When true, refuse to overwrite an existing object (immutable originals). */
  immutable?: boolean;
}

export interface ObjectInfo {
  size: number;
  contentType?: string;
}

export interface SignedUrlOptions {
  ttlSeconds?: number;
  filename?: string;
  contentType?: string;
}

export interface Storage {
  put(key: string, body: Buffer, opts: PutOptions): Promise<void>;
  get(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  /** Size and stored content type, or null when the object does not exist. */
  head(key: string): Promise<ObjectInfo | null>;
  /** Streams the object, or the inclusive byte range [start, end]. */
  stream(key: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>;
  /**
   * Short-lived URL a browser can fetch. In the default proxy mode this is an HMAC-signed `/api/files` URL on
   * the app's own origin, for every driver. In presign mode (s3 only) it is a presigned URL on S3_PUBLIC_ENDPOINT.
   */
  signedUrl(key: string, opts?: SignedUrlOptions): Promise<string>;
}

class ImmutableObjectError extends Error {
  constructor(key: string) {
    super(`Object ${key} already exists and is immutable`);
  }
}

// ───────────── Local disk (fallback / dev) ─────────────

class LocalStorage implements Storage {
  constructor(private root: string) {}

  private resolve(key: string) {
    const safe = path.normalize(key).replace(/^(\.\.(\/|\\|$))+/, "");
    const full = path.resolve(this.root, safe);
    if (!full.startsWith(path.resolve(this.root))) throw new Error("Invalid storage key");
    return full;
  }

  async put(key: string, body: Buffer, opts: PutOptions) {
    const full = this.resolve(key);
    if (opts.immutable && (await this.exists(key))) throw new ImmutableObjectError(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, body, { flag: opts.immutable ? "wx" : "w" });
  }

  async get(key: string) {
    return readFile(this.resolve(key));
  }

  async exists(key: string) {
    try {
      await stat(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }

  async head(key: string) {
    try {
      const st = await stat(this.resolve(key));
      return st.isFile() ? { size: st.size } : null;
    } catch {
      return null;
    }
  }

  async stream(key: string, range?: { start: number; end: number }) {
    const rs = createReadStream(this.resolve(key), range ? { start: range.start, end: range.end } : undefined);
    return Readable.toWeb(rs) as unknown as ReadableStream<Uint8Array>;
  }

  async signedUrl(key: string, opts?: SignedUrlOptions) {
    return proxyUrl(key, opts);
  }
}

function signProxy(params: URLSearchParams): string {
  const payload = ["k", "e", "f", "t"].map((p) => `${p}=${params.get(p) ?? ""}`).join("&");
  return hmacHex(env().BETTER_AUTH_SECRET, `storage:${payload}`);
}

/** HMAC-signed, expiring `/api/files` URL on the app's own origin (works for every driver). */
export function proxyUrl(key: string, opts?: SignedUrlOptions): string {
  const exp = Math.floor(Date.now() / 1000) + (opts?.ttlSeconds ?? env().SIGNED_URL_TTL_SECONDS);
  const params = new URLSearchParams({ k: key, e: String(exp) });
  if (opts?.filename) params.set("f", opts.filename);
  if (opts?.contentType) params.set("t", opts.contentType);
  params.set("s", signProxy(params));
  return appUrl(`/api/files?${params.toString()}`);
}

/** Validates a signed `/api/files` query. Returns the key when valid and unexpired. */
export function verifySignedFileUrl(params: URLSearchParams): { key: string; filename?: string; contentType?: string } | null {
  const sig = params.get("s");
  const exp = Number(params.get("e"));
  const key = params.get("k");
  if (!sig || !key || !Number.isFinite(exp)) return null;
  if (exp < Math.floor(Date.now() / 1000)) return null;
  if (!safeEqual(sig, signProxy(params))) return null;
  return { key, filename: params.get("f") ?? undefined, contentType: params.get("t") ?? undefined };
}

// ───────────── S3-compatible (MinIO, AWS, R2, ...) ─────────────

function s3Client(endpoint: string) {
  const e = env();
  return new S3Client({
    region: e.S3_REGION,
    endpoint: endpoint || undefined,
    forcePathStyle: e.S3_FORCE_PATH_STYLE,
    credentials:
      e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY ? { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY } : undefined,
  });
}

class S3Storage implements Storage {
  private client: S3Client;
  /** Presigning client: signatures cover the host, so presigned URLs must be minted for the public endpoint. */
  private presigner: S3Client | null = null;
  private bucketReady: Promise<void> | null = null;

  constructor(private bucket: string) {
    const e = env();
    this.client = s3Client(e.S3_ENDPOINT);
    if (e.STORAGE_URL_MODE === "presign") this.presigner = s3Client(e.S3_PUBLIC_ENDPOINT);
  }

  /** Creates the bucket on first use if missing (dev convenience; buckets are private by default). */
  private ensureBucket() {
    if (!this.bucketReady) {
      this.bucketReady = (async () => {
        try {
          await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
        } catch {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        }
      })().catch((err) => {
        this.bucketReady = null;
        throw err;
      });
    }
    return this.bucketReady;
  }

  async put(key: string, body: Buffer, opts: PutOptions) {
    await this.ensureBucket();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: opts.contentType,
        // Conditional write: fail if the object already exists (S3/MinIO support If-None-Match).
        IfNoneMatch: opts.immutable ? "*" : undefined,
      }),
    );
  }

  async get(key: string) {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const bytes = await res.Body!.transformToByteArray();
    return Buffer.from(bytes);
  }

  async exists(key: string) {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }

  async head(key: string) {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: Number(r.ContentLength ?? 0), contentType: r.ContentType };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404 || (err as Error).name === "NotFound" || (err as Error).name === "NoSuchKey") return null;
      throw err;
    }
  }

  async stream(key: string, range?: { start: number; end: number }) {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }),
    );
    return res.Body!.transformToWebStream() as ReadableStream<Uint8Array>;
  }

  async signedUrl(key: string, opts?: SignedUrlOptions) {
    if (!this.presigner) return proxyUrl(key, opts);
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: opts?.filename ? `inline; filename="${opts.filename.replace(/"/g, "")}"` : undefined,
      ResponseContentType: opts?.contentType,
    });
    return s3SignedUrl(this.presigner, cmd, { expiresIn: opts?.ttlSeconds ?? env().SIGNED_URL_TTL_SECONDS });
  }
}

let instance: Storage | null = null;
export function storage(): Storage {
  if (instance) return instance;
  const e = env();
  instance = e.STORAGE_DRIVER === "s3" ? new S3Storage(e.S3_BUCKET) : new LocalStorage(path.resolve(e.STORAGE_LOCAL_DIR));
  return instance;
}

/** Test hook */
export function setStorage(s: Storage | null) {
  instance = s;
}

export function contentAddressedKey(prefix: string, orgId: string, sha256: string, ext: string) {
  return `${prefix}/${orgId}/${sha256}.${ext}`;
}
