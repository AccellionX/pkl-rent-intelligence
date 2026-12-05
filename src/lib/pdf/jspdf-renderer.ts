import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { sectionsToPlainText } from "@/lib/reports/narrative-document";
import { jsPdfImageFormat } from "@/lib/photos/load-for-pdf";
import { PDF_BRAND } from "./brand";
import type { PdfMode } from "./finalization";
import { money, num, psf } from "./format";
import { getPklLogoDataUrl } from "./logo";

type DocWithTable = jsPDF & { lastAutoTable?: { finalY: number } };

const MARGIN = PDF_BRAND.marginPt;
const BEIGE = PDF_BRAND.highlight;
const GOLD_INK = PDF_BRAND.highlightInk;
const RULE = PDF_BRAND.line;

function formatPreparedDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return "";
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function splitAmenities(amenities: string[]): { inUnit: string[]; building: string[] } {
  const inUnit: string[] = [];
  const building: string[] = [];
  for (const raw of amenities) {
    const a = raw.trim();
    if (!a) continue;
    if (
      /washer|dryer|dishwasher|appliances|air conditioning|central air|flooring|kitchen|bath|balcony|patio|closet|heat|granite|cabinet|refrigerator|range|hookup/i.test(
        a,
      )
    ) {
      inUnit.push(a);
    } else {
      building.push(a);
    }
  }
  return { inUnit, building };
}

function drawCenteredFooter(doc: jsPDF, payload: CanonicalReportPayload, mode: PdfMode) {
  const pageCount = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(RULE.r, RULE.g, RULE.b);
    doc.setLineWidth(0.6);
    doc.line(MARGIN, h - 36, w - MARGIN, h - 36);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(140, 150, 160);
    const label = `${payload.property.name} · ${payload.unitType.label} Rental Pricing Analysis · ${PDF_BRAND.company} · Page ${i}`;
    doc.text(label, w / 2, h - 22, { align: "center" });
    if (mode === "draft") {
      doc.setTextColor(PDF_BRAND.danger.r, PDF_BRAND.danger.g, PDF_BRAND.danger.b);
      doc.setFont("helvetica", "bold");
      doc.text("DRAFT / INCOMPLETE", w - MARGIN, h - 22, { align: "right" });
    }
  }
}

function ensureSpace(doc: DocWithTable, y: number, need: number): number {
  const h = doc.internal.pageSize.getHeight();
  if (y + need < h - 48) return y;
  doc.addPage();
  return 56;
}

function labelSource(source: string): string {
  const s = source.toLowerCase();
  if (s.includes("rentometer")) return "Rentometer";
  if (s.includes("hellodata") || s.includes("hello")) return "HelloData";
  if (s.includes("mls")) return "MLS";
  return source;
}

function labelMatch(tier: string | null | undefined): string {
  if (tier === "strongest") return "Strongest match";
  if (tier === "moderate") return "Moderate match";
  if (tier === "context") return "Context only";
  return "—";
}

function drawSectionTitle(doc: jsPDF, title: string, y: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text(title, MARGIN, y);
  const underlineY = y + 5;
  doc.setDrawColor(RULE.r, RULE.g, RULE.b);
  doc.setLineWidth(0.8);
  doc.line(MARGIN, underlineY, pageWidth - MARGIN, underlineY);
  return y + 18;
}

function matchTierColor(tier: string | null | undefined): { r: number; g: number; b: number } {
  if (tier === "strongest") return PDF_BRAND.good;
  if (tier === "moderate") return PDF_BRAND.moderate;
  return PDF_BRAND.context;
}

function drawBullets(doc: DocWithTable, items: string[], x: number, y: number, maxW: number): number {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  if (!items.length) {
    doc.text("• —", x, y);
    return y + 12;
  }
  let cursor = y;
  for (const item of items) {
    const lines = doc.splitTextToSize(`• ${item}`, maxW);
    cursor = ensureSpace(doc, cursor, lines.length * 11 + 2);
    doc.text(lines, x, cursor);
    cursor += lines.length * 11 + 1;
  }
  return cursor;
}

