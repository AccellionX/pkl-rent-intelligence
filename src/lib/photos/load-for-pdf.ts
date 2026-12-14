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
export type PhotoLoadResult = {
  urls: Record<string, string>;
  failed: Array<{ storagePath: string; reason: string }>;
};

export async function loadReportPhotoDataUrls(
  supabase: Client,
  photos: ReportPhotoRecord[],
): Promise<Record<string, string>> {
  const result = await loadReportPhotosForPdf(supabase, photos);
  return result.urls;
}

export async function loadReportPhotosForPdf(
  supabase: Client,
  photos: ReportPhotoRecord[],
): Promise<PhotoLoadResult> {
  const urls: Record<string, string> = {};
  const failed: PhotoLoadResult["failed"] = [];
  for (const photo of photos) {
    if (!photo.storagePath) continue;
    const bucket = (photo.storageBucket || DEFAULT_PHOTO_BUCKET).trim() || DEFAULT_PHOTO_BUCKET;
    const { data, error } = await supabase.storage.from(bucket).download(photo.storagePath);
    if (error || !data) {
      const reason = error?.message ?? "Photo file was not found";
      console.error("[report-photos] download failed", { bucket, reason });
      failed.push({ storagePath: photo.storagePath, reason });
      continue;
    }
    let buf = Buffer.from(await data.arrayBuffer());
    if (buf.byteLength < 24) {
      failed.push({ storagePath: photo.storagePath, reason: "File too small to be an image" });
      continue;
    }
    let sniffed = sniffImage(buf);
    // jsPDF is picky: WebP unsupported; progressive/CMYK/odd JPEGs often fail silently.
    // Re-encode everything to a baseline RGB JPEG (or PNG fallback) before embed.
    try {
      const sharp = (await import("sharp")).default;
      const pipeline = sharp(buf).rotate().resize({
        width: 1600,
        height: 1600,
        fit: "inside",
        withoutEnlargement: true,
      });
      if (sniffed.mime === "image/png") {
        buf = Buffer.from(await pipeline.png().toBuffer());
        sniffed = sniffImage(buf);
      } else {
        buf = Buffer.from(
          await pipeline.jpeg({ quality: 82, mozjpeg: true, force: true }).toBuffer(),
        );
        sniffed = sniffImage(buf);
      }
    } catch (err) {
      const reason =
        err instanceof Error ? err.message : "Could not normalize photo for PDF";
      console.error("[report-photos] normalize failed", { reason });
      // Keep original bytes only when already a simple JPEG/PNG sniff.
      if (sniffed.jsPdfFormat == null) {
        failed.push({ storagePath: photo.storagePath, reason });
        continue;
      }
    }
    const mime =
      sniffed.mime === "image/png"
        ? "image/png"
        : sniffed.mime === "image/jpeg"
          ? "image/jpeg"
          : sniffed.jsPdfFormat === "PNG"
            ? "image/png"
            : "image/jpeg";
    if (!sniffed.jsPdfFormat && mime !== "image/jpeg" && mime !== "image/png") {
      failed.push({
        storagePath: photo.storagePath,
        reason: "Unsupported image format for PDF embedding",
      });
      continue;
    }
    urls[photo.storagePath] = `data:${mime};base64,${buf.toString("base64")}`;
  }
  return { urls, failed };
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
  return null;
}
