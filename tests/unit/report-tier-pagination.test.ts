import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { renderCanonicalReportDocx } from "@/lib/docx/render-report-docx";
import { buildReportHtml } from "@/lib/pdf/html-template";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import type { CanonicalReportPayload } from "@/lib/reports/types";

const HEADINGS = [
  "Strongest Comparable Properties",
  "Moderate Comparable Properties",
  "Context Comparable Properties",
  "Comparable property map",
  "Comparable map",
  "Weekly listing update",
  "Tours and prospect feedback",
  "How we chose comparables",
  "The comparables side by side",
];

function comp(
  id: string,
  name: string,
  tier: "strongest" | "moderate" | "context",
) {
  return {
    comparablePropertyId: id,
    name,
    addressLine1: `${id} Main St`,
    city: "East Providence",
    state: "RI",
    postalCode: "02914",
    distanceMiles: 1.1,
    latitude: 41.82,
    longitude: -71.37,
    matchTier: tier,
    sourceType: "rentometer",
    rentMin: 1800,
    rentMax: 1800,
    monthlyRent: 1800,
    sqftMin: 800,
    sqftMax: 800,
    psf: 2.25,
    daysOnMarket: 12,
    yearBuilt: 2010,
    stories: 3,
    totalUnits: 40,
    mlsNumber: null,
    isActive: true,
    communityAmenities: ["Pool"],
    unitAmenities: ["Dishwasher"],
    listingUrl: null,
    notes: "Quiet courtyard.",
    photoPaths: [] as string[],
    includedInStats: true,
    exclusionReason: null,
  };
}

function payload(
  approvedIncluded = [
    comp("ctx", "Context Court", "context"),
    comp("mod", "Moderate Court", "moderate"),
    comp("str", "Strongest Court", "strongest"),
  ],
): CanonicalReportPayload {
  return {
    schemaVersion: 1,
    status: "ready",
    assembledAt: "2026-12-15T00:00:00.000Z",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "r-tier",
      title: "Tier Test",
      status: "in_progress",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-07",
      preparedBy: "PKL Management LLC",
      recommendedRentLow: 1850,
      recommendedRentHigh: 1950,
    },
    property: {
      id: "p1",
      name: "Layout Subject",
      marketingName: null,
      addressLine1: "1 Test St",
      addressLine2: null,
      city: "East Providence",
      state: "RI",
      postalCode: "02914",
      yearBuilt: 2015,
      stories: 4,
      unitCount: 20,
      amenities: ["Gym"],
      listingLinks: {},
      photoPaths: [],
    },
    unitType: { id: "u1", label: "1BR", beds: 1, baths: 1, description: null },
    availableUnits: [
      {
        id: "au1",
        unitNumber: "101",
        sqft: 750,
        askingRent: 1900,
        status: "available",
      },
    ],
    pricing: {
      recommendedRentLow: 1850,
      recommendedRentHigh: 1950,
      recommendationSource: "manual_pkl",
      stats: {
        approvedCount: approvedIncluded.length,
        eligibleGroupedCount: approvedIncluded.length,
        blendedAverageRent: 1800,
        averagePsf: 2.25,
        rangeLow: 1800,
        rangeHigh: 1800,
        averageDaysOnMarket: 12,
        averageDistanceMiles: 1.1,
        rentometerSetAverage: 1800,
        mlsSetAverage: null,
        hellodataSetAverage: null,
        formulas: {
          monthlyRent: "midpoint",
          blendedAverage: "mean",
          sameAddress: "group",
          psf: "rent/sqft",
          rounding: "nearest",
        },
      },
      chart: {
        subjectRents: [1900],
        compMonthlyRents: [1800],
        rangeLow: 1800,
        rangeHigh: 1800,
        blendedAverage: 1800,
        recommendedLow: 1850,
        recommendedHigh: 1950,
      },
      marketStats: [],
    },
    comparables: {
      approvedIncluded,
      approvedExcludedFromStats: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: ["Same bed count and nearby radius."],
    },
    weekly: {
      scopeNote: "Weekly platform metrics are property-wide, not unit-type allocations.",
      weeks: [],
      latestWeek: null,
    },
    quality: {
      pendingConflictCount: 0,
      blockedComparableCount: 0,
      missingUnitTypeCount: 0,
      warnings: [],
      blockers: [],
      provenance: [],
    },
    narrative: {
      document: {
        schemaVersion: 1,
        status: "approved",
        sections: {
          pricingExplanation: "Hold asking.",
          compComparison: "Approved comps support the range.",
          marketContext: "East Providence context.",
          weeklyPerformance: "Weekly figures were not available.",
          suggestedActions: "Follow up with tours.",
        },
        originalSections: {
          pricingExplanation: "Hold asking.",
          compComparison: "Approved comps support the range.",
          marketContext: "East Providence context.",
          weeklyPerformance: "Weekly figures were not available.",
          suggestedActions: "Follow up with tours.",
        },
        inputFingerprint: "fp-tier",
        model: null,
        generatedAt: "2026-12-15T00:00:00.000Z",
        approvedAt: "2026-12-15T00:00:00.000Z",
        approvedBy: "tester",
        editedBy: null,
        userEdited: false,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      stale: false,
      inputFingerprint: "fp-tier",
    },
    privacyNote: "Prospect contact details are not included in owner reports.",
    comparableMap: {
      svg: "",
      width: 640,
      height: 420,
      unmapped: [
        {
          id: "missing",
          label: "Unmapped Court",
          kind: "comparable",
          reason: "Address match is ambiguous — staff review required before plotting",
        },
      ],
      rasterDataUrl: null,
      attribution: null,
      unavailableReason: "Road map unavailable — map imagery could not be loaded for this report.",
    },
  };
}

