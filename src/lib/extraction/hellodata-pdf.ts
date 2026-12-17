import { extractText, getDocumentProxy } from "unpdf";
import { normalizeAddress, parseCurrency, parseNumber } from "./normalize";
import {
  extractListingUrlsFromText,
  extractPdfAnnotationUrls,
  extractWebsiteFromBlock,
} from "./listing-links";
import type {
  HelloDataCompBuilding,
  HelloDataMarketUnitTypeMetric,
  HelloDataParseResult,
  HelloDataUnitTypeObservation,
} from "./hellodata-types";
import { recoverPdfTextWithClaude } from "./pdf-claude-ocr";
import { assessExtractedPdfText } from "./pdf-text-quality";
import type { ExtractionWarning } from "./types";
import { parseHelloDataAmenitiesFromBlock } from "./hellodata-amenities";
import {
  extractHelloDataAmenityMatricesFromPdf,
  mergeAmenityMatrixIntoBuildings,
} from "./hellodata-amenity-matrix";
import { recoverBuildingFactsFromBlock } from "./building-facts";

function bedsFromLabel(label: string): number | null {
  if (/studio/i.test(label)) return 0;
  const m = label.match(/(\d+)\s*BR/i);
  return m ? Number(m[1]) : null;
}

/**
 * Normalize Claude OCR / markdown-ish HelloData text into the layout
 * expected by the existing Rent Comps parsers.
 */
