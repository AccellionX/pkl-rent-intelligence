/**
 * Word export of an approved canonical report.
 * Displays snapshot numbers only — never recomputes pricing or weekly figures.
 */

import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type FileChild,
} from "docx";
import { money, num, psf, safeHttpUrl } from "@/lib/pdf/format";
import {
  comparableAmenityPresentation,
  toursPresentation,
} from "@/lib/pdf/presentation";
import { narrativeSectionBlocks } from "@/lib/reports/narrative-document";
import {
  COMPARABLE_TIER_HEADINGS,
  COMPARABLE_TIER_ORDER,
  groupComparablesByTier,
  sortComparablesByTier,
} from "@/lib/reports/comparable-tiers";
import type {
  AssembledComparable,
  AssembledWeek,
  CanonicalReportPayload,
} from "@/lib/reports/types";

/** Phase 2A Word brand. Gold is used for rules; navy carries body headings. */
const NAVY = "1B2A4A";
const BEIGE = "F5F0E6";
const GOLD = "C4A35A";
const INK = "1B1D22";
const MUTED = "6F737A";
const LINE = "E4E0D6";
const WHITE = "FFFFFF";

const CONTENT_DXA = 10080;
const FONT = "Calibri";

const PNG_FALLBACK = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

export type RenderCanonicalReportDocxOptions = {
  payload: CanonicalReportPayload;
  photoDataUrls?: Record<string, string>;
  mapSvg?: string | null;
  mapUnmapped?: Array<{ label: string; reason: string }>;
};

type Block = FileChild;

const hairline = { style: BorderStyle.SINGLE, size: 4, color: LINE } as const;
const cellBorders = {
  top: hairline,
  bottom: hairline,
  left: hairline,
  right: hairline,
};

function run(
  text: string,
  opts?: { bold?: boolean; size?: number; color?: string; italics?: boolean },
): TextRun {
  return new TextRun({
    text,
    bold: opts?.bold,
    italics: opts?.italics,
    size: opts?.size ?? 21,
    color: opts?.color ?? INK,
    font: FONT,
  });
}

function para(
  text: string,
  opts?: { bold?: boolean; size?: number; color?: string; after?: number; italics?: boolean },
): Paragraph {
  return new Paragraph({
    spacing: { after: opts?.after ?? 80 },
    children: [
      run(text, {
        bold: opts?.bold,
        size: opts?.size,
        color: opts?.color,
        italics: opts?.italics,
      }),
    ],
  });
}

function heading(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel] = HeadingLevel.HEADING_1): Paragraph {
  const size = level === HeadingLevel.HEADING_1 ? 32 : 26;
  return new Paragraph({
    heading: level,
    keepNext: true,
    keepLines: true,
    border:
      level === HeadingLevel.HEADING_1
        ? { bottom: { style: BorderStyle.SINGLE, size: 12, color: GOLD, space: 1 } }
        : undefined,
    spacing: { before: level === HeadingLevel.HEADING_1 ? 220 : 140, after: 80 },
    children: [run(text, { bold: true, size, color: NAVY })],
  });
}

function bullet(text: string): Paragraph {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 40 },
    children: [run(text)],
  });
}

function cell(
  text: string,
  width: number,
  opts?: { header?: boolean; fill?: string; bold?: boolean; color?: string },
): TableCell {
  const header = Boolean(opts?.header);
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders: cellBorders,
    shading: {
      type: ShadingType.CLEAR,
      fill: header ? NAVY : opts?.fill ?? WHITE,
    },
    margins: { top: 48, bottom: 48, left: 64, right: 64 },
    children: [
      new Paragraph({
        children: [
          run(text || "—", {
            bold: header || opts?.bold,
            size: header ? 16 : 18,
            color: header ? WHITE : opts?.color ?? INK,
          }),
        ],
      }),
    ],
  });
}

function table(rows: TableRow[], widths: number[]): Table {
  return new Table({
    width: { size: CONTENT_DXA, type: WidthType.DXA },
    columnWidths: widths,
    rows,
  });
}

