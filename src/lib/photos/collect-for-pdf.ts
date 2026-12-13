import type { CanonicalReportPayload } from "@/lib/reports/types";
import type { ReportPhotoRecord } from "@/lib/photos/load-for-pdf";

const DEFAULT_BUCKET = "report-photos";

/** All embeddable photos for a report — subject gallery, comp cards, and legacy path-only rows. */
export function collectReportPhotosForPdf(
  payload: CanonicalReportPayload,
): ReportPhotoRecord[] {
  const byPath = new Map<string, ReportPhotoRecord>();
  const add = (rec: ReportPhotoRecord) => {
    if (!rec.storagePath) return;
    const existing = byPath.get(rec.storagePath);
    if (existing && existing.storageBucket && !rec.storageBucket) {
      return;
    }
    byPath.set(rec.storagePath, {
      ...existing,
      ...rec,
      storageBucket:
        rec.storageBucket ?? existing?.storageBucket ?? DEFAULT_BUCKET,
    });
  };

  for (const p of payload.property.photos ?? []) {
    add({
      id: p.id,
      storagePath: p.storagePath,
      storageBucket: p.storageBucket,
      comparablePropertyId: p.comparablePropertyId,
      sortOrder: p.sortOrder,
      crop: p.crop ?? null,
    });
  }

  for (const path of payload.property.photoPaths ?? []) {
    add({
      id: `path-subject-${path}`,
      storagePath: path,
      storageBucket: DEFAULT_BUCKET,
      comparablePropertyId: null,
      sortOrder: 0,
      crop: null,
    });
  }

  for (const c of [
    ...payload.comparables.approvedIncluded,
    ...payload.comparables.approvedExcludedFromStats,
  ]) {
    for (const path of c.photoPaths ?? []) {
      add({
        id: `path-comp-${c.comparablePropertyId}-${path}`,
        storagePath: path,
        storageBucket: DEFAULT_BUCKET,
        comparablePropertyId: c.comparablePropertyId,
        sortOrder: 0,
        crop: null,
      });
    }
  }

  return [...byPath.values()];
}