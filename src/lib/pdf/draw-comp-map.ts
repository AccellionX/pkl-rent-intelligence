import type { jsPDF } from "jspdf";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { PDF_BRAND } from "./brand";
import { jsPdfImageFormat } from "@/lib/photos/load-for-pdf";

/**
 * Draw the comparable map section for jsPDF.
 * Prefer Google hybrid satellite raster when present on the payload.
 * Never draws an empty schematic as if satellite imagery succeeded.
 */
export function drawComparableMapSection(
  doc: jsPDF,
  payload: CanonicalReportPayload,
  startY: number,
  opts: { margin: number; contentWidth: number; ensureSpace: (y: number, h: number) => number },
): number {
  let y = opts.ensureSpace(startY, 28);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text("Comparable property map", opts.margin, y);
  y += 12;

  const boxW = opts.contentWidth;
  // Print-friendly height (~3.1") while leaving room for legend + attribution.
  const boxH = Math.min(220, Math.round(boxW * 0.55));
  y = opts.ensureSpace(y, boxH + 48);

  const raster = payload.comparableMap?.rasterDataUrl?.trim() || null;
  const unavailable =
    payload.comparableMap?.unavailableReason?.trim() ||
    "Satellite map unavailable — verified hybrid imagery could not be loaded.";

  if (raster) {
    try {
      const format = jsPdfImageFormat(raster);
      if (format) {
        doc.addImage(raster, format, opts.margin, y, boxW, boxH);
      } else {
        throw new Error("unsupported raster format");
      }
    } catch {
      doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
      doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
      doc.setLineWidth(0.6);
      doc.roundedRect(opts.margin, y, boxW, boxH, 2, 2, "FD");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
      doc.text(unavailable, opts.margin + 14, y + boxH / 2, { maxWidth: boxW - 28 });
      y += boxH + 8;
      return drawMapFooter(doc, payload, y, opts);
    }

    y += boxH + 8;

    // Legend under satellite image
    doc.setFillColor(PDF_BRAND.highlight.r, PDF_BRAND.highlight.g, PDF_BRAND.highlight.b);
    doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.setLineWidth(1);
    doc.circle(opts.margin + 8, y, 4.5, "FD");
    doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.circle(opts.margin + 8, y, 1.8, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    doc.text("S — Subject property", opts.margin + 16, y + 2.5);

    doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.circle(opts.margin + 130, y, 4, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6);
    doc.text("1", opts.margin + 130, y + 1.8, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    doc.text("Numbered — approved comparables", opts.margin + 138, y + 2.5);
    y += 12;

    const attribution =
      payload.comparableMap?.attribution?.trim() || "Map data © Google";
    doc.setFontSize(7);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(attribution, opts.margin, y);
    y += 10;
  } else {
    doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
    doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.setLineWidth(0.6);
    doc.roundedRect(opts.margin, y, boxW, Math.min(boxH, 72), 2, 2, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const lines = doc.splitTextToSize(unavailable, boxW - 28);
    doc.text(lines, opts.margin + 14, y + 28);
    y += Math.min(boxH, 72) + 8;
  }

  return drawMapFooter(doc, payload, y, opts);
}

function drawMapFooter(
  doc: jsPDF,
  payload: CanonicalReportPayload,
  startY: number,
  opts: { margin: number; contentWidth: number; ensureSpace: (y: number, h: number) => number },
): number {
  let y = startY;
  const unmapped = payload.comparableMap?.unmapped ?? [];
  for (const u of unmapped.filter((item) => item.kind === "comparable")) {
    y = opts.ensureSpace(y, 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(`• ${u.label}: ${u.reason}`, opts.margin, y, {
      maxWidth: opts.contentWidth,
    });
    y += 10;
  }
  return y + 6;
}