function headerRow(labels: string[], widths: number[]): TableRow {
  return new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: labels.map((label, i) => cell(label, widths[i] ?? widths[widths.length - 1]!, { header: true })),
  });
}

function textRow(values: string[], widths: number[], fill?: string): TableRow {
  return new TableRow({
    cantSplit: true,
    children: values.map((value, i) => cell(value, widths[i] ?? widths[widths.length - 1]!, { fill })),
  });
}

function kvTable(pairs: Array<[string, string]>): Table {
  const widths = [3200, 6880];
  return table(
    pairs.map(([label, value], index) =>
      new TableRow({
        cantSplit: true,
        children: [
          cell(label, widths[0]!, { bold: true, fill: index % 2 === 0 ? BEIGE : WHITE, color: NAVY }),
          cell(value, widths[1]!, { fill: index % 2 === 0 ? BEIGE : WHITE }),
        ],
      }),
    ),
    widths,
  );
}

function blank(after = 120): Paragraph {
  return new Paragraph({ spacing: { after }, children: [] });
}

function labelSource(sourceType: string): string {
  const s = sourceType.toLowerCase();
  if (s.includes("rentometer")) return "Rentometer";
  if (s.includes("hellodata") || s.includes("hello")) return "HelloData";
  if (s.includes("mls")) return "MLS";
  if (s.includes("zillow")) return "Zillow";
  if (s.includes("apartment")) return "Apartments.com";
  return sourceType || "—";
}

function sourceLine(c: AssembledComparable): string {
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
  return money(c.monthlyRent ?? c.rentMin ?? c.rentMax);
}

function labelMatch(tier: string | null | undefined): string {
  if (tier === "strongest") return "Strongest match";
  if (tier === "moderate") return "Moderate match";
  if (tier === "context") return "Context only";
  return "—";
}

function addressLine(payload: CanonicalReportPayload): string {
  const p = payload.property;
  const line2 = p.addressLine2 ? `, ${p.addressLine2}` : "";
  return `${p.addressLine1}${line2}, ${p.city}, ${p.state} ${p.postalCode}`.replace(/\s+/g, " ").trim();
}

function docxFilename(payload: CanonicalReportPayload): string {
  const parts = [payload.property.name, payload.unitType.label, payload.report.periodEnd]
    .map((part) =>
      String(part ?? "")
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  const base = (parts.join(" — ") || "Pricing report").slice(0, 140);
  return `${base}.docx`;
}

function imageFromDataUrl(dataUrl: string, width: number, height: number): ImageRun | null {
  const match = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match?.[2]) return null;
  const kind = match[1]!.toLowerCase() === "png" ? "png" : "jpg";
  let data: Buffer;
  try {
    data = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  } catch {
    return null;
  }
  if (data.length < 32) return null;
  try {
    return new ImageRun({
      type: kind,
      data,
      transformation: { width, height },
      altText: { name: "Report photograph", description: "Photograph included in the approved report" },
    });
  } catch {
    return null;
  }
}

function photoParagraph(urls: string[], width: number, height: number): Paragraph | null {
  const runs = urls
    .map((url) => imageFromDataUrl(url, width, height))
    .filter((item): item is ImageRun => Boolean(item));
  if (!runs.length) return null;
  const children: Array<ImageRun | TextRun> = [];
  runs.forEach((image, index) => {
    if (index > 0) children.push(run("  "));
    children.push(image);
  });
  return new Paragraph({ spacing: { before: 80, after: 140 }, children });
}

