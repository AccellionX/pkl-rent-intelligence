import type { jsPDF } from "jspdf";
import { buildStaticComparableMap, type MapPointInput } from "@/lib/maps/static-comp-map";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { PDF_BRAND } from "./brand";

/**
 * Draw a static comparable map with jsPDF primitives (US Letter friendly).
 * Prefer payload lat/lng (and comparableMap.unmapped notes). Never fabricates coords.
 */
export function drawComparableMapSection(
  doc: jsPDF,
  payload: CanonicalReportPayload,
  startY: number,
  opts: { margin: number; contentWidth: number; ensureSpace: (y: number, h: number) => number },
): number {
  let y = opts.ensureSpace(startY, 200);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text("Comparable property map", opts.margin, y);
  y += 10;

  const points: MapPointInput[] = [
    {
      id: payload.property.id,
      label: payload.property.marketingName || payload.property.name,
      kind: "subject",
      latitude: payload.property.latitude ?? null,
      longitude: payload.property.longitude ?? null,
    },
    ...payload.comparables.approvedIncluded.map((c) => ({
      id: c.comparablePropertyId,
      label: c.name,
      kind: "comparable" as const,
      latitude: c.latitude ?? null,
      longitude: c.longitude ?? null,
    })),
  ];

  const map = buildStaticComparableMap(points, { width: 640, height: 360 });
  const boxH = 150;
  const boxW = opts.contentWidth;
  y = opts.ensureSpace(y, boxH + 40);

  doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
  doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.setLineWidth(0.6);
  doc.roundedRect(opts.margin, y, boxW, boxH, 2, 2, "FD");

  const plot = {
    left: opts.margin + 12,
    top: y + 10,
    width: boxW - 24,
    height: boxH - 36,
  };

  if (!map.plotted.length) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(
      "Comparable map unavailable — no verified coordinates for the subject or approved comparables.",
      opts.margin + 14,
      y + boxH / 2,
      { maxWidth: boxW - 28 },
    );
  } else {
    const scaleX = plot.width / Math.max(map.width - 72, 1);
    const scaleY = plot.height / Math.max(map.height - 88, 1);
    const scaled = map.plotted.map((p) => ({
      ...p,
      x: plot.left + (p.x - 36) * scaleX,
      y: plot.top + (p.y - 28) * scaleY,
    }));

    doc.setDrawColor(232, 226, 214);
    doc.setLineWidth(0.3);
    for (const t of [0.25, 0.5, 0.75]) {
      doc.line(
        plot.left,
        plot.top + plot.height * t,
        plot.left + plot.width,
        plot.top + plot.height * t,
      );
      doc.line(
        plot.left + plot.width * t,
        plot.top,
        plot.left + plot.width * t,
        plot.top + plot.height,
      );
    }

    let compIndex = 0;
    for (const p of scaled) {
      const x = Math.min(Math.max(p.x, plot.left + 8), plot.left + plot.width - 8);
      const py = Math.min(Math.max(p.y, plot.top + 8), plot.top + plot.height - 8);
      if (p.kind === "subject") {
        doc.setFillColor(PDF_BRAND.highlight.r, PDF_BRAND.highlight.g, PDF_BRAND.highlight.b);
        doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
        doc.setLineWidth(1.2);
        doc.circle(x, py, 5, "FD");
        doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
        doc.circle(x, py, 2, "F");
      } else {
        compIndex += 1;
        doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
        doc.circle(x, py, 4.2, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6);
        doc.setTextColor(255, 255, 255);
        doc.text(String(compIndex), x, py + 1.8, { align: "center" });
      }
    }

    const legendY = y + boxH - 12;
    doc.setFillColor(PDF_BRAND.highlight.r, PDF_BRAND.highlight.g, PDF_BRAND.highlight.b);
    doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.circle(opts.margin + 16, legendY, 4, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    doc.text("Subject Property", opts.margin + 24, legendY + 2);

    doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.circle(opts.margin + 120, legendY, 3.5, "F");
    doc.text("Approved Comparables", opts.margin + 128, legendY + 2);
  }

  y += boxH + 8;

  const unmapped =
    payload.comparableMap?.unmapped?.length
      ? payload.comparableMap.unmapped
      : map.unmapped;
  for (const u of unmapped.filter((item) => item.kind === "comparable")) {
    y = opts.ensureSpace(y, 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(`• ${u.label}: ${u.reason}`, opts.margin, y, { maxWidth: boxW });
    y += 10;
  }

  return y + 6;
}
