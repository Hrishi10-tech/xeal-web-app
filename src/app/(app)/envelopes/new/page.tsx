import { UploadForm } from "@/components/app/upload-form";
import { env } from "@/lib/env";

export const metadata = { title: "New document" };

export default function NewEnvelopePage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">New document</h1>
        <p className="mt-1 text-sm text-muted-foreground">Upload the file you want signed.</p>
      </div>
      <UploadForm maxMb={env().MAX_UPLOAD_MB} />
    </div>
  );
}