function subjectPhotoUrls(
  payload: CanonicalReportPayload,
  urls: Record<string, string>,
): string[] {
  const ordered = [
    ...(payload.property.photos ?? [])
      .filter((photo) => !photo.comparablePropertyId)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((photo) => photo.storagePath),
    ...(payload.property.photoPaths ?? []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of ordered) {
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const url = urls[path];
    if (url) out.push(url);
  }
  return out.slice(0, 6);
}

function resolveMapRaster(opts: RenderCanonicalReportDocxOptions): string | null {
  const raw = opts.payload.comparableMap?.rasterDataUrl?.trim() || null;
  if (!raw?.startsWith("data:image/")) return null;
  return raw;
}

function resolveMapSvg(opts: RenderCanonicalReportDocxOptions): string | null {
  // Prefer roadmap raster; SVG schematic is not used as a map-image substitute.
  if (resolveMapRaster(opts)) return null;
  const raw = opts.mapSvg === undefined ? opts.payload.comparableMap?.svg : opts.mapSvg;
  const svg = (raw ?? "").trim();
  if (!svg.includes("<svg")) return null;
  return svg;
}

function resolveUnmapped(
  opts: RenderCanonicalReportDocxOptions,
): Array<{ label: string; reason: string }> {
  if (opts.mapUnmapped) return opts.mapUnmapped.filter((item) => item.label || item.reason);
  return (opts.payload.comparableMap?.unmapped ?? []).map((item) => ({
    label: item.label,
    reason: item.reason,
  }));
}

function mapRasterParagraph(dataUrl: string): Paragraph | null {
  const image = imageFromDataUrl(dataUrl, 620, 360);
  if (!image) return null;
  return new Paragraph({ spacing: { before: 80, after: 80 }, children: [image] });
}

function mapParagraph(svg: string): Paragraph | null {
  try {
    const image = new ImageRun({
      type: "svg",
      data: Buffer.from(svg, "utf8"),
      fallback: { type: "png", data: PNG_FALLBACK },
      transformation: { width: 620, height: 360 },
      altText: { name: "Comparable map", description: "Static map of the subject and comparables" },
    });
    return new Paragraph({ spacing: { before: 80, after: 140 }, children: [image] });
  } catch {
    return null;
  }
}

function amenityBlocks(community: string[], unit: string[]): Block[] {
  const amenity = comparableAmenityPresentation(community, unit);
  if (amenity.bothEmpty && amenity.compactLine) {
    return [para(amenity.compactLine, { italics: true, color: MUTED })];
  }
  const blocks: Block[] = [];
  if (amenity.community.length) {
    blocks.push(para("Community / building", { bold: true, color: NAVY, after: 40 }));
    blocks.push(...amenity.community.map((item) => bullet(item)));
  }
  if (amenity.inUnit.length) {
    blocks.push(para("In-unit", { bold: true, color: NAVY, after: 40 }));
    blocks.push(...amenity.inUnit.map((item) => bullet(item)));
  }
  return blocks;
}

function compCard(
  payload: CanonicalReportPayload,
  comp: AssembledComparable,
  urls: Record<string, string>,
  includePhotos: boolean,
  markerNumber?: number,
): Block[] {
  const zip = comp.postalCode ? ` ${comp.postalCode}` : "";
  const distance = comp.distanceMiles != null ? `${comp.distanceMiles} mi` : "—";
  const title = markerNumber != null ? `${markerNumber}. ${comp.name}` : comp.name;
  const blocks: Block[] = [
    para(title, { bold: true, size: 24, color: NAVY, after: 40 }),
    para(
      `${labelMatch(comp.matchTier)} · ${comp.addressLine1}, ${comp.city}, ${comp.state}${zip} · ${distance} · ${sourceLine(comp)} · ${comp.isActive ? "Active" : "Inactive"}`,
      { color: MUTED, size: 18 },
    ),
  ];
  if (includePhotos) {
    const photoUrls = comp.photoPaths
      .map((path) => urls[path])
      .filter((url): url is string => Boolean(url))
      .slice(0, 3);
    const photos = photoParagraph(photoUrls, 190, 127);
    if (photos) blocks.push(photos);
  }
  blocks.push(
    kvTable([
      ["Built", num(comp.yearBuilt)],
      [
        "Units / stories",
        comp.totalUnits == null && comp.stories == null
          ? "—"
          : `${num(comp.totalUnits)} / ${num(comp.stories)}`,
      ],
      ["Bed / bath", `${payload.unitType.beds}/${payload.unitType.baths}`],
      ["Sq ft", sqftCell(comp)],
      ["Rent", rentCell(comp)],
      ["$ / sq ft", psf(comp.psf)],
      ["Distance", distance],
      ["Days on market", num(comp.daysOnMarket)],
    ]),
    blank(80),
  );
  blocks.push(...amenityBlocks(comp.communityAmenities, comp.unitAmenities));
  const listing = safeHttpUrl(comp.listingUrl);
  if (listing) blocks.push(para(listing, { size: 18, color: NAVY }));
  if (comp.notes?.trim()) blocks.push(para(comp.notes.trim()));
  blocks.push(blank(80));
  return blocks;
}

function weeklyTables(week: AssembledWeek): Block[] {
  const conv = (value: number | null) =>
    value == null || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(1)}%`;
  const zWidths = [3600, 3240, 3240];
  const aWidths = [5040, 5040];
  const weekly = week.zillow.weekly ?? {};
  const toDate = week.zillow.listingToDate ?? {};
  return [
    table(
      [
        headerRow(["Zillow metric", "This week", "Listing to date"], zWidths),
        textRow(["Impressions", num(weekly.impressions), num(toDate.impressions)], zWidths),
        textRow(["Listing views", num(weekly.listingViews), num(toDate.listingViews)], zWidths, BEIGE),
        textRow(["Total leads", num(weekly.totalLeads), num(toDate.totalLeads)], zWidths),
        textRow(["Phone leads", num(weekly.phoneLeads), num(toDate.phoneLeads)], zWidths, BEIGE),
        textRow(["Email leads", num(weekly.emailLeads), num(toDate.emailLeads)], zWidths),
        textRow(["Ad impressions", num(weekly.adImpressions), "—"], zWidths, BEIGE),
        textRow(["Ad clicks", num(weekly.adClicks), "—"], zWidths),
        textRow(
          ["Views to leads", conv(week.zillow.conversionWeek), conv(week.zillow.conversionToDate)],
          zWidths,
          BEIGE,
        ),
      ],
      zWidths,
    ),
    blank(140),
    table(
      [
        headerRow(["Apartments.com", "This week"], aWidths),
        textRow(["Phone calls", num(week.apartments.phoneCalls)], aWidths),
        textRow(["Emails", num(week.apartments.emails)], aWidths, BEIGE),
        textRow(["Total leads", num(week.apartments.totalLeads)], aWidths),
        textRow(["Tours booked", num(week.apartments.tours)], aWidths, BEIGE),
        textRow(["Applications", num(week.apartments.applications)], aWidths),
      ],
      aWidths,
    ),
    blank(80),
  ];
}

function buildChildren(
  opts: RenderCanonicalReportDocxOptions,
  flags: { includeMap: boolean; includePhotos: boolean },
): Block[] {
  const payload = opts.payload;
  const urls = flags.includePhotos ? opts.photoDataUrls ?? {} : {};
  const blocks: Block[] = [];
  const property = payload.property;
  const displayName = property.marketingName?.trim() || property.name;

  blocks.push(
    new Paragraph({
      spacing: { after: 40 },
      children: [run("RENTAL PRICING ANALYSIS", { bold: true, size: 18, color: GOLD })],
    }),
    new Paragraph({
      spacing: { after: 40 },
      children: [run(displayName, { bold: true, size: 40, color: NAVY })],
    }),
    para(
      `${payload.unitType.label} · ${payload.report.periodStart} – ${payload.report.periodEnd}`,
      { color: MUTED },
    ),
    para(payload.report.title, { color: INK }),
  );
  if (payload.report.preparedBy) {
    blocks.push(para(`Prepared by ${payload.report.preparedBy}`, { color: MUTED, size: 18 }));
  }

  blocks.push(heading("Subject property"));
  blocks.push(
    para(property.name, { bold: true, size: 24, color: NAVY, after: 40 }),
    para(addressLine(payload)),
  );
  blocks.push(
    kvTable([
      ["Marketing name", property.marketingName?.trim() || "—"],
      ["Unit type", `${payload.unitType.label} (${payload.unitType.beds} bed / ${payload.unitType.baths} bath)`],
      ["Year built", num(property.yearBuilt)],
      ["Stories", num(property.stories)],
      ["Unit count", num(property.unitCount)],
      [
        "Description",
        payload.unitType.description?.trim() || "—",
      ],
    ]),
    blank(),
  );

  if (payload.availableUnits.length) {
    const widths = [1800, 1800, 2160, 2160, 2160];
    blocks.push(para("Available units", { bold: true, color: NAVY, after: 60 }));
    blocks.push(
      table(
        [
          headerRow(["Unit", "Sq ft", "Asking rent", "Status", "Available"], widths),
          ...payload.availableUnits.map((unit, index) =>
            textRow(
              [
                unit.unitNumber,
                num(unit.sqft),
                money(unit.askingRent),
                unit.status || "—",
                unit.availableDate || "—",
              ],
              widths,
              index % 2 === 0 ? BEIGE : WHITE,
            ),
          ),
        ],
        widths,
      ),
      blank(),
    );
  }

  if (payload.propertyNotes?.trim()) {
    blocks.push(para("Property notes", { bold: true, color: NAVY, after: 40 }));
    blocks.push(para(payload.propertyNotes.trim()));
  }

  const communityAmenities = property.communityAmenities ?? [];
  const unitAmenities = property.unitAmenities ?? [];
  const hasCategorizedAmenities =
    communityAmenities.length > 0 || unitAmenities.length > 0;
  if (hasCategorizedAmenities) {
    blocks.push(para("Building / community amenities", { bold: true, color: NAVY, after: 40 }));
    if (communityAmenities.length) {
      blocks.push(...communityAmenities.map((item) => bullet(item)));
    } else {
      blocks.push(para("None listed.", { italics: true, color: MUTED }));
    }
    blocks.push(para("In-unit amenities", { bold: true, color: NAVY, after: 40 }));
    if (unitAmenities.length) {
      blocks.push(...unitAmenities.map((item) => bullet(item)));
    } else {
      blocks.push(para("None listed.", { italics: true, color: MUTED }));
    }
  } else {
    blocks.push(para("Amenities", { bold: true, color: NAVY, after: 40 }));
    if (property.amenities.length) {
      blocks.push(...property.amenities.map((item) => bullet(item)));
    } else {
      blocks.push(para("No amenities recorded for the subject property.", { italics: true, color: MUTED }));
    }
  }

  const links = Object.entries(property.listingLinks ?? {})
    .map(([label, href]) => {
      const safe = safeHttpUrl(href);
      return safe ? `${label}: ${safe}` : null;
    })
    .filter((line): line is string => Boolean(line));
  if (links.length) {
    blocks.push(para("Where it is listed", { bold: true, color: NAVY, after: 40 }));
    blocks.push(...links.map((line) => bullet(line)));
  }

  if (flags.includePhotos) {
    const subjectPhotos = photoParagraph(subjectPhotoUrls(payload, urls), 220, 147);
    if (subjectPhotos) {
      blocks.push(para("Photographs", { bold: true, color: NAVY, after: 40 }));
      blocks.push(subjectPhotos);
    }
  }

  const low = payload.pricing.recommendedRentLow;
  const high = payload.pricing.recommendedRentHigh;
  const range =
    low == null && high == null
      ? "Recommended rent not set"
      : `${money(low)} – ${money(high)}`;
  blocks.push(heading("Pricing recommendation"));
  blocks.push(
    table(
      [
        new TableRow({
          cantSplit: true,
          children: [
            new TableCell({
              width: { size: CONTENT_DXA, type: WidthType.DXA },
              shading: { type: ShadingType.CLEAR, fill: NAVY },
              borders: {
                top: { style: BorderStyle.SINGLE, size: 8, color: GOLD },
                bottom: { style: BorderStyle.SINGLE, size: 8, color: GOLD },
                left: { style: BorderStyle.SINGLE, size: 16, color: GOLD },
                right: { style: BorderStyle.SINGLE, size: 8, color: GOLD },
              },
              margins: { top: 140, bottom: 140, left: 180, right: 180 },
              children: [
                new Paragraph({
                  children: [run(range, { bold: true, size: 36, color: GOLD })],
                }),
                new Paragraph({
                  spacing: { before: 40 },
                  children: [run("Recommended monthly rent", { size: 18, color: BEIGE })],
                }),
              ],
            }),
          ],
        }),
      ],
      [CONTENT_DXA],
    ),
    blank(),
  );

  const narrative = payload.narrative.document;
  if (narrative?.status === "approved") {
    const sections = narrativeSectionBlocks(narrative.sections);
    if (sections.length) {
      for (const section of sections) {
        blocks.push(para(section.title, { bold: true, color: NAVY, size: 22, after: 40 }));
        for (const paragraph of section.paragraphs) {
          blocks.push(para(paragraph));
        }
      }
    }
  } else {
    blocks.push(para("Narrative has not been approved for this version.", { italics: true, color: MUTED }));
  }

  const stats = payload.pricing.stats;
  const subjectAsking =
    payload.availableUnits.find((unit) => unit.askingRent != null)?.askingRent ?? null;
  const kpiPairs: Array<[string, string]> = [
    ["Recommended range", range],
    [
      `Blended average rent (${num(stats.eligibleGroupedCount)} comps)`,
      money(stats.blendedAverageRent),
    ],
    ["Average rent per sq ft", psf(stats.averagePsf)],
    ["Comparable rent range", `${money(stats.rangeLow)} – ${money(stats.rangeHigh)}`],
    ["Average days on market", num(stats.averageDaysOnMarket)],
    [
      "Average distance",
      stats.averageDistanceMiles != null ? `${stats.averageDistanceMiles} mi` : "—",
    ],
    ["Subject’s current asking", money(subjectAsking)],
    ["Approved comps", num(stats.approvedCount)],
  ];
  if (stats.rentometerSetAverage != null) {
    kpiPairs.push(["Rentometer set average", money(stats.rentometerSetAverage)]);
  }
  if (stats.hellodataSetAverage != null) {
    kpiPairs.push(["HelloData set average", money(stats.hellodataSetAverage)]);
  }
  if (stats.mlsSetAverage != null) {
    kpiPairs.push(["MLS set average", money(stats.mlsSetAverage)]);
  }
  blocks.push(para("Pricing summary", { bold: true, color: NAVY, after: 60 }));
  blocks.push(kvTable(kpiPairs), blank());

  if (payload.pricing.marketStats?.length) {
    blocks.push(para("Market context on file", { bold: true, color: NAVY, after: 40 }));
    for (const market of payload.pricing.marketStats) {
      const bits = [
        market.unitTypeLabel,
        market.listings != null ? `${market.listings} listings` : null,
        market.askingRent != null ? `avg ask ${money(market.askingRent)}` : null,
        market.daysOnMarket != null ? `${market.daysOnMarket} DOM` : null,
        market.sourceLabel || null,
      ].filter(Boolean);
      blocks.push(bullet(bits.join(" · ")));
    }
  }

  blocks.push(heading("Comparable summary"));
  const compWidths = [500, 1900, 1200, 750, 1050, 1450, 950, 730, 850, 700];
  const included = sortComparablesByTier(payload.comparables.approvedIncluded);
  blocks.push(
    table(
      [
        headerRow(
          ["#", "Property", "Source", "Built", "Sq ft", "Rent", "$ / sq ft", "DOM", "Distance", "Status"],
          compWidths,
        ),
        ...(included.length
          ? included.map((comp, index) =>
              textRow(
                [
                  String(index + 1),
                  comp.name,
                  sourceLine(comp),
                  num(comp.yearBuilt),
                  sqftCell(comp),
                  rentCell(comp),
                  psf(comp.psf),
                  num(comp.daysOnMarket),
                  comp.distanceMiles != null ? `${comp.distanceMiles}` : "—",
                  comp.isActive ? "Active" : "Inactive",
                ],
                compWidths,
                index % 2 === 0 ? BEIGE : WHITE,
              ),
            )
          : [textRow(["—", "No approved comparables in the pricing set", "—", "—", "—", "—", "—", "—", "—", "—"], compWidths)]),
      ],
      compWidths,
    ),
    blank(),
  );
  if (payload.comparables.methodology.length) {
    blocks.push(para("How comparables were chosen", { bold: true, color: NAVY, after: 40 }));
    blocks.push(...payload.comparables.methodology.map((step) => bullet(step)));
  }

  const grouped = groupComparablesByTier(included);
  const markerById = new Map(
    included.map((comp, index) => [comp.comparablePropertyId, index + 1] as const),
  );
  const tiers: Array<[string, AssembledComparable[]]> = COMPARABLE_TIER_ORDER.map((tier) => [
    COMPARABLE_TIER_HEADINGS[tier],
    grouped[tier],
  ]);
  let openedComparableHeading = false;
  for (const [title, comps] of tiers) {
    if (!comps.length) continue;
    if (!openedComparableHeading) {
      blocks.push(heading("Comparable properties"));
      openedComparableHeading = true;
    }
    blocks.push(heading(title, HeadingLevel.HEADING_2));
    for (const comp of comps) {
      blocks.push(
        ...compCard(
          payload,
          comp,
          urls,
          flags.includePhotos,
          markerById.get(comp.comparablePropertyId),
        ),
      );
    }
  }

  blocks.push(heading("Comparable map"));
  if (flags.includeMap) {
    const raster = resolveMapRaster(opts);
    const drawnRaster = raster ? mapRasterParagraph(raster) : null;
    if (drawnRaster) {
      blocks.push(drawnRaster);
      blocks.push(
        para("S — Subject property · Numbered markers — approved comparables (matches table)", {
          size: 18,
          color: INK,
          after: 40,
        }),
      );
      blocks.push(
        para(opts.payload.comparableMap?.attribution ?? "Map data © Google", {
          size: 14,
          color: MUTED,
          after: 80,
        }),
      );
    } else {
      const svg = resolveMapSvg(opts);
      const drawnMap = svg ? mapParagraph(svg) : null;
      if (drawnMap) blocks.push(drawnMap);
      else {
        blocks.push(
          para(
            opts.payload.comparableMap?.unavailableReason ??
              "Road map unavailable — map imagery could not be loaded for this report.",
            { italics: true, color: MUTED },
          ),
        );
      }
    }
  } else {
    blocks.push(para("A map is not available for this report.", { italics: true, color: MUTED }));
  }
  const unmapped = resolveUnmapped(opts);
  if (unmapped.length) {
    blocks.push(para("Not placed on the map", { bold: true, color: NAVY, after: 40 }));
    for (const item of unmapped) {
      const label = item.label?.trim() || "Location";
      const reason = item.reason?.trim() || "Could not be placed";
      blocks.push(bullet(`${label} — ${reason}`));
    }
  }

  blocks.push(heading("Reviewed and excluded"));
  const excluded = payload.comparables.approvedExcludedFromStats.map(
    (comp) => `${comp.name} — ${comp.exclusionReason?.trim() || "Excluded from pricing stats"}`,
  );
  if (payload.comparables.rejectedOrUnreviewedOmittedCount > 0) {
    excluded.push(
      `${payload.comparables.rejectedOrUnreviewedOmittedCount} listing(s) still awaiting review or excluded earlier were omitted from pricing`,
    );
  }
  if (!excluded.length) blocks.push(para("None listed.", { italics: true, color: MUTED }));
  else blocks.push(...excluded.map((line) => bullet(line)));

  const latest = payload.weekly.latestWeek;
  blocks.push(
    heading(
      latest
        ? `Weekly performance — ${latest.weekStart} – ${latest.weekEnd}`
        : "Weekly performance",
    ),
  );
  blocks.push(para(payload.weekly.scopeNote, { italics: true, color: MUTED }));
  if (latest) {
    if (latest.agent.weeklyComments?.trim()) {
      blocks.push(para(latest.agent.weeklyComments.trim()));
    }
    blocks.push(...weeklyTables(latest));
  } else {
    blocks.push(
      para(
        `No weekly marketing data for this reporting period (${payload.report.periodStart} – ${payload.report.periodEnd}). Figures from other weeks are not shown as current-week performance.`,
      ),
    );
  }

  const tours = toursPresentation(latest?.agent ?? null);
  blocks.push(heading("Tours and prospect feedback"));
  blocks.push(
    kvTable([
      ["Tours requested", tours.toursRequested],
      ["Tours completed", tours.toursCompleted],
      ["Applications received", tours.applicationsReceived],
    ]),
    blank(80),
  );
  blocks.push(para("What prospects told us", { bold: true, color: NAVY, after: 40 }));
  blocks.push(para(tours.prospectFeedback));
  blocks.push(heading("Actions and sources"));
  blocks.push(para("What we are doing this week", { bold: true, color: NAVY, after: 40 }));
  blocks.push(para(tours.actionsThisWeek));
  if (narrative?.status === "approved" && narrative.sections.suggestedActions?.trim()) {
    blocks.push(para("Recommended actions", { bold: true, color: NAVY, after: 40 }));
    blocks.push(para(narrative.sections.suggestedActions.trim()));
  }
  blocks.push(
    para(
      "Sources: reviewed Rentometer, HelloData, MLS, Zillow, and Apartments.com inputs for this reporting period. Prospect contact details are not included.",
      { size: 18, color: MUTED },
    ),
  );
  if (payload.privacyNote?.trim() && !/schema|postgres|supabase|uuid/i.test(payload.privacyNote)) {
    blocks.push(para(payload.privacyNote.trim(), { size: 18, color: MUTED }));
  }

  blocks.push(
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { before: 200 },
      children: [
        run("PKL Management LLC  ·  PKL Rent Intelligence", {
          size: 16,
          color: MUTED,
          italics: true,
        }),
      ],
    }),
  );

  return blocks;
}

async function packDocument(payload: CanonicalReportPayload, children: Block[]): Promise<Uint8Array> {
  const doc = new Document({
    creator: "PKL Rent Intelligence",
    title: payload.report.title || payload.property.name,
    description: "Rental pricing report",
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 21, color: INK },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                border: {
                  bottom: { style: BorderStyle.SINGLE, size: 12, color: GOLD, space: 6 },
                },
                spacing: { after: 120 },
                children: [
                  run("PKL Rent Intelligence", { bold: true, size: 20, color: NAVY }),
                  run("   ·   PKL Management LLC", { size: 18, color: MUTED }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                border: {
                  top: { style: BorderStyle.SINGLE, size: 8, color: GOLD, space: 6 },
                },
                children: [
                  run("Prepared for property staff. Prospect contact details are not included.", {
                    italics: true,
                    size: 16,
                    color: MUTED,
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  const buffer = await Packer.toBuffer(doc);
  return new Uint8Array(buffer);
}

export async function renderCanonicalReportDocx(
  opts: RenderCanonicalReportDocxOptions,
): Promise<{ bytes: Uint8Array; filenameHint: string }> {
  const filenameHint = docxFilename(opts.payload);
  const attempts: Array<{ includeMap: boolean; includePhotos: boolean }> = [
    { includeMap: true, includePhotos: true },
    { includeMap: false, includePhotos: true },
    { includeMap: false, includePhotos: false },
  ];
  let lastError: unknown;
  for (const flags of attempts) {
    try {
      const bytes = await packDocument(opts.payload, buildChildren(opts, flags));
      if (bytes.byteLength > 0) return { bytes, filenameHint };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not build the Word report");
}