export function normalizeHelloDataOcrText(text: string): string {
  let t = text
    .replace(/\r\n/g, "\n")
    .replace(/\*\*/g, "")
    // Strip markdown headings, but keep HelloData labels like "# Units" / "# Listings".
    .replace(/^#{1,6}\s+(?!Units\b|Listings\b)/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "");

  // "1. Kettle Point (1.49 mi), 12 Captain ..., City, ST ZIP; Mgmt"
  t = t.replace(
    /^\d+\.\s+([^\n(]+\(\d+(?:\.\d+)?\s*mi\))\s*,\s*([^;\n]+?)(?:;\s*([^\n]+))?$/gim,
    (_full, name: string, address: string, rest?: string) => {
      const lines = [String(name).trim(), String(address).trim()];
      if (rest) {
        const bits = String(rest)
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        lines.push(...bits);
      }
      return lines.join("\n");
    },
  );

  // Inline stats: "Similarity 40%; Leased 95.6% (-2.2%); Exposure 6.6% (+0.9%); Year Built 2018; Units 228; Stories 4"
  t = t.replace(
    /Similarity\s+(\d+(?:\.\d+)?)%\s*;\s*Leased\s+(\d+(?:\.\d+)?)%[^*;\n]*;\s*Exposure\s+(\d+(?:\.\d+)?)%[^*;\n]*;\s*Year Built\s+(\d{4})\s*;\s*(?:#\s*)?Units\s+(\d+)\s*;\s*Stories\s+(\d+)/gi,
    (
      _full,
      sim: string,
      leased: string,
      exposure: string,
      year: string,
      units: string,
      stories: string,
    ) =>
      [
        `Similarity ${sim}%`,
        `Leased ${leased}%`,
        `Exposure ${exposure}%`,
        `Year Built ${year}`,
        `# Units ${units}`,
        `Stories ${stories}`,
      ].join("\n"),
  );

  // Unit lines: "1 BR: $2,334 / 699 / $3.34" or "1 BR: (blank)"
  t = t.replace(
    /^(Studio|\d+\s*BR)\s*:\s*\(blank\)\s*$/gim,
    "$1",
  );
  t = t.replace(
    /^(Studio|\d+\s*BR)\s*:\s*\$([0-9,]+)\s*\/\s*([0-9,]+)\s*\/\s*\$([0-9.]+)\s*$/gim,
    "$1 $$$2 $3 $$$4",
  );
  t = t.replace(
    /^(Studio|\d+\s*BR)\s*:\s*\$([0-9,]+)\s*$/gim,
    "$1 $$$2",
  );

  if (!/\nRent Comps\n/i.test(`\n${t}`) && /(Comp Avg|Benchmark|Similarity\s+\d)/i.test(t)) {
    t = `Rent Comps\nBenchmark your property against nearby comps.\n${t}`;
  }

  return t;
}

/**
 * Parse unit-type lines from HelloData Rent Comps cards.
 * Examples:
 *   1 BR $2,146 819 $2.62
 *   2 BR $1,950 900 $2.17
 *   2 BR $2,000
 *   1 BR
 *   1 BR: $2,334 / 699 / $3.34  (OCR)
 */
export function parseUnitLines(block: string): HelloDataUnitTypeObservation[] {
  const observations: HelloDataUnitTypeObservation[] = [];
  const lineRe =
    /^(Studio|\d+\s*BR)(?:\s*:)?(?:\s+\$([0-9,]+)(?:\s*(?:\/\s*)?([0-9,]+)\s*(?:\/\s*)?\$([0-9.]+))?)?\s*$/gim;
  let match: RegExpExecArray | null;
  while ((match = lineRe.exec(block)) !== null) {
    const label = match[1]!.replace(/\s+/g, " ").trim();
    const rent = match[2] ? parseCurrency(match[2]) : null;
    const sqft = match[3] ? parseNumber(match[3]) : null;
    const psf = match[4] ? parseNumber(match[4]) : null;
    const flags: ExtractionWarning[] = [];
    const available = rent != null;
    if (!available) {
      flags.push({
        code: "blank_row",
        message: `No ${label} available`,
        field: "rent",
      });
    }
    if (available && sqft == null) {
      flags.push({
        code: "missing_sqft",
        message: `Missing square footage for ${label}`,
        field: "sqft",
      });
    }
    observations.push({
      unitTypeLabel: label,
      beds: bedsFromLabel(label),
      rent,
      sqft,
      psf,
      available,
      rawLine: match[0],
      flags,
    });
  }
  return observations;
}

function extractRentCompsSection(text: string): string {
  const padded = text.startsWith("\n") ? text : `\n${text}`;
  // Prefer the detailed card section ("Benchmark your property...").
  const benchmark = padded.search(/\nRent Comps\nBenchmark your property/i);
  if (benchmark >= 0) {
    const from = padded.slice(benchmark);
    const end = from.search(
      /\nUnit Type Metrics\n|\nProperty Rankings\n|\nWeekly Market Activity\n|\nRents by Unit Type\n/,
    );
    return end > 0 ? from.slice(0, end) : from.slice(0, 12000);
  }

  const start = padded.search(/\nRent Comps\n/);
  if (start < 0) return "";
  const from = padded.slice(start);
  const end = from.search(
    /\nUnit Type Metrics\n|\nProperty Rankings\n|\nWeekly Market Activity\n/,
  );
  return end > 0 ? from.slice(0, end) : from.slice(0, 8000);
}

function extractSubjectMeta(text: string): {
  reportDate: string | null;
  dateRange: string | null;
  subjectName: string | null;
  subjectAddressLine: string | null;
} {
  const reportDate = text.match(/Report Date:\s*([0-9/]+)/i)?.[1] ?? null;
  const dateRange =
    text.match(/(\d{1,2}\/\d{1,2}\/\d{4}\s*-\s*\d{1,2}\/\d{1,2}\/\d{4})/)?.[1] ??
    null;
  const exec = text.match(
    /Executive Summary\n([^\n]+)\n([^\n]+)\nReport Date:/i,
  );
  return {
    reportDate,
    dateRange,
    subjectName: exec?.[1]?.trim() ?? null,
    subjectAddressLine: exec?.[2]?.trim() ?? null,
  };
}

function extractMarketMetrics(text: string): HelloDataMarketUnitTypeMetric[] {
  const sectionStart = text.indexOf("Unit Type Metrics");
  if (sectionStart < 0) return [];
  const section = text.slice(sectionStart, sectionStart + 3500);
  const metrics: HelloDataMarketUnitTypeMetric[] = [];
  const blockRe =
    /(Studio|\d+\s*BRs?)\s+Trailing 1 Month\n#?\s*Listings\s+(\d+)\nDays on Market\s+(\d+)\nAvg Sqft\s+([0-9,]+)\s*ft²?\nAsking Rent \/ PSF\s+\$([0-9,]+)\s*\/\s*\$([0-9.]+)\nEffective Rent \/ PSF\s+\$([0-9,]+)\s*\/\s*\$([0-9.]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(section)) !== null) {
    const label = match[1]!.replace(/\s+/g, " ").trim();
    metrics.push({
      unitTypeLabel: label,
      beds: bedsFromLabel(label.replace(/s$/i, "")),
      listings: parseNumber(match[2]),
      daysOnMarket: parseNumber(match[3]),
      avgSqft: parseNumber(match[4]),
      askingRent: parseCurrency(match[5]),
      askingPsf: parseNumber(match[6]),
      effectiveRent: parseCurrency(match[7]),
      effectivePsf: parseNumber(match[8]),
      scope: "market_trailing_1_month",
      rawBlock: match[0],
    });
  }
  return metrics;
}

interface MapBuildingMeta {
  name: string;
  addressRaw: string | null;
  yearBuilt: number | null;
  totalUnits: number | null;
  distanceMiles: number | null;
  similarityPercent: number | null;
}

/**
 * Report Map cards are more reliable for full address + similarity %.
 */
function extractMapBuildings(text: string): MapBuildingMeta[] {
  const sectionStart = text.indexOf("Report Map");
  if (sectionStart < 0) return [];
  const section = text.slice(sectionStart, sectionStart + 8000);
  const buildings: MapBuildingMeta[] = [];

  const re =
    /(?:^|\n)([^\n]{3,80})\n([^\n]+?(?:RI|CT|MA)[^\n]*)\nYear Built\n([^\n]+)\nNumber of Units\n([^\n]+)(?:\nDistance\n([0-9.]+)\s*mi)?(?:\nSimilarity\n(\d+)%)?/gi;

  let match: RegExpExecArray | null;
  while ((match = re.exec(section)) !== null) {
    const name = match[1]!.trim();
    if (/^(Report Map|View your|Map data|HelloData)/i.test(name)) continue;
    buildings.push({
      name,
      addressRaw: match[2]!.trim(),
      yearBuilt: parseNumber(match[3]),
      totalUnits: parseNumber(match[4]),
      distanceMiles: match[5] ? Number(match[5]) : null,
      similarityPercent: match[6] ? Number(match[6]) : null,
    });
  }
  return buildings;
}

function isCompDistanceHeader(line: string): boolean {
  return /^[A-Za-z0-9].{1,80}\(\d+(?:\.\d+)?\s*mi\)$/i.test(line.trim());
}

function isLikelyManagementLine(line: string): boolean {
  return (
    /[\uE000-\uF8FF]/.test(line) ||
    /\b(LLC|Realty|Associates|Company|Companies|Group|Management|Properties|Medeiros|Picerne|Winn|Carpionato|Micozzi)\b/i.test(
      line,
    )
  );
}

function isBuildingHeader(line: string, subjectName: string | null): boolean {
  if (!line || line.length < 3 || line.length > 90) return false;
  if (
    /^(Studio|\d+\s*BR|Similarity|Leased|Exposure|Year Built|# Units|Stories|Rent|SF|PSF|Rev Mgmt|Ask to Close|Updates|HelloData|PKL Management|Benchmark|Comp Average|Map data|Created by)/i.test(
      line,
    )
  ) {
    return false;
  }
  if (/^\d+(\.\d+)?%$/.test(line)) return false;
  if (isCompDistanceHeader(line)) return true;

  // Subject card only: exact/near match to executive-summary subject name, no distance.
  if (!subjectName) return false;
  if (isLikelyManagementLine(line)) return false;
  if (/,\s*[A-Z]{2}\s+\d{5}/.test(line)) return false;
  const a = line.toLowerCase().replace(/\./g, "");
  const b = subjectName.toLowerCase().replace(/\./g, "");
  const subjectHit =
    a === b || a.includes(b.slice(0, 12)) || b.includes(a.slice(0, 12));
  if (subjectHit) return true;

  // Non-subject numeric street lines are never titles.
  if (
    /^\d/.test(line) &&
    /(Drive|Dr|Street|St|Avenue|Ave|Road|Rd|Parkway|Pkwy|Lane|Ln|Court|Ct|Turnpike|Way|Blvd|Boulevard)/i.test(
      line,
    )
  ) {
    return false;
  }
  return false;
}

/**
 * Parse HelloData "Rent Comps" building cards from the Benchmark section.
 */
function parseRentCompBuildings(
  section: string,
  subjectName: string | null,
  mapByName: Map<string, MapBuildingMeta>,
): HelloDataCompBuilding[] {
  const cleaned = section
    .replace(/\nHelloData\.ai Page \|[^\n]+/g, "\n")
    .replace(/\n\d+\n(?=\n|[A-Z])/g, "\n")
    .replace(/\nSimilarity Leased % \(Adv\)[^\n]*/g, "\n");

  const lines = cleaned
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // Locate card starts: subject name match and/or "Name (x.xx mi)" headers only.
  const starts: number[] = [];
  let subjectHeaderSeen = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!isBuildingHeader(line, subjectName)) continue;
    // OCR recovery inserts more metadata lines (city/mgmt/similarity/etc.) before unit rows.
    const window = lines.slice(i, i + 18).join("\n");
    if (!/(Studio|\d+\s*BR)/i.test(window)) continue;
    if (!isCompDistanceHeader(line)) {
      if (subjectHeaderSeen) continue;
      subjectHeaderSeen = true;
    }
    starts.push(i);
  }

  const buildings: HelloDataCompBuilding[] = [];

  for (let s = 0; s < starts.length; s++) {
    const start = starts[s]!;
    const end = s + 1 < starts.length ? starts[s + 1]! : lines.length;
    const partLines = lines.slice(start, end);
    const part = partLines.join("\n");
    const titleLine = partLines[0]!;
    const distanceMatch = titleLine.match(/\((\d+(?:\.\d+)?)\s*mi\)$/i);
    const name = titleLine.replace(/\s*\(\d+(?:\.\d+)?\s*mi\)$/i, "").trim();
    if (/^(Rent Comps|Benchmark)/i.test(name)) continue;

    const addressLine =
      partLines.find(
        (l, idx) =>
          idx > 0 &&
          !isLikelyManagementLine(l) &&
          (/^\d/.test(l) ||
            /Street|St|Avenue|Ave|Drive|Dr|Road|Rd|Parkway|Pkwy|Lane|Court|Turnpike/i.test(
              l,
            )),
      ) ?? null;
    const cityLine =
      partLines.find(
        (l) => /,\s*[A-Z]{2}\s+\d{5}/.test(l) && !isLikelyManagementLine(l),
      ) ?? null;

    // Labeled + jammed recovery (shared helper — also used for older stored raw blocks).
    const recovered = recoverBuildingFactsFromBlock(part);
    const yearBuilt = recovered.yearBuilt;
    const totalUnits = recovered.totalUnits;
    const stories = recovered.stories;
    const similarityLabeled = part.match(/Similarity\s*[:=]?\s*(\d+(?:\.\d+)?)\s*%/i);
    const managementLabeled =
      partLines.find((l) =>
        /^(?:Management(?:\s+Company)?|Managed by)\s*[:=]/i.test(l),
      ) ??
      partLines.find(
        (l, idx) =>
          idx > 1 &&
          isLikelyManagementLine(l) &&
          !/Year Built|#\s*Units|Stories|Similarity|Leased|Exposure|Website|http/i.test(
            l,
          ),
      ) ??
      null;

    const mapMeta =
      mapByName.get(name.toLowerCase()) ??
      [...mapByName.values()].find((m) =>
        m.name.toLowerCase().includes(name.toLowerCase().slice(0, 12)),
      );

    const isSubject =
      !distanceMatch &&
      (subjectName
        ? name.toLowerCase().includes(subjectName.toLowerCase().slice(0, 10)) ||
          subjectName.toLowerCase().includes(name.toLowerCase().slice(0, 10))
        : buildings.length === 0);

    const scrub = (s: string | null | undefined) =>
      s
        ? s.replace(/[\uE000-\uF8FF]/g, " ").replace(/\s+/g, " ").trim()
        : null;

    const cardAddress = [scrub(addressLine), scrub(cityLine)]
      .filter(Boolean)
      .join(", ");
    const addressRaw = cardAddress || scrub(mapMeta?.addressRaw) || null;

    const unitTypes = parseUnitLines(part);
    if (!unitTypes.length) continue;

    const amenityScan = parseHelloDataAmenitiesFromBlock(part);

    buildings.push({
      name: scrub(name) ?? name,
      address: normalizeAddress(addressRaw),
      cityStateZipRaw: scrub(cityLine),
      distanceMiles:
        distanceMatch != null
          ? Number(distanceMatch[1])
          : isSubject
            ? 0
            : (mapMeta?.distanceMiles ?? null),
      similarityPercent:
        similarityLabeled != null
          ? Number(similarityLabeled[1])
          : (mapMeta?.similarityPercent ?? null),
      yearBuilt: yearBuilt ?? mapMeta?.yearBuilt ?? null,
      totalUnits: totalUnits ?? mapMeta?.totalUnits ?? null,
      stories,
      managementCompany: managementLabeled
        ? scrub(
            managementLabeled.replace(
              /^(?:Management(?:\s+Company)?|Managed by)\s*[:=]?\s*/i,
              "",
            ),
          )
        : null,
      communityAmenities: amenityScan.communityAmenities,
      unitAmenities: amenityScan.unitAmenities,
      websiteUrl: extractWebsiteFromBlock(part),
      // Filled later from "Rents by Unit Type" — never from market Unit Type Metrics.
      daysOnMarket: null,
      isSubject,
      unitTypes,
      pageRef: "Rent Comps",
      rawBlock: part.slice(0, 1200),
    });
  }

  // Ensure only one subject; if multiple flagged, keep first.
  let subjectSeen = false;
  for (const b of buildings) {
    if (b.isSubject) {
      if (subjectSeen) b.isSubject = false;
      subjectSeen = true;
    }
  }

  return buildings;
}