async function pagesOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: false });
  const arr = Array.isArray(text) ? text : [String(text)];
  return arr.map((t) => String(t ?? ""));
}

function lastContentLine(page: string): string {
  return (
    page
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? ""
  );
}

function docxXml(bytes: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "pkl-docx-"));
  const file = join(dir, "report.docx");
  writeFileSync(file, bytes);
  return execFileSync("unzip", ["-p", file, "word/document.xml"], { encoding: "utf8" });
}

describe("report tier order, empty tiers, headings, and map numbering", () => {
  it("renders Strongest before Moderate before Context in HTML, PDF, and DOCX", async () => {
    const data = payload();
    const html = buildReportHtml({ payload: data, mode: "final", photoDataUrls: {} });
    const strongestAt = html.indexOf("Strongest Comparable Properties");
    const moderateAt = html.indexOf("Moderate Comparable Properties");
    const contextAt = html.indexOf("Context Comparable Properties");
    expect(strongestAt).toBeGreaterThan(-1);
    expect(moderateAt).toBeGreaterThan(strongestAt);
    expect(contextAt).toBeGreaterThan(moderateAt);
    expect(html).toMatch(/1\.\s*Strongest Court/);
    expect(html).toContain("keep-with-next");
    expect(html).toContain("Properties not placed on the map");
    expect(html).toContain("Unmapped Court");

    const pdf = renderReportPdfWithJsPdf({ payload: data, mode: "final", photoDataUrls: {} });
    const pdfText = (await pagesOf(pdf.bytes)).join("\n");
    expect(pdfText.indexOf("Strongest Comparable Properties")).toBeLessThan(
      pdfText.indexOf("Moderate Comparable Properties"),
    );
    expect(pdfText.indexOf("Moderate Comparable Properties")).toBeLessThan(
      pdfText.indexOf("Context Comparable Properties"),
    );
    expect(pdfText).toMatch(/1\.\s*Strongest Court|1 Strongest Court/);

    const docx = await renderCanonicalReportDocx({ payload: data, photoDataUrls: {} });
    const xml = docxXml(docx.bytes);
    expect(xml.indexOf("Strongest Comparable Properties")).toBeLessThan(
      xml.indexOf("Moderate Comparable Properties"),
    );
    expect(xml.indexOf("Moderate Comparable Properties")).toBeLessThan(
      xml.indexOf("Context Comparable Properties"),
    );
    expect(xml).toContain("1. Strongest Court");
    expect(xml).toContain("Road map unavailable");
    expect(xml).not.toContain("Satellite map unavailable");
  });

  it("omits empty comparable tiers", () => {
    const data = payload([comp("mod", "Only Moderate", "moderate")]);
    const html = buildReportHtml({ payload: data, mode: "final", photoDataUrls: {} });
    expect(html).toContain("Moderate Comparable Properties");
    expect(html).not.toContain("Strongest Comparable Properties");
    expect(html).not.toContain("Context Comparable Properties");
  });

  it("does not leave report headings stranded at the end of a PDF page", async () => {
    const many = [
      ...Array.from({ length: 5 }, (_, i) =>
        comp(`s${i}`, `Strongest Building ${i + 1} With A Longer Display Name`, "strongest"),
      ),
      comp("m1", "Moderate Building One", "moderate"),
      comp("c1", "Context Building One", "context"),
    ];
    const pdf = renderReportPdfWithJsPdf({
      payload: payload(many),
      mode: "final",
      photoDataUrls: {},
    });
    const pages = await pagesOf(pdf.bytes);
    for (const page of pages.slice(0, -1)) {
      const last = lastContentLine(page);
      expect(HEADINGS.some((heading) => last === heading || last.startsWith(heading))).toBe(
        false,
      );
    }
    const all = pages.join("\n");
    expect(all).toContain("Moderate Comparable Properties");
    expect(all).toContain("Moderate Building One");
  });
});
