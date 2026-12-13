import type { CanonicalReportPayload } from "@/lib/reports/types";

/**
 * Subject gallery for PDF: prefer staff uploads over MLS-extracted images,
 * keep sort order, never invent placeholders, cap at three.
 */
export function selectSubjectPhotoPaths(
  payload: CanonicalReportPayload,
  max = 3,
): string[] {
  const records = payload.property.photos ?? [];
  const subject = records.filter((p) => !p.comparablePropertyId && p.storagePath);
  const byOrder = (a: (typeof subject)[number], b: (typeof subject)[number]) =>
    a.sortOrder - b.sortOrder;
  const preferred = subject.filter((p) => p.source !== "mls").sort(byOrder);
  const mlsOnly = subject.filter((p) => p.source === "mls").sort(byOrder);
  const ordered = preferred.length ? preferred : mlsOnly.length ? mlsOnly : [...subject].sort(byOrder);
  const paths = (
    ordered.length ? ordered.map((p) => p.storagePath) : payload.property.photoPaths ?? []
  ).filter(Boolean);
  const unique: string[] = [];
  for (const path of paths) {
    if (!unique.includes(path)) unique.push(path);
    if (unique.length >= max) break;
  }
  return unique;
}