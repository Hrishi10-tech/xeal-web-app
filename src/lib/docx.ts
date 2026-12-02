import { execFile } from "node:child_process";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface DocxConverter {
  available(): Promise<boolean>;
  toPdf(docx: Buffer): Promise<Buffer>;
}

/** DOCX → PDF using headless LibreOffice (`soffice`). Installed in the production Docker image. */
export class LibreOfficeConverter implements DocxConverter {
  constructor(private bin = process.env.SOFFICE_BIN || "soffice") {}

  async available() {
    try {
      await run(this.bin, ["--version"], { timeout: 15000 });
      return true;
    } catch {
      return false;
    }
  }

  async toPdf(docx: Buffer) {
    const dir = await mkdtemp(path.join(tmpdir(), "xeal-docx-"));
    try {
      const input = path.join(dir, "input.docx");
      await writeFile(input, docx);
      // Separate profile dir per conversion so concurrent conversions do not collide.
      await run(
        this.bin,
        ["--headless", "--norestore", `-env:UserInstallation=file://${dir}/profile`, "--convert-to", "pdf", "--outdir", dir, input],
        { timeout: 120000 },
      );
      return await readFile(path.join(dir, "input.pdf"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export const docxConverter: DocxConverter = new LibreOfficeConverter();
