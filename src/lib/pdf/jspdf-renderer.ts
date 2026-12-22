import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { narrativeSectionBlocks, normalizeNarrativeText } from "@/lib/reports/narrative-document";
import { selectSubjectPhotoPaths } from "@/lib/photos/select-for-pdf";
import { jsPdfImageFormat } from "@/lib/photos/load-for-pdf";
import { PDF_BRAND } from "./brand";
import type { PdfMode } from "./finalization";
import { money, num, psf } from "./format";
import { getPklLogoDataUrl } from "./logo";
import { drawComparableMapSection } from "./draw-comp-map";
import {
  comparableAmenityPresentation,
  toursPresentation,
} from "./presentation";
import {
  COMPARABLE_TIER_HEADINGS,
  COMPARABLE_TIER_ORDER,
  groupComparablesByTier,
  sortComparablesByTier,
} from "@/lib/reports/comparable-tiers";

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

function splitAmenities(
  amenities: string[],
  explicit?: { community?: string[]; inUnit?: string[] },
): { inUnit: string[]; building: string[] } {
  if (explicit?.community?.length || explicit?.inUnit?.length) {
    return {
      building: (explicit.community ?? []).map((a) => a.trim()).filter(Boolean),
      inUnit: (explicit.inUnit ?? []).map((a) => a.trim()).filter(Boolean),
    };
  }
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

/** Bottom reserve above footer rule (footer at h-36 / h-22). */
const FOOTER_RESERVE_PT = 52;
const PAGE_TOP_PT = 52;

function ensureSpace(doc: DocWithTable, y: number, need: number): number {
  const h = doc.internal.pageSize.getHeight();
  if (y + need < h - FOOTER_RESERVE_PT) return y;
  doc.addPage();
  return PAGE_TOP_PT;
}

/** Measure wrapped text height for keep-together / page-break decisions. */
function measureTextHeight(
  doc: jsPDF,
  text: string,
  maxWidth: number,
  fontSize: number,
  lineHeight = 1.25,
): number {
  doc.setFontSize(fontSize);
  const lines = doc.splitTextToSize(text, maxWidth);
  return Math.max(1, lines.length) * fontSize * lineHeight;
}

function estimateCompCardHeight(
  doc: DocWithTable,
  c: CanonicalReportPayload["comparables"]["approvedIncluded"][number],
  payload: CanonicalReportPayload,
  contentW: number,
  photoDataUrls: Record<string, string>,
): number {
  let h = 14; // name + tier
  const zip = c.postalCode ? ` ${c.postalCode}` : "";
  const status = c.isActive ? "Active" : "Inactive";
  const addr = `${c.addressLine1}, ${c.city}, ${c.state}${zip}${c.distanceMiles != null ? ` · ${c.distanceMiles} mi` : ""} · ${sourceLine(c)} · ${status}`;
  h += measureTextHeight(doc, addr, contentW, 8, 1.25) + 4;
  const photoCount = c.photoPaths
    .map((p) => photoDataUrls[p])
    .filter(Boolean)
    .slice(0, 3).length;
  if (photoCount > 0) {
    const imgW = (contentW - 12) / 3;
    h += imgW / 1.5 + 8;
  }
  h += 40; // stats band
  const amen = comparableAmenityPresentation(c.communityAmenities, c.unitAmenities);
  if (amen.bothEmpty && amen.compactLine) {
    h += 18;
  } else {
    const colW = (contentW - 12) / 2;
    const leftH = amen.community.length
      ? 14 + amen.community.reduce((sum, item) => sum + measureTextHeight(doc, `• ${item}`, colW, 9, 1.22), 0)
      : 0;
    const rightH = amen.inUnit.length
      ? 14 + amen.inUnit.reduce((sum, item) => sum + measureTextHeight(doc, `• ${item}`, colW, 9, 1.22), 0)
      : 0;
    h += Math.max(leftH, rightH) + 6;
  }
  if (c.notes) {
    h += measureTextHeight(doc, c.notes, contentW, 8.5, 1.25) + 10;
  } else {
    h += 8;
  }
  void payload;
  return h;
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

function sourceLine(c: {
  sourceType: string;
  mlsNumber?: string | null;
}): string {
  const base = labelSource(c.sourceType);
  return c.mlsNumber ? `${base} · MLS #${c.mlsNumber}` : base;
}

function sqftCell(c: { sqftMin: number | null; sqftMax: number | null }): string {
  if (c.sqftMin != null && c.sqftMax != null && c.sqftMin !== c.sqftMax) {
    return `${c.sqftMin}–${c.sqftMax}`;
  }
  return num(c.sqftMin ?? c.sqftMax);
}

function rentCell(c: {
  rentMin: number | null;
  rentMax: number | null;
  monthlyRent: number | null;
}): string {
  if (c.rentMin != null && c.rentMax != null && c.rentMin !== c.rentMax) {
    return `${money(c.rentMin)}–${money(c.rentMax)}`;
  }
  return money(c.monthlyRent);
}

function drawSectionTitle(
  doc: jsPDF,
  title: string,
  y: number,
  minFollowing = 40,
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  const titleLines = doc.splitTextToSize(title, pageWidth - MARGIN * 2);
  // Keep the heading with the first block of following content.
  y = ensureSpace(doc as DocWithTable, y, titleLines.length * 15 + 8 + minFollowing);
  doc.text(titleLines, MARGIN, y);
  doc.setDrawColor(RULE.r, RULE.g, RULE.b);
  doc.setLineWidth(0.8);
  const lastLineY = y + (titleLines.length - 1) * 15;
  doc.line(MARGIN, lastLineY + 5, pageWidth - MARGIN, lastLineY + 5);
  return lastLineY + 18;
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
    const y = ensureSpace(doc, startY, 48);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.text("Rent range chart", MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const msg = doc.splitTextToSize(
      "No chart yet — approve at least one comparable with a rent in Confirm comparable data, then regenerate the PDF.",
      contentW,
    );
    doc.text(msg, MARGIN, y + 14);
    return y + 14 + msg.length * 12 + 8;
  }

  const y = ensureSpace(doc, startY, 110);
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
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const minV = Math.floor((rawMin * 0.96) / 25) * 25;
  const maxV = Math.ceil((rawMax * 1.04) / 25) * 25;
  const span = Math.max(maxV - minV, 25);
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

  // Blended average diamond
  if (chart.blendedAverage != null && Number.isFinite(chart.blendedAverage)) {
    const x = toX(chart.blendedAverage);
    const yMid = chartY + 37;
    const s = 4;
    doc.setFillColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    doc.triangle(x, yMid - s, x - s, yMid, x + s, yMid, "F");
    doc.triangle(x, yMid + s, x - s, yMid, x + s, yMid, "F");
  }

  // Recommended navy bar (label sits above the bar, matching the gold HTML twin)
  if (chart.recommendedLow != null && chart.recommendedHigh != null) {
    const x1 = toX(Math.min(chart.recommendedLow, chart.recommendedHigh));
    const x2 = toX(Math.max(chart.recommendedLow, chart.recommendedHigh));
    const barW = Math.max(x2 - x1, 18);
    doc.setFillColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.roundedRect(x1, chartY + 10, barW, 14, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    const recLabel = `Recommended: ${money(chart.recommendedLow)}–${money(chart.recommendedHigh)}`;
    const labelX = Math.min(x1, chartX + chartW - 160);
    doc.text(recLabel, Math.max(chartX, labelX), chartY + 8);
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const legend = doc.splitTextToSize(
    `Navy bar: recommended asking rent. Outlined box: full comparable range (${money(chart.rangeLow)}–${money(chart.rangeHigh)}). Grey ticks: each comparable. Diamond: blended average.`,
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
  const displayName =
    payload.property.marketingName?.trim() &&
    payload.property.marketingName.trim().toLowerCase() !==
      payload.property.name.trim().toLowerCase()
      ? `${payload.property.marketingName.trim()} (${payload.property.name})`
      : payload.property.name;
  const subtitle = `${displayName} — ${payload.unitType.beds} Bedroom / ${payload.unitType.baths} Bath`;
  const subtitleLines = doc.splitTextToSize(subtitle, titleMaxW);
  doc.text(subtitleLines, MARGIN, y);
  y += subtitleLines.length * 14 + 2;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
  const prepared = payload.report.preparedBy ?? PDF_BRAND.company;
  const meta = `${payload.property.addressLine1}, ${payload.property.city}, ${payload.property.state} ${payload.property.postalCode} · Prepared by ${prepared} · ${formatPreparedDate(payload.assembledAt) || `${payload.report.periodStart} – ${payload.report.periodEnd}`}`;
  const metaLines = doc.splitTextToSize(normalizeNarrativeText(meta), titleMaxW);
  doc.text(metaLines, MARGIN, y);
  y += metaLines.length * 11 + 8;

  // Navy header rule (matches gold HTML border-bottom: 3px solid navy)
  doc.setDrawColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
  doc.setLineWidth(2.2);
  doc.line(MARGIN, y, pageWidth - MARGIN, y);
  y += 16;

  // Subject stats strip — 855 gold: heading, then photos, then facts.
  y = drawSectionTitle(doc, "Subject property", y);

  // Subject photos — only real embeds (1–3). Never paint empty placeholder grids.
  const subjectPaths = selectSubjectPhotoPaths(payload);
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
    if (anyDrawn) {
      y += imgH + 10;
    } else {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
      doc.text(
        "Subject photographs are on file but could not be embedded into this PDF.",
        MARGIN,
        y,
      );
      y += 14;
    }
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(
      subjectPaths.length > 0
        ? "Subject photographs are on file but could not be loaded into this PDF."
        : "No subject photographs selected yet — choose them in Choose subject photos, then regenerate.",
      MARGIN,
      y,
    );
    y += 14;
  }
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
  const { inUnit, building } = splitAmenities(payload.property.amenities, {
    community: payload.property.communityAmenities,
    inUnit: payload.property.unitAmenities,
  });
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
  const leftY = drawBullets(doc, inUnit, leftX, colTop + 14, halfW);
  let rightY = drawBullets(doc, building, rightX, colTop + 14, halfW);

  if (payload.propertyNotes?.trim()) {
    rightY += 4;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const feeLines = doc.splitTextToSize(payload.propertyNotes.trim(), halfW);
    doc.text(feeLines, rightX, rightY);
    rightY += feeLines.length * 10 + 4;
  }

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
    head: [
      [
        "Unit",
        "Bed / bath",
        "Sq ft",
        "Available",
        "Asking rent",
        "$ / sq ft",
        "Price history",
      ],
    ],
    body:
      payload.availableUnits.length > 0
        ? payload.availableUnits.map((u) => [
            u.unitNumber,
            `${payload.unitType.beds} bd / ${payload.unitType.baths} ba`,
            num(u.sqft),
            u.availableDate || (u.status === "available" ? "Now" : u.status),
            money(u.askingRent),
            u.askingRent != null && u.sqft ? psf(u.askingRent / u.sqft) : "—",
            u.notes?.trim() ||
              (u.marketRent != null &&
              u.askingRent != null &&
              u.marketRent !== u.askingRent
                ? `Prior ask ${money(u.marketRent)}`
                : "—"),
          ])
        : [["—", "—", "—", "—", "—", "—", "—"]],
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

  // 855 gold: subject block fills page 1; recommendation starts a fresh page.
  doc.addPage();
  y = 56;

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

  // Narrative (section titles + paragraphs — avoids one giant wall of text)
  const blocks = payload.narrative.document
    ? narrativeSectionBlocks(payload.narrative.document.sections)
    : [{ title: "Summary", paragraphs: ["Narrative not yet approved."] }];
  for (const block of blocks) {
    y = ensureSpace(doc, y, 28);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.text(block.title, MARGIN, y);
    y += 13;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
    for (const paragraph of block.paragraphs) {
      const narrativeLines = doc.splitTextToSize(
        normalizeNarrativeText(paragraph),
        contentW,
      );
      for (const line of narrativeLines) {
        y = ensureSpace(doc, y, 13);
        doc.text(line, MARGIN, y);
        y += 12.5;
      }
      y += 6;
    }
    y += 4;
  }
  y += 6;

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

  // 855 gold: recommendation page stays on page 2; comps summary starts page 3+.
  doc.addPage();
  y = 56;

  // Comps table
  y = drawSectionTitle(doc, "The comparables side by side", y);
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN },
    showHead: "everyPage",
    head: [
      [
        "#",
        "Property",
        "Source",
        "Built",
        "Sq ft",
        "Rent",
        "$ / sq ft",
        "DOM",
        "Distance",
        "Status",
      ],
    ],
    body:
      sortComparablesByTier(payload.comparables.approvedIncluded).length > 0
        ? sortComparablesByTier(payload.comparables.approvedIncluded).map((c, index) => [
            String(index + 1),
            c.name,
            sourceLine(c),
            num(c.yearBuilt),
            sqftCell(c),
            rentCell(c),
            psf(c.psf),
            num(c.daysOnMarket),
            c.distanceMiles != null ? `${c.distanceMiles} mi` : "—",
            c.isActive ? "Active" : "Inactive",
          ])
        : [
            [
              "—",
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

  if (payload.pricing.marketStats?.length) {
    y = ensureSpace(doc, y, 40);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    const marketLine = `HelloData market context: ${payload.pricing.marketStats
      .map((m) => {
        const bits = [
          m.unitTypeLabel,
          m.listings != null ? `${m.listings} listings` : null,
          m.askingRent != null ? `avg ask ${money(m.askingRent)}` : null,
          m.daysOnMarket != null ? `${m.daysOnMarket} DOM` : null,
        ].filter(Boolean);
        return bits.join(", ");
      })
      .join("; ")}.`;
    const marketWrapped = doc.splitTextToSize(marketLine, contentW);
    doc.text(marketWrapped, MARGIN, y);
    y += marketWrapped.length * 10 + 8;
  }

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

  // Comp cards by tier — Strongest, then Moderate, then Context. Empty tiers omitted.
  const orderedComps = sortComparablesByTier(payload.comparables.approvedIncluded);
  const markerById = new Map(
    orderedComps.map((comp, index) => [comp.comparablePropertyId, index + 1] as const),
  );
  const grouped = groupComparablesByTier(orderedComps);
  let openedComparableHeading = false;

  const renderTier = (
    title: string,
    comps: typeof payload.comparables.approvedIncluded,
  ) => {
    if (!comps.length) return;
    const firstCard = comps[0]!;
    const minCard = Math.min(
      estimateCompCardHeight(doc, firstCard, payload, contentW, photoDataUrls),
      96,
    );
    // Keep heading with the first card so a tier title is never stranded at page end.
    y = ensureSpace(doc, y, 58 + minCard);
    if (!openedComparableHeading) {
      y = drawSectionTitle(doc, "Comparable properties", y, minCard + 24);
      openedComparableHeading = true;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    const headingLines = doc.splitTextToSize(title, contentW);
    y = ensureSpace(doc, y, headingLines.length * 13 + minCard);
    doc.text(headingLines, MARGIN, y);
    y += headingLines.length * 13 + 4;

    for (const c of comps) {
      // Prefer keeping the whole card together; if taller than a page, fall back
      // to keeping the heading + address + photos + stats band intact.
      const estimated = estimateCompCardHeight(doc, c, payload, contentW, photoDataUrls);
      const pageBody = doc.internal.pageSize.getHeight() - FOOTER_RESERVE_PT - PAGE_TOP_PT;
      y = ensureSpace(doc, y, Math.min(estimated, pageBody - 8));

      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
      const nameLines = doc.splitTextToSize(
        `${markerById.get(c.comparablePropertyId) ?? ""}. ${c.name}`,
        contentW - 110,
      );
      doc.text(nameLines, MARGIN, y);
      doc.setFontSize(8);
      const tierColor = matchTierColor(c.matchTier);
      doc.setTextColor(tierColor.r, tierColor.g, tierColor.b);
      doc.text(labelMatch(c.matchTier), pageWidth - MARGIN, y, { align: "right" });
      y += Math.max(12, nameLines.length * 12);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
      const zip = c.postalCode ? ` ${c.postalCode}` : "";
      const status = c.isActive ? "Active" : "Inactive";
      const addr = `${c.addressLine1}, ${c.city}, ${c.state}${zip}${c.distanceMiles != null ? ` · ${c.distanceMiles} mi` : ""} · ${sourceLine(c)} · ${status}`;
      const addrLines = doc.splitTextToSize(addr, contentW);
      doc.text(addrLines, MARGIN, y);
      y += addrLines.length * 10 + 4;

      // Up to 3 real photos — collapse entirely when none (no empty placeholders).
      const compUrls = c.photoPaths
        .map((p) => photoDataUrls[p])
        .filter((u): u is string => Boolean(u))
        .slice(0, 3);
      if (compUrls.length > 0) {
        const gap = 6;
        const slotCount = 3;
        const imgW = (contentW - gap * (slotCount - 1)) / slotCount;
        const imgH = imgW / (3 / 2);
        y = ensureSpace(doc, y, imgH + 12);
        let x = MARGIN;
        for (const compUrl of compUrls) {
          try {
            const format = jsPdfImageFormat(compUrl);
            if (format) doc.addImage(compUrl, format, x, y, imgW, imgH);
          } catch {
            // Skip failed decode.
          }
          x += imgW + gap;
        }
        y += imgH + 8;
      }

      y = ensureSpace(doc, y, 40);
      doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
      doc.roundedRect(MARGIN, y, contentW, 32, 2, 2, "F");
      const mini: Array<[string, string]> = [
        ["Built", num(c.yearBuilt)],
        [
          "Units / stories",
          c.totalUnits == null && c.stories == null
            ? "—"
            : `${num(c.totalUnits)} / ${num(c.stories)}`,
        ],
        ["Bed / bath", `${payload.unitType.beds}/${payload.unitType.baths}`],
        ["Sq ft", sqftCell(c)],
        ["Rent", rentCell(c)],
        ["$ / sq ft", psf(c.psf)],
        ["Distance", c.distanceMiles != null ? `${c.distanceMiles} mi` : "—"],
        ["DOM", num(c.daysOnMarket)],
      ];
      const miniW = contentW / mini.length;
      mini.forEach(([label, value], i) => {
        const x = MARGIN + i * miniW + 3;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(5.5);
        doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
        doc.text(label, x, y + 11);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
        const valueLines = doc.splitTextToSize(value, miniW - 4);
        doc.text(valueLines[0] ?? "—", x, y + 23);
      });
      y += 40;

      const amen = comparableAmenityPresentation(c.communityAmenities, c.unitAmenities);
      if (amen.bothEmpty && amen.compactLine) {
        y = ensureSpace(doc, y, 18);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
        doc.text(amen.compactLine, MARGIN, y);
        y += 14;
      } else if (amen.community.length || amen.inUnit.length) {
        const amenBlockH = Math.max(
          amen.community.length ? 14 + amen.community.length * 12 : 0,
          amen.inUnit.length ? 14 + amen.inUnit.length * 12 : 0,
        );
        y = ensureSpace(doc, y, Math.min(amenBlockH, 80));
        const amenTop = y;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
        if (amen.community.length > 0) {
          doc.text("Community / building", MARGIN, amenTop);
        }
        if (amen.inUnit.length > 0) {
          doc.text(
            "In-unit",
            amen.community.length > 0 ? MARGIN + halfW + colGap : MARGIN,
            amenTop,
          );
        }
        const amenLeft =
          amen.community.length > 0
            ? drawBullets(doc, amen.community, MARGIN, amenTop + 12, halfW)
            : amenTop;
        const amenRight =
          amen.inUnit.length > 0
            ? drawBullets(
                doc,
                amen.inUnit,
                amen.community.length > 0 ? MARGIN + halfW + colGap : MARGIN,
                amenTop + 12,
                halfW,
              )
            : amenTop;
        y = Math.max(amenLeft, amenRight) + 6;
      }

      if (c.notes) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
        const noteLines = doc.splitTextToSize(c.notes, contentW);
        y = ensureSpace(doc, y, noteLines.length * 11 + 8);
        doc.text(noteLines, MARGIN, y);
        y += noteLines.length * 11 + 10;
      } else {
        y += 6;
      }
    }
  };

  for (const tier of COMPARABLE_TIER_ORDER) {
    renderTier(COMPARABLE_TIER_HEADINGS[tier], grouped[tier]);
  }

  y = drawComparableMapSection(doc, payload, y, {
    margin: MARGIN,
    contentWidth: contentW,
    ensureSpace: (yy, h) => ensureSpace(doc, yy, h),
  });

  // Excluded
  y = ensureSpace(doc, y, 60);
  y = ensureSpace(doc, y, 48);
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
    if (latest.agent.weeklyComments) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
      const commentLines = doc.splitTextToSize(latest.agent.weeklyComments, contentW);
      doc.text(commentLines, MARGIN, y);
      y += commentLines.length * 11 + 8;
    }

    const convWeek =
      latest.zillow.conversionWeek != null
        ? `${(latest.zillow.conversionWeek * 100).toFixed(1)}%`
        : "—";
    const convToDate =
      latest.zillow.conversionToDate != null
        ? `${(latest.zillow.conversionToDate * 100).toFixed(1)}%`
        : "—";

    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN },
      head: [["Zillow metric", "This week", "Listing to date"]],
      body: [
        [
          "Impressions",
          num(latest.zillow.weekly.impressions),
          num(latest.zillow.listingToDate.impressions),
        ],
        [
          "Listing views",
          num(latest.zillow.weekly.listingViews),
          num(latest.zillow.listingToDate.listingViews),
        ],
        [
          "Total leads",
          num(latest.zillow.weekly.totalLeads),
          num(latest.zillow.listingToDate.totalLeads),
        ],
        [
          "Phone leads",
          num(latest.zillow.weekly.phoneLeads),
          num(latest.zillow.listingToDate.phoneLeads),
        ],
        [
          "Email leads",
          num(latest.zillow.weekly.emailLeads),
          num(latest.zillow.listingToDate.emailLeads),
        ],
        ["Ad impressions", num(latest.zillow.weekly.adImpressions), "—"],
        ["Ad clicks", num(latest.zillow.weekly.adClicks), "—"],
        ["Views to leads", convWeek, convToDate],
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
    y = (doc.lastAutoTable?.finalY ?? y) + 10;

    autoTable(doc, {
      startY: y,
      margin: { left: MARGIN, right: MARGIN },
      head: [["Apartments.com", "This week"]],
      body: [
        ["Phone calls", num(latest.apartments.phoneCalls)],
        ["Emails", num(latest.apartments.emails)],
        ["Total leads", num(latest.apartments.totalLeads)],
        ["Tours booked", num(latest.apartments.tours)],
        ["Applications", num(latest.apartments.applications)],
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

  // Tours / prospect feedback always render (even when weekly metrics are missing).
  const tours = toursPresentation(latest?.agent ?? null);
  y = ensureSpace(doc, y, 70);
  y = drawSectionTitle(doc, "Tours and prospect feedback", y);
  const tourStrip: Array<[string, string]> = [
    ["Tours requested", tours.toursRequested],
    ["Tours completed", tours.toursCompleted],
    ["Applications received", tours.applicationsReceived],
  ];
  doc.setFillColor(PDF_BRAND.surface.r, PDF_BRAND.surface.g, PDF_BRAND.surface.b);
  doc.roundedRect(MARGIN, y, contentW, 34, 2, 2, "F");
  const tourW = contentW / 3;
  tourStrip.forEach(([label, value], i) => {
    const x = MARGIN + i * tourW + 8;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(PDF_BRAND.muted.r, PDF_BRAND.muted.g, PDF_BRAND.muted.b);
    doc.text(label, x, y + 12);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(PDF_BRAND.navy.r, PDF_BRAND.navy.g, PDF_BRAND.navy.b);
    doc.text(value, x, y + 26);
  });
  y += 44;

  y = ensureSpace(doc, y, 60);
  y = drawSectionTitle(doc, "What prospects told us", y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(PDF_BRAND.ink.r, PDF_BRAND.ink.g, PDF_BRAND.ink.b);
  const feedbackLines = doc.splitTextToSize(tours.prospectFeedback, contentW);
  doc.text(feedbackLines, MARGIN, y);
  y += feedbackLines.length * 11 + 10;

  y = ensureSpace(doc, y, 60);
  y = drawSectionTitle(doc, "What we are doing this week", y);
  const actionLines = doc.splitTextToSize(tours.actionsThisWeek, contentW);
  doc.text(actionLines, MARGIN, y);
  y += actionLines.length * 11 + 8;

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