export type HelloDataRentsByUnitTypeRow = {
  name: string;
  leasedCount: number | null;
  activeCount: number | null;
  daysOnMarket: number | null;
  avgSqft: number | null;
  avgRent: number | null;
  avgPsf: number | null;
  available: boolean;
  rawLine: string;
};

/** Normalize building titles for matching Rent Comps cards ↔ Rents by Unit Type rows. */
export function normalizeHelloDataBuildingNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s*\(\d+(?:\.\d+)?\s*mi\)\s*$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Building rows from HelloData "Rents by Unit Type".
 * Column order: # Leased, # Active, Days on Mkt, Min SF, Avg SF, Max SF,
 * Min Rent, Avg Rent, Max Rent, Avg PSF, …
 * Days on Mkt here is building-level (report-scoped), not market-wide Unit Type Metrics DOM.
 */
export function extractRentsByUnitTypeRows(text: string): HelloDataRentsByUnitTypeRow[] {
  const start = text.search(/\nRents by Unit Type\n|^Rents by Unit Type\n/i);
  if (start < 0) {
    const fallback = text.indexOf("Rents by Unit Type");
    if (fallback < 0) return [];
    return extractRentsByUnitTypeRowsFromSection(text.slice(fallback, fallback + 5000));
  }
  return extractRentsByUnitTypeRowsFromSection(text.slice(start, start + 5000));
}