/**
 * Horizontal rent-range chart matching the 855 gold reference:
 * outlined comparable range box, grey ticks per comp, navy recommended bar.
 */
function drawRentRangeChart(
  doc: DocWithTable,
  payload: CanonicalReportPayload,
  contentW: number,
  startY: number,
): number {
  const chart = payload.pricing.chart;
  const comps = chart.compMonthlyRents.filter((n) => Number.isFinite(n));
  if (comps.length === 0) {
    let y = ensureSpace(doc, startY, 40);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const msg = doc.splitTextToSize(
      "Comparable rent comparison will appear here after you review and approve comparable properties.",
      contentW,
    );
    doc.text(msg, MARGIN, y);
    return y + msg.length * 12 + 8;
  }

  let y = ensureSpace(doc, startY, 110);
  const chartH = 70;
  const chartX = MARGIN;
  const chartY = y;
  const chartW = contentW;

  const values = [
    ...comps,
    ...chart.subjectRents,
    chart.rangeLow,
    chart.rangeHigh,
    chart.blendedAverage,
    chart.recommendedLow,
    chart.recommendedHigh,
  ].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  const minV = Math.min(...values) * 0.95;
  const maxV = Math.max(...values) * 1.05;
  const span = Math.max(maxV - minV, 1);
  const toX = (v: number) => chartX + ((v - minV) / span) * chartW;

  // Axis baseline
  doc.setDrawColor(RULE.r, RULE.g, RULE.b);
  doc.setLineWidth(1);
  doc.line(chartX, chartY + chartH - 18, chartX + chartW, chartY + chartH - 18);

  // Axis labels
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const v = minV + (span * i) / ticks;
    const x = toX(v);
    doc.text(money(Math.round(v)), x, chartY + chartH - 6, { align: "center" });
  }

  // Full comparable range outline
  if (chart.rangeLow != null && chart.rangeHigh != null) {
    const x1 = toX(chart.rangeLow);
    const x2 = toX(chart.rangeHigh);
    doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.setLineWidth(0.8);
    doc.setFillColor(255, 255, 255);
    doc.rect(x1, chartY + 28, Math.max(x2 - x1, 2), 18, "D");
  }

  // Comp ticks
  doc.setDrawColor(150, 158, 170);
  doc.setLineWidth(1.2);
  for (const rent of comps) {
    const x = toX(rent);
    doc.line(x, chartY + 26, x, chartY + 48);
  }

  // Recommended navy bar
  if (chart.recommendedLow != null && chart.recommendedHigh != null) {
    const x1 = toX(chart.recommendedLow);
    const x2 = toX(chart.recommendedHigh);
    doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.roundedRect(x1, chartY + 8, Math.max(x2 - x1, 4), 14, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(255, 255, 255);
    const recLabel = `Recommended: ${money(chart.recommendedLow)}–${money(chart.recommendedHigh)}`.replace(
      /\$/g,
      "",
    );
    doc.text(recLabel, (x1 + x2) / 2, chartY + 18, { align: "center" });
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const legend = doc.splitTextToSize(
    `Navy bar: recommended asking rent. Outlined box: full comparable range (${money(chart.rangeLow)}–${money(chart.rangeHigh)}). Grey ticks: each comparable.`,
    contentW,
  );
  doc.text(legend, MARGIN, chartY + chartH + 8);
  return chartY + chartH + 8 + legend.length * 9 + 10;
}

/**
 * Deployment-safe Letter PDF renderer. Layout mirrors the 855 Providence
 * “Rental Pricing Analysis” gold reference (cover → recommendation → comps → weekly).
 */
export function renderReportPdfWithJsPdf(opts: {
  payload: CanonicalReportPayload;
  mode: PdfMode;
  photoDataUrls?: Record<string, string>;
}): { bytes: Uint8Array; pageCount: number } {
  const { payload, mode } = opts;
  const photoDataUrls = opts.photoDataUrls ?? {};
  const doc = new jsPDF({ unit: "pt", format: PDF_BRAND.pageFormat }) as DocWithTable;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentW = pageWidth - MARGIN * 2;

  let y = 52;

  if (mode === "draft") {
    doc.setFillColor(255, 243, 205);
    doc.rect(0, 0, pageWidth, 22, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(122, 91, 0);
    doc.text("DRAFT / INCOMPLETE — Not a finalized owner report", MARGIN, 14);
    y = 40;
  }

  // --- Cover header (855 gold: title + meta left, logo right, navy rule) ---
  const logoUrl = getPklLogoDataUrl();
  const logoW = 110;
  const logoH = 45;
  const titleMaxW = logoUrl ? contentW - logoW - 16 : contentW;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text("Rental Pricing Analysis", MARGIN, y);

  if (logoUrl) {
    try {
      doc.addImage(logoUrl, "PNG", pageWidth - MARGIN - logoW, y - 18, logoW, logoH);
    } catch {
      doc.setFontSize(8);
      doc.text(PDF_BRAND.company.toUpperCase(), pageWidth - MARGIN, y - 8, { align: "right" });
    }
  } else {
    doc.setFontSize(8);
    doc.text(PDF_BRAND.company.toUpperCase(), pageWidth - MARGIN, y - 8, { align: "right" });
  }
  y += 20;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  const subtitle = `${payload.property.name} — ${payload.unitType.beds} Bedroom / ${payload.unitType.baths} Bath`;
  const subtitleLines = doc.splitTextToSize(subtitle, titleMaxW);
  doc.text(subtitleLines, MARGIN, y);
  y += subtitleLines.length * 14 + 2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const prepared = payload.report.preparedBy ?? PDF_BRAND.company;
  const meta = `${payload.property.addressLine1}, ${payload.property.city}, ${payload.property.state} ${payload.property.postalCode} · Prepared by ${prepared} · ${formatPreparedDate(payload.assembledAt) || `${payload.report.periodStart} – ${payload.report.periodEnd}`}`;
  const metaLines = doc.splitTextToSize(meta, titleMaxW);
  doc.text(metaLines, MARGIN, y);
  y += metaLines.length * 11 + 8;

  // Navy header rule (matches gold HTML border-bottom: 3px solid navy)
  doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.setLineWidth(2.2);
  doc.line(MARGIN, y, pageWidth - MARGIN, y);
  y += 16;

  // Subject photos — only real embeds (1–3). Never paint empty placeholder grids.
  const subjectPaths = (
    (payload.property.photos ?? [])
      .filter((p) => !p.comparablePropertyId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((p) => p.storagePath)
      .filter(Boolean).length
      ? (payload.property.photos ?? [])
          .filter((p) => !p.comparablePropertyId)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((p) => p.storagePath)
      : payload.property.photoPaths
  ).slice(0, 3);
  const subjectUrls = subjectPaths
    .map((p) => photoDataUrls[p])
    .filter((u): u is string => Boolean(u));
  if (subjectUrls.length > 0) {
    const gap = 8;
    const imgW = (contentW - gap * (subjectUrls.length - 1)) / subjectUrls.length;
    const imgH = imgW / (3 / 2);
    let x = MARGIN;
    let anyDrawn = false;
    for (const url of subjectUrls) {
      try {
        const format = jsPdfImageFormat(url);
        if (!format) continue;
        doc.addImage(url, format, x, y, imgW, imgH);
        anyDrawn = true;
      } catch {
        // Skip failed decode — do not leave blank cards.
      }
      x += imgW + gap;
    }
    if (anyDrawn) y += imgH + 10;
  }

  // Subject stats strip
  y = drawSectionTitle(doc, "Subject property", y);
  const subjectAsking =
    payload.availableUnits.find((u) => u.askingRent != null)?.askingRent ?? null;
  const subjectSqft =
    payload.availableUnits.find((u) => u.sqft != null)?.sqft ?? null;
  const subjectDom =
    payload.pricing.marketStats?.find((m) => m.daysOnMarket != null)?.daysOnMarket ?? null;
  const statsStrip: Array<[string, string]> = [
    ["Built", num(payload.property.yearBuilt)],
    [
      "Units / stories",
      `${num(payload.property.unitCount)} / ${num(payload.property.stories)}`,
    ],
    ["Bed / bath", `${payload.unitType.beds}/${payload.unitType.baths}`],
    ["Sq ft", num(subjectSqft)],
    ["Current asking rent", money(subjectAsking)],
    ["Days on market", num(subjectDom)],
  ];
  const stripH = 36;
  doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
  doc.roundedRect(MARGIN, y, contentW, stripH, 2, 2, "F");
  const colW = contentW / statsStrip.length;
  statsStrip.forEach(([label, value], i) => {
    const x = MARGIN + i * colW + 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(label, x, y + 12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    if (label === "Current asking rent") {
      doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    } else {
      doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    }
    doc.text(value, x, y + 26);
  });
  y += stripH + 14;

  // Two-column amenities + listings
  const { inUnit, building } = splitAmenities(payload.property.amenities);
  const colGap = 18;
  const halfW = (contentW - colGap) / 2;
  const leftX = MARGIN;
  const rightX = MARGIN + halfW + colGap;
  const colTop = y;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text("In-unit", leftX, colTop);
  doc.text("Building", rightX, colTop);
  let leftY = drawBullets(doc, inUnit, leftX, colTop + 14, halfW);
  let rightY = drawBullets(doc, building, rightX, colTop + 14, halfW);

  rightY += 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.text("Where it is listed", rightX, rightY);
  rightY += 14;
  const links = Object.entries(payload.property.listingLinks);
  if (!links.length) {
    rightY = drawBullets(doc, ["No listing links on file"], rightX, rightY, halfW);
  } else {
    rightY = drawBullets(
      doc,
      links.map(([k, v]) => `${k}: ${v}`),
      rightX,
      rightY,
      halfW,
    );
  }
  y = Math.max(leftY, rightY) + 16;

  // Available units table — light header like gold
  y = ensureSpace(doc, y, 80);
  y = drawSectionTitle(doc, "Unit currently available", y);
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    head: [["Unit", "Bed / bath", "Sq ft", "Available", "Asking rent", "$ / sq ft"]],
    body:
      payload.availableUnits.length > 0
        ? payload.availableUnits.map((u) => [
            u.unitNumber,
            `${payload.unitType.beds} bd / ${payload.unitType.baths} ba`,
            num(u.sqft),
            u.availableDate || (u.status === "available" ? "Now" : u.status),
            money(u.askingRent),
            u.askingRent != null && u.sqft ? psf(u.askingRent / u.sqft) : "—",
          ])
        : [["—", "—", "—", "—", "—", "—"]],
    styles: {
      fontSize: 9,
      cellPadding: 5,
      textColor: [PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b],
      lineColor: [RULE.r, RULE.g, RULE.b],
      lineWidth: 0.4,
    },
    headStyles: {
      fillColor: [PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b],
      textColor: [PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b],
      fontStyle: "bold",
    },
    theme: "plain",
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 20;

  // --- Recommendation (beige band) ---
  y = ensureSpace(doc, y, 100);
  y = drawSectionTitle(doc, "Our recommendation", y);
  const recH = 52;
  doc.setFillColor(BEIGE.r, BEIGE.g, BEIGE.b);
  doc.roundedRect(MARGIN, y, contentW, recH, 3, 3, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(GOLD_INK.r, GOLD_INK.g, GOLD_INK.b);
  doc.text(
    `${money(payload.pricing.recommendedRentLow)} – ${money(payload.pricing.recommendedRentHigh)} / month`,
    MARGIN + 12,
    y + 22,
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const holdLine =
    payload.narrative.document?.sections.suggestedActions?.trim() ||
    payload.narrative.document?.sections.pricingExplanation?.split(".")[0]?.trim() ||
    "Hold current asking while leads convert; step down only if applications stall.";
  const holdWrapped = doc.splitTextToSize(holdLine, contentW - 24);
  doc.text(holdWrapped.slice(0, 2), MARGIN + 12, y + 38);
  y += recH + 14;

  // Narrative
  const narrative = payload.narrative.document
    ? sectionsToPlainText(payload.narrative.document.sections)
    : "Narrative not yet approved.";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  const narrativeLines = doc.splitTextToSize(narrative, contentW);
  for (const line of narrativeLines) {
    y = ensureSpace(doc, y, 14);
    doc.text(line, MARGIN, y);
    y += 12;
  }
  y += 10;

  // Chart
  y = drawRentRangeChart(doc, payload, contentW, y);

  // KPI strip
  const stats = payload.pricing.stats;
  const kpis: Array<[string, string]> = [
    [
      `Blended average rent, ${stats.eligibleGroupedCount} comps`,
      money(stats.blendedAverageRent),
    ],
    ["Average rent per sq ft", psf(stats.averagePsf)],
    ["Comparable rent range", `${money(stats.rangeLow)}–${money(stats.rangeHigh)}`],
    ["Subject’s current asking", money(subjectAsking)],
  ];
  y = ensureSpace(doc, y, 50);
  const kpiH = 40;
  doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
  doc.roundedRect(MARGIN, y, contentW, kpiH, 2, 2, "F");
  const kpiW = contentW / 4;
  kpis.forEach(([label, value], i) => {
    const x = MARGIN + i * kpiW + 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const labelLines = doc.splitTextToSize(label, kpiW - 10);
    doc.text(labelLines.slice(0, 2), x, y + 12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.text(value, x, y + 32);
  });
  y += kpiH + 18;

  // Comps table
  y = ensureSpace(doc, y, 80);
  y = drawSectionTitle(doc, "The comparables side by side", y);
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    head: [
      [
        "Property",
        "Status",
        "Source",
        "Beds",
        "Sq ft",
        "List rent",
        "$ / sq ft",
        "DOM",
        "Distance",
      ],
    ],
    body:
      payload.comparables.approvedIncluded.length > 0
        ? payload.comparables.approvedIncluded.map((c) => [
            c.name,
            "Active",
            labelSource(c.sourceType),
            String(payload.unitType.beds),
            c.sqftMin != null && c.sqftMax != null && c.sqftMin !== c.sqftMax
              ? `${c.sqftMin}–${c.sqftMax}`
              : num(c.sqftMin ?? c.sqftMax),
            c.rentMin != null && c.rentMax != null && c.rentMin !== c.rentMax
              ? `${money(c.rentMin)}–${money(c.rentMax)}`
              : money(c.monthlyRent),
            psf(c.psf),
            num(c.daysOnMarket),
            c.distanceMiles != null ? `${c.distanceMiles} mi` : "—",
          ])
        : [
            [
              "No approved comparables in the pricing set",
              "—",
              "—",
              "—",
              "—",
              "—",
              "—",
              "—",
              "—",
            ],
          ],
    styles: {
      fontSize: 8,
      cellPadding: 4,
      textColor: [PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b],
      lineColor: [RULE.r, RULE.g, RULE.b],
      lineWidth: 0.3,
    },
    headStyles: {
      fillColor: [PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b],
      textColor: [PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b],
      fontStyle: "bold",
    },
    theme: "plain",
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 12;

  // Methodology
  y = ensureSpace(doc, y, 60);
  y = drawSectionTitle(doc, "How we chose comparables", y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  for (const step of payload.comparables.methodology) {
    const wrapped = doc.splitTextToSize(step, contentW);
    y = ensureSpace(doc, y, wrapped.length * 11 + 4);
    doc.text(wrapped, MARGIN, y);
    y += wrapped.length * 11 + 4;
  }
  y += 8;

  // Comp cards by tier
  const byTier = {
    strongest: payload.comparables.approvedIncluded.filter((c) => c.matchTier === "strongest"),
    moderate: payload.comparables.approvedIncluded.filter((c) => c.matchTier === "moderate"),
    context: payload.comparables.approvedIncluded.filter((c) => c.matchTier === "context"),
    other: payload.comparables.approvedIncluded.filter(
      (c) => !c.matchTier || !["strongest", "moderate", "context"].includes(c.matchTier),
    ),
  };

  const renderTier = (
    title: string,
    comps: typeof payload.comparables.approvedIncluded,
  ) => {
    if (!comps.length) return;
    y = ensureSpace(doc, y, 36);
    y = drawSectionTitle(doc, title === "Strongest matches" ? "Comparable properties" : title, y);
    if (title === "Strongest matches") {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
      doc.text("Strongest matches", MARGIN, y);
      y += 14;
    }

    for (const c of comps) {
      y = ensureSpace(doc, y, 90);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
      doc.text(c.name, MARGIN, y);
      doc.setFontSize(8);
      const tierColor = matchTierColor(c.matchTier);
      doc.setTextColor(tierColor.r, tierColor.g, tierColor.b);
      doc.text(labelMatch(c.matchTier), pageWidth - MARGIN, y, { align: "right" });
      y += 12;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
      const addr = `${c.addressLine1}, ${c.city}, ${c.state}${c.distanceMiles != null ? ` · ${c.distanceMiles} mi` : ""} · ${labelSource(c.sourceType)} · Active`;
      doc.text(doc.splitTextToSize(addr, contentW), MARGIN, y);
      y += 14;

      // At most one real photo per comparable — never blank placeholder rows.
      const compUrl = c.photoPaths
        .map((p) => photoDataUrls[p])
        .find((u): u is string => Boolean(u));
      if (compUrl) {
        const imgW = Math.min(220, contentW * 0.42);
        const imgH = imgW / (3 / 2);
        y = ensureSpace(doc, y, imgH + 12);
        try {
          const format = jsPdfImageFormat(compUrl);
          if (format) doc.addImage(compUrl, format, MARGIN, y, imgW, imgH);
        } catch {
          // Skip failed decode.
        }
        y += imgH + 8;
      }

      // Mini stats
      doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
      doc.roundedRect(MARGIN, y, contentW, 32, 2, 2, "F");
      const mini: Array<[string, string]> = [
        ["Status", "Active"],
        ["Bed / bath", `${payload.unitType.beds}/${payload.unitType.baths}`],
        [
          "Sq ft",
          c.sqftMin != null && c.sqftMax != null && c.sqftMin !== c.sqftMax
            ? `${c.sqftMin}–${c.sqftMax}`
            : num(c.sqftMin ?? c.sqftMax),
        ],
        [
          "List rent",
          c.rentMin != null && c.rentMax != null && c.rentMin !== c.rentMax
            ? `${money(c.rentMin)}–${money(c.rentMax)}`
            : money(c.monthlyRent),
        ],
        ["$ / sq ft", psf(c.psf)],
        ["DOM", num(c.daysOnMarket)],
      ];
      const miniW = contentW / mini.length;
      mini.forEach(([label, value], i) => {
        const x = MARGIN + i * miniW + 4;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
        doc.text(label, x, y + 11);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(
          label === "Status" ? PDF_BRAND.good.r : PDF_BRAND.ink.r,
          label === "Status" ? PDF_BRAND.good.g : PDF_BRAND.ink.g,
          label === "Status" ? PDF_BRAND.good.b : PDF_BRAND.ink.b,
        );
        doc.text(value, x, y + 23);
      });
      y += 40;

      if (c.notes) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
        const noteLines = doc.splitTextToSize(c.notes, contentW);
        y = ensureSpace(doc, y, noteLines.length * 11 + 8);
        doc.text(noteLines, MARGIN, y);
        y += noteLines.length * 11 + 10;
      } else {
        y += 8;
      }
    }
  };

  renderTier("Strongest matches", byTier.strongest);
  renderTier("Moderate matches", byTier.moderate);
  renderTier("Context only", [...byTier.context, ...byTier.other]);

  // Excluded
  y = ensureSpace(doc, y, 60);
  y = drawSectionTitle(doc, "Reviewed and excluded", y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  const excludedLines = [
    ...payload.comparables.approvedExcludedFromStats.map(
      (c) => `• ${c.name} — ${c.exclusionReason ?? "excluded from stats"}`,
    ),
  ];
  if (payload.comparables.rejectedOrUnreviewedOmittedCount > 0) {
    excludedLines.push(
      `• ${payload.comparables.rejectedOrUnreviewedOmittedCount} listing(s) still awaiting review or excluded earlier were omitted from pricing`,
    );
  }
  if (!excludedLines.length) excludedLines.push("• None listed");
  for (const line of excludedLines) {
    y = ensureSpace(doc, y, 14);
    const wrapped = doc.splitTextToSize(line, contentW);
    doc.text(wrapped, MARGIN, y);
    y += wrapped.length * 11 + 2;
  }

  // Weekly
  y = ensureSpace(doc, y, 100);
  const latest = payload.weekly.latestWeek;
  y = drawSectionTitle(
    doc,
    latest
      ? `Weekly listing update — ${latest.weekStart} – ${latest.weekEnd}`
      : "Weekly listing update",
    y,
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  doc.text(payload.weekly.scopeNote, MARGIN, y);
  y += 12;

  if (latest) {
    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN },
      head: [["Metric", "This week", "Listing to date"]],
      body: [
        [
          "Zillow impressions",
          num(latest.zillow.weekly.impressions),
          num(latest.zillow.listingToDate.impressions),
        ],
        [
          "Zillow listing views",
          num(latest.zillow.weekly.listingViews),
          num(latest.zillow.listingToDate.listingViews),
        ],
        [
          "Zillow total leads",
          num(latest.zillow.weekly.totalLeads),
          num(latest.zillow.listingToDate.totalLeads),
        ],
        ["Apartments.com phones", num(latest.apartments.phoneCalls), "—"],
        ["Apartments.com emails", num(latest.apartments.emails), "—"],
        [
          "Apartments.com tours / apps",
          `${num(latest.apartments.tours)} / ${num(latest.apartments.applications)}`,
          "—",
        ],
      ],
      styles: {
        fontSize: 8,
        cellPadding: 4,
        textColor: [PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b],
        lineColor: [RULE.r, RULE.g, RULE.b],
        lineWidth: 0.3,
      },
      headStyles: {
        fillColor: [PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b],
        textColor: [PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b],
        fontStyle: "bold",
      },
      theme: "plain",
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 14;

    y = ensureSpace(doc, y, 90);
    y = drawSectionTitle(doc, "What prospects told us", y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    const feedback = latest.agent.prospectFeedbackSummary ?? "—";
    const feedbackLines = doc.splitTextToSize(feedback, contentW);
    doc.text(feedbackLines, MARGIN, y);
    y += feedbackLines.length * 11 + 10;

    y = ensureSpace(doc, y, 60);
    y = drawSectionTitle(doc, "What we are doing this week", y);
    const actions = [
      `Tours scheduled ${num(latest.agent.toursScheduled)} · completed ${num(latest.agent.toursCompleted)} · applications ${num(latest.agent.applicationsReceived)}`,
      `Agent weekly comments: ${latest.agent.weeklyComments ?? "—"}`,
      `Actions planned: ${latest.agent.actionsPlannedNextWeek ?? "—"}`,
    ];
    for (const bit of actions) {
      y = ensureSpace(doc, y, 20);
      const lines = doc.splitTextToSize(bit, contentW);
      doc.text(lines, MARGIN, y);
      y += lines.length * 11 + 4;
    }
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    const missingWeek = doc.splitTextToSize(
      `No weekly marketing data for this reporting period (${payload.report.periodStart} – ${payload.report.periodEnd}). Figures from other weeks are not shown as current-week performance.`,
      contentW,
    );
    doc.text(missingWeek, MARGIN, y);
    y += missingWeek.length * 11 + 8;
  }

  y = ensureSpace(doc, y, 40);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const sources = doc.splitTextToSize(
    "Sources: reviewed Rentometer, HelloData, MLS, Zillow, and Apartments.com inputs for this reporting period. Prospect contact details are not included.",
    contentW,
  );
  doc.text(sources, MARGIN, y);

  drawCenteredFooter(doc, payload, mode);
  const arrayBuffer = doc.output("arraybuffer");
  return {
    bytes: new Uint8Array(arrayBuffer),
    pageCount: doc.getNumberOfPages(),
  };
}
