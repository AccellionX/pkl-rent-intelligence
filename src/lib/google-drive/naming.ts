import { renderPdfFilename } from "@/lib/pdf/filename-template";

/** Safe Drive file names for finalized PDFs — no path separators or control chars. */

export function sanitizeDriveNamePart(value: string, max = 80): string {
  return value
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max) || "Report";
}

export function buildFinalizedDriveFileName(opts: {
  propertyName: string;
  unitTypeLabel: string;
  periodStart?: string;
  periodEnd: string;
  version: number;
  /** Short stable id so distinct report runs do not collide on Drive names. */
  reportId?: string | null;
  filenameTemplate?: string | null;
}): string {
  return renderPdfFilename(opts.filenameTemplate, {
    propertyName: opts.propertyName,
    unitTypeLabel: opts.unitTypeLabel,
    periodStart: opts.periodStart ?? opts.periodEnd,
    periodEnd: opts.periodEnd,
    version: opts.version,
    reportId: opts.reportId,
    mode: "final",
  });
}

export function buildPropertyFolderName(propertyName: string, city: string, state: string): string {
  const name = sanitizeDriveNamePart(propertyName, 80);
  const place = sanitizeDriveNamePart(`${city}, ${state}`, 40);
  return `${name} (${place})`;
}

export function driveFileViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

export function driveFolderViewUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}