function extractRentsByUnitTypeRowsFromSection(section: string): HelloDataRentsByUnitTypeRow[] {
  const rows: HelloDataRentsByUnitTypeRow[] = [];

  // Name + Leased + Active + Days on Mkt + Min/Avg/Max SF + Min/Avg/Max Rent + Avg PSF
  const lineRe =
    /^([A-Za-z0-9][^\n]{1,80}?)\s+(\d+)\s+(\d+)\s+(\d+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)\s+\$([0-9,]+)\s+\$([0-9,]+)\s+\$([0-9,]+)\s+\$([0-9.]+)/gm;
  let match: RegExpExecArray | null;
  while ((match = lineRe.exec(section)) !== null) {
    const name = match[1]!.trim();
    if (/Comp Average|Track rent|# Leased|Days on Mkt/i.test(name)) continue;
    rows.push({
      name,
      leasedCount: parseNumber(match[2]),
      activeCount: parseNumber(match[3]),
      daysOnMarket: parseNumber(match[4]),
      avgSqft: parseNumber(match[6]),
      avgRent: parseCurrency(match[9]),
      avgPsf: parseNumber(match[11]),
      available: true,
      rawLine: match[0],
    });
  }

  // Unavailable rows: "Name 0 0 --"
  const blankRe = /^([A-Za-z0-9][^\n]{1,80}?)\s+0\s+0\s+--\s*$/gm;
  while ((match = blankRe.exec(section)) !== null) {
    const name = match[1]!.trim();
    if (/Comp Average/i.test(name)) continue;
    rows.push({
      name,
      leasedCount: 0,
      activeCount: 0,
      daysOnMarket: null,
      avgSqft: null,
      avgRent: null,
      avgPsf: null,
      available: false,
      rawLine: match[0],
    });
  }

  return rows;
}

/**
 * Attach building-level Days on Market from "Rents by Unit Type" onto Rent Comps cards.
 * Does not invent values and never uses market-wide Unit Type Metrics DOM.
 */
export function applyHelloDataBuildingDaysOnMarket(
  buildings: HelloDataCompBuilding[],
  rentsRows: HelloDataRentsByUnitTypeRow[],
): { matched: number; unmatchedRowNames: string[] } {
  if (!buildings.length || !rentsRows.length) {
    return { matched: 0, unmatchedRowNames: rentsRows.map((r) => r.name) };
  }

  const byKey = new Map<string, HelloDataRentsByUnitTypeRow>();
  for (const row of rentsRows) {
    byKey.set(normalizeHelloDataBuildingNameKey(row.name), row);
  }

  let matched = 0;
  const used = new Set<string>();
  for (const building of buildings) {
    const key = normalizeHelloDataBuildingNameKey(building.name);
    let row = byKey.get(key) ?? null;
    if (!row) {
      row =
        [...byKey.entries()].find(([rowKey]) => {
          if (rowKey.length < 6 || key.length < 6) return false;
          return rowKey.includes(key) || key.includes(rowKey);
        })?.[1] ?? null;
    }
    if (!row || row.daysOnMarket == null) continue;
    building.daysOnMarket = row.daysOnMarket;
    used.add(normalizeHelloDataBuildingNameKey(row.name));
    matched += 1;
  }

  const unmatchedRowNames = rentsRows
    .filter((r) => !used.has(normalizeHelloDataBuildingNameKey(r.name)))
    .map((r) => r.name);

  return { matched, unmatchedRowNames };
}

export function parseHelloDataPdfText(text: string): HelloDataParseResult {
  const warnings: ExtractionWarning[] = [];
  const meta = extractSubjectMeta(text);
  const mapBuildings = extractMapBuildings(text);
  const mapByName = new Map(
    mapBuildings.map((b) => [b.name.toLowerCase(), b]),
  );
  const rentCompsSection = extractRentCompsSection(text);

  if (!rentCompsSection) {
    warnings.push({
      code: "parse_partial",
      message: "Could not locate HelloData Rent Comps Benchmark section",
    });
  }

  const buildings = parseRentCompBuildings(
    rentCompsSection,
    meta.subjectName,
    mapByName,
  );
  const comparableBuildings = buildings.filter((b) => !b.isSubject);
  const marketMetrics = extractMarketMetrics(text);
  const rentsByUnitType = extractRentsByUnitTypeRows(text);

  if (rentsByUnitType.length) {
    const domMerge = applyHelloDataBuildingDaysOnMarket(buildings, rentsByUnitType);
    warnings.push({
      code: "parse_partial",
      message:
        "Rents by Unit Type rows used for building-level Days on Market only; bedroom rents still come from Rent Comps cards",
    });
    if (domMerge.matched === 0) {
      warnings.push({
        code: "parse_partial",
        message:
          "HelloData Rents by Unit Type Days on Market rows were found but could not be matched to Rent Comps buildings",
      });
    }
  }

  if (!buildings.length) {
    warnings.push({
      code: "unsupported_layout",
      message: "No HelloData comparable buildings could be parsed from PDF text",
    });
  }

  const missingUnitCount = comparableBuildings.filter((b) =>
    b.unitTypes.some((u) => !u.available),
  ).length;
  if (missingUnitCount > 0) {
    warnings.push({
      code: "blank_row",
      message: `${missingUnitCount} comparable building(s) missing one or more unit-type rents`,
    });
  }

  const subjectBuilding = buildings.find((b) => b.isSubject);
  const subjectAddress =
    subjectBuilding?.address ??
    normalizeAddress(
      [
        mapBuildings.find((b) =>
          meta.subjectName
            ? b.name.toLowerCase().includes(meta.subjectName.toLowerCase().slice(0, 10))
            : false,
        )?.addressRaw,
        meta.subjectAddressLine,
      ]
        .filter(Boolean)
        .join(", "),
    );

  const documentListingLinks = extractListingUrlsFromText(text);

  return {
    kind: "hellodata_pdf",
    sourceType: "hellodata_pdf",
    reportDate: meta.reportDate,
    dateRange: meta.dateRange,
    subjectName: meta.subjectName,
    subjectAddress,
    documentListingLinks,
    buildings,
    comparableBuildings,
    marketMetrics,
    warnings,
    textExcerpt: text.slice(0, 2000),
  };
}

export async function parseHelloDataPdfBuffer(opts: {
  filename: string;
  bytes: Uint8Array;
}): Promise<HelloDataParseResult> {
  // unpdf may detach the underlying ArrayBuffer — keep a copy for OCR fallback.
  const pdf = await getDocumentProxy(opts.bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  let joined = Array.isArray(text) ? text.join("\n") : String(text ?? "");
  const quality = assessExtractedPdfText(joined);
  const recoveryWarnings: ExtractionWarning[] = [];

  if (!quality.usable) {
    const recovered = await recoverPdfTextWithClaude({
      bytes: opts.bytes,
      filename: opts.filename,
      kind: "hellodata",
    });
    if (recovered.ok) {
      joined = normalizeHelloDataOcrText(recovered.text);
      recoveryWarnings.push({
        code: "ai_text_recovery",
        message: "Recovered readable text from an image-based HelloData PDF automatically.",
      });
    } else {
      return {
        kind: "hellodata_pdf",
        sourceType: "hellodata_pdf",
        reportDate: null,
        dateRange: null,
        subjectName: null,
        subjectAddress: null,
        documentListingLinks: {
          all: [],
          zillow: null,
          apartments: null,
          websites: [],
        },
        buildings: [],
        comparableBuildings: [],
        marketMetrics: [],
        warnings: [
          {
            code: "ai_text_recovery_failed",
            message:
              recovered.code === "missing_api_key"
                ? "Could not read this HelloData PDF automatically right now. Please try again shortly."
                : "Could not read this HelloData PDF automatically. Please try uploading again.",
          },
        ],
        textExcerpt: joined.slice(0, 2000),
      };
    }
  }

  const parsed = parseHelloDataPdfText(joined);
  let buildings = parsed.buildings;
  try {
    const amenityMatrix = await extractHelloDataAmenityMatricesFromPdf(opts.bytes);
    buildings = mergeAmenityMatrixIntoBuildings(buildings, amenityMatrix);
  } catch {
    recoveryWarnings.push({
      code: "parse_partial",
      message: "Amenity comparison matrix could not be read from this HelloData PDF",
    });
  }
  const comparableBuildings = buildings.filter((b) => !b.isSubject);
  const annotLinks = await extractPdfAnnotationUrls(pdf);
  const merged = extractListingUrlsFromText(
    [...parsed.documentListingLinks.all, ...annotLinks.all].join("\n"),
  );
  return {
    ...parsed,
    buildings,
    comparableBuildings,
    documentListingLinks: merged,
    warnings: [...recoveryWarnings, ...parsed.warnings],
  };
}
