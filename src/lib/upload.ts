import { badRequest, HttpError } from "@/lib/http";
import { env } from "@/lib/env";
import { hasPdfMagic } from "@/lib/pdf/inspect";

export interface UploadedFile {
  buf: Buffer;
  filename: string;
  kind: "pdf" | "docx" | "png" | "jpg";
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

export function sniff(buf: Buffer, filename: string): UploadedFile["kind"] | null {
  if (hasPdfMagic(buf)) return "pdf";
  if (buf.subarray(0, 4).equals(ZIP_MAGIC) && /\.docx$/i.test(filename) && buf.includes(Buffer.from("word/"))) return "docx";
  if (buf.subarray(0, 8).equals(PNG_MAGIC)) return "png";
  if (buf.subarray(0, 3).equals(JPG_MAGIC)) return "jpg";
  return null;
}

/**
 * Parses a multipart body while counting bytes; aborts as soon as `maxBytes` (+ multipart overhead) is crossed,
 * so an oversized or lying (chunked, no Content-Length) upload is never buffered in full.
 */
export async function limitedFormData(req: Request, maxBytes: number): Promise<FormData> {
  const tooLarge = () => new HttpError(413, `File is larger than ${Math.round(maxBytes / 1048576)} MB.`, "too_large");
  const bodyLimit = maxBytes + 64 * 1024;
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > bodyLimit) throw tooLarge();
  if (!req.headers.get("content-type")?.includes("multipart/form-data")) throw badRequest("Expected multipart/form-data");
  if (!req.body) throw badRequest("No file uploaded");
  let seen = 0;
  let exceeded = false;
  const limited = req.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > bodyLimit) {
          exceeded = true;
          controller.error(tooLarge());
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  try {
    return await new Request(req.url, { method: "POST", headers: req.headers, body: limited, duplex: "half" } as RequestInit).formData();
  } catch {
    if (exceeded) throw tooLarge();
    throw badRequest("Could not read the upload");
  }
}

/**
 * Reads one multipart file field and validates size and magic bytes (the declared MIME type is not trusted).
 */
export async function readMultipartFile(
  req: Request,
  field: string,
  allowed: UploadedFile["kind"][],
  maxBytes = env().MAX_UPLOAD_MB * 1024 * 1024,
): Promise<{ file: UploadedFile; form: FormData }> {
  const form = await limitedFormData(req, maxBytes);
  const f = form.get(field);
  if (!f || typeof f === "string") throw badRequest("No file uploaded");
  if (f.size === 0) throw badRequest("The file is empty");
  if (f.size > maxBytes) throw new HttpError(413, `File is larger than ${Math.round(maxBytes / 1048576)} MB.`, "too_large");
  const buf = Buffer.from(await f.arrayBuffer());
  const filename = (f.name || "document").slice(0, 200);
  const kind = sniff(buf, filename);
  if (!kind || !allowed.includes(kind)) {
    throw new HttpError(415, `Unsupported file. Allowed: ${allowed.map((a) => a.toUpperCase()).join(", ")}.`, "unsupported_type");
  }
  return { file: { buf, filename, kind }, form };
}
