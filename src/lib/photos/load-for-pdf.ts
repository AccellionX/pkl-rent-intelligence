import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import type { PhotoCropBox } from "@/lib/photos/crop";
import { isValidCropBox } from "@/lib/photos/crop";

type Client = SupabaseClient<Database>;

const DEFAULT_PHOTO_BUCKET = "report-photos";

export type ReportPhotoRecord = {
  id: string;
  storagePath: string;
  storageBucket?: string | null;
  comparablePropertyId: string | null;
  sortOrder: number;
  crop: PhotoCropBox | null;
};

function sniffImage(buf: Buffer): {
  mime: "image/jpeg" | "image/png" | "image/webp" | "application/octet-stream";
  jsPdfFormat: "JPEG" | "PNG" | null;
} {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", jsPdfFormat: "JPEG" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mime: "image/png", jsPdfFormat: "PNG" };
  }
  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mime: "image/webp", jsPdfFormat: null };
  }
  // Default guess — many uploads are JPEG without reliable Blob.type.
  return { mime: "image/jpeg", jsPdfFormat: "JPEG" };
}

/**
 * Download private report photos as data URLs for authenticated PDF rendering.
 * Uses each row's storage_bucket (falls back to report-photos).
 * Never returns public bucket URLs.
 */
export async function loadReportPhotoDataUrls(
  supabase: Client,
  photos: ReportPhotoRecord[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const photo of photos) {
    if (!photo.storagePath) continue;
    const bucket = (photo.storageBucket || DEFAULT_PHOTO_BUCKET).trim() || DEFAULT_PHOTO_BUCKET;
    const { data, error } = await supabase.storage.from(bucket).download(photo.storagePath);
    if (error || !data) continue;
    const buf = Buffer.from(await data.arrayBuffer());
    if (buf.byteLength < 24) continue;
    const sniffed = sniffImage(buf);
    // jsPDF reliably embeds JPEG/PNG only — skip unsupported formats rather than blank boxes.
    if (!sniffed.jsPdfFormat) continue;
    const mime = data.type?.startsWith("image/") ? data.type : sniffed.mime;
    out[photo.storagePath] = `data:${mime};base64,${buf.toString("base64")}`;
  }
  return out;
}

export function parseCropMetadata(raw: unknown): PhotoCropBox | null {
  if (!raw || typeof raw !== "object") return null;
  const withAspect = { aspect: "3:2" as const, ...(raw as Record<string, unknown>) };
  return isValidCropBox(withAspect) ? withAspect : null;
}

/** Helper for jsPDF addImage format detection from a data URL. */
export function jsPdfImageFormat(dataUrl: string): "JPEG" | "PNG" | null {
  if (dataUrl.startsWith("data:image/png")) return "PNG";
  if (dataUrl.startsWith("data:image/jpeg") || dataUrl.startsWith("data:image/jpg")) {
    return "JPEG";
  }
  return "JPEG";
}
