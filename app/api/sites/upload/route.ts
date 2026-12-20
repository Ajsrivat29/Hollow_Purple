import { businessIdSchema } from "@/lib/sites/schemas";
import { HttpError } from "@/lib/server/sites/http";
import { handleSites } from "@/lib/server/sites/route";
import { MAX_UPLOAD_BYTES } from "@/lib/server/sites/upload";

/** POST /api/sites/upload (multipart: businessId, file) — one JPEG, PNG or WebP photo up to 2 MB. */
export async function POST(req: Request) {
  return handleSites(req, { mutating: true }, async ({ svc, caller }) => {
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
      throw new HttpError(415, "UNSUPPORTED_MEDIA", "Upload the photo as a form file.");
    }
    // Refuse before buffering anything large.
    if (Number(req.headers.get("content-length") ?? "0") > MAX_UPLOAD_BYTES + 64 * 1024) {
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Photos can be up to 2 MB.");
    }
    const form = await req.formData();
    const businessId = businessIdSchema.safeParse(form.get("businessId"));
    const file = form.get("file");
    if (!businessId.success || !(file instanceof File)) {
      throw new HttpError(422, "VALIDATION_FAILED", "Choose a photo to upload.");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { body: await svc.upload(caller, { businessId: businessId.data, bytes, claimedType: file.type || undefined }), status: 201 };
  });
}
