import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { PDF_LAYOUT_VERSION } from "@/lib/pdf/brand";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import { buildReportHtml } from "@/lib/pdf/html-template";
import {
  AMENITIES_UNAVAILABLE_LINE,
  comparableAmenityPresentation,
  toursPresentation,
} from "@/lib/pdf/presentation";
import type { CanonicalReportPayload } from "@/lib/reports/types";

function basePayload(
  overrides: Partial<CanonicalReportPayload> = {},
): CanonicalReportPayload {
  const comp = (
    id: string,
    name: string,
    tier: "strongest" | "moderate" | "context",
    amenities: { community: string[]; unit: string[] } = { community: [], unit: [] },
  ) => ({
    comparablePropertyId: id,
    name,
    addressLine1: `${id} Main St`,
    city: "Providence",
    state: "RI",
    postalCode: "02903",
    distanceMiles: 1.2,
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
    communityAmenities: amenities.community,
    unitAmenities: amenities.unit,
    listingUrl: null,
    notes: null,
    photoPaths: [] as string[],
    includedInStats: true,
    exclusionReason: null,
  });

  return {
    schemaVersion: 1,
    status: "ready",
    assembledAt: "2026-12-15T00:00:00.000Z",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "r-layout",
      title: "Layout Test",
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
      city: "Providence",
      state: "RI",
      postalCode: "02903",
      yearBuilt: 2015,
      stories: 4,
      unitCount: 20,
      amenities: ["Gym", "In-unit washer/dryer"],
      listingLinks: {},
      photoPaths: [],
    },
    propertyNotes: null,
    unitType: { id: "u1", label: "1BR", beds: 1, baths: 1, description: null },
    availableUnits: [
      {
        id: "au1",
        unitNumber: "101",
        sqft: 750,
        askingRent: 1900,
        marketRent: null,
        status: "available",
        availableDate: "Now",
        notes: null,
        incomplete: false,
      },
    ],
    pricing: {
      recommendedRentLow: 1850,
      recommendedRentHigh: 1950,
      recommendationSource: "manual_pkl",
      stats: {
        approvedCount: 3,
        eligibleGroupedCount: 3,
        blendedAverageRent: 1825,
        averagePsf: 2.4,
        rangeLow: 1700,
        rangeHigh: 2000,
        averageDaysOnMarket: 14,
        averageDistanceMiles: 1.5,
        rentometerSetAverage: 1800,
        mlsSetAverage: null,
        hellodataSetAverage: null,
      },
      chart: {
        subjectRents: [1900],
        compMonthlyRents: [1700, 1800, 2000],
        rangeLow: 1700,
        rangeHigh: 2000,
        blendedAverage: 1825,
        recommendedLow: 1850,
        recommendedHigh: 1950,
      },
      marketStats: [],
    },
    comparables: {
      approvedIncluded: [
        comp("c1", "Alpha Comp", "strongest", {
          community: ["Pool"],
          unit: ["Dishwasher"],
        }),
        comp("c2", "Beta Comp", "moderate"),
        comp("c3", "Gamma Comp", "context"),
      ],
      approvedExcluded: [],
      approvedExcludedFromStats: [],
      pending: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: [
        "Same bed count and nearby radius.",
        "Staff-reviewed sources only.",
      ],
    },
    weekly: {
      latestWeek: null,
      history: [],
      weeks: [],
      scopeNote: "Weekly platform metrics are property-wide, not unit-type allocations.",
    },
    narrative: {
      document: {
        schemaVersion: 1,
        status: "approved",
        sections: {
          pricingExplanation: "PKL recommends $1850–$1950 for the 1BR.",
          compComparison: "Approved comps support the range.",
          marketContext: "Market context for Layout Subject.",
          weeklyPerformance: "Weekly figures were not available for this period.",
          suggestedActions: "Hold asking while leads convert.",
        },
        originalSections: {
          pricingExplanation: "PKL recommends $1850–$1950 for the 1BR.",
          compComparison: "Approved comps support the range.",
          marketContext: "Market context for Layout Subject.",
          weeklyPerformance: "Weekly figures were not available for this period.",
          suggestedActions: "Hold asking while leads convert.",
        },
        inputFingerprint: "fp-layout",
        model: null,
        generatedAt: "2026-12-15T00:00:00.000Z",
        approvedAt: "2026-12-15T00:00:00.000Z",
        approvedBy: "tester",
        editedBy: null,
        userEdited: false,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      inputFingerprint: "fp-layout",
      stale: false,
    },
    quality: { warnings: [], incompleteFlags: [] },
    ...overrides,
  } as CanonicalReportPayload;
}

async function pagesOf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: false });
  const arr = Array.isArray(text) ? text : [String(text)];
  return arr.map((t) => String(t ?? ""));
}

describe("PDF presentation helpers", () => {
  it("collapses dual empty amenity columns", () => {
    const empty = comparableAmenityPresentation([], []);
    expect(empty.bothEmpty).toBe(true);
    expect(empty.compactLine).toBe(AMENITIES_UNAVAILABLE_LINE);

    const oneSide = comparableAmenityPresentation(["Pool"], []);
    expect(oneSide.bothEmpty).toBe(false);
    expect(oneSide.community).toEqual(["Pool"]);
    expect(oneSide.inUnit).toEqual([]);
  });

  it("always describes tours with/without weekly agent data", () => {
    const missing = toursPresentation(null);
    expect(missing.prospectFeedback).toMatch(/No tour or prospect activity/i);
    expect(missing.toursRequested).toBe("—");

    const zero = toursPresentation({
      toursScheduled: 0,
      toursCompleted: 0,
      applicationsReceived: 0,
      prospectFeedbackSummary: null,
      actionsPlannedNextWeek: null,
    });
    expect(zero.toursRequested).toBe("0");
    expect(zero.zeroActivity).toBe(true);
    expect(zero.prospectFeedback).toMatch(/No tour or prospect activity/i);

    const filled = toursPresentation({
      toursScheduled: 2,
      toursCompleted: 1,
      applicationsReceived: 0,
      prospectFeedbackSummary: "Liked the kitchen.",
      actionsPlannedNextWeek: "Follow up Friday.",
    });
    expect(filled.toursRequested).toBe("2");
    expect(filled.prospectFeedback).toBe("Liked the kitchen.");
  });
});

describe("PDF section order and tours (jsPDF)", () => {
  it("bumps layout version for presentation fixes", () => {
    expect(PDF_LAYOUT_VERSION).toBe("855-gold-v14-numbered-roadmap");
  });

  it("keeps recommendation on page 2 and comps summary on page 3+", async () => {
    const rendered = await renderReportPdfWithJsPdf({
      payload: basePayload(),
      mode: "final",
      photoDataUrls: {},
    });
    expect(rendered.pageCount).toBeGreaterThanOrEqual(3);
    const pages = await pagesOf(rendered.bytes);
    expect(pages[0]).toMatch(/Subject property|Layout Subject|Rental Pricing Analysis/i);
    expect(pages[0]).not.toMatch(/Our recommendation/i);
    expect(pages[1]).toMatch(/Our recommendation/i);
    expect(pages[1]).not.toMatch(/The comparables side by side/i);
    expect(pages.slice(2).join("\n")).toMatch(/The comparables side by side/i);
  });

  it("always includes tours section without weekly data", async () => {
    const rendered = await renderReportPdfWithJsPdf({
      payload: basePayload(),
      mode: "final",
      photoDataUrls: {},
    });
    const all = (await pagesOf(rendered.bytes)).join("\n");
    expect(all).toMatch(/Tours and prospect feedback/i);
    expect(all).toMatch(/What prospects told us/i);
    expect(all).toMatch(/No tour or prospect activity recorded for this period/i);
    expect(all).not.toMatch(/Not published on the source pull/i);
    expect(all).toMatch(/Additional amenities not available in supplied sources/i);
  });

  it("html twin mirrors page breaks and tours", () => {
    const html = buildReportHtml({
      payload: basePayload(),
      mode: "final",
      photoDataUrls: {},
    });
    expect(html).toContain("page-break-before: always");
    expect(html).toMatch(/The comparables side by side/);
    expect(html).toMatch(/Tours and prospect feedback/);
    expect(html).toMatch(/No tour or prospect activity recorded for this period/);
    expect(html).not.toMatch(/Not published on the source pull/);
    expect(html).toContain("tours-block");
    expect(html).toContain("weekly-block");
  });

  it("shows road map unavailable instead of empty map when raster missing", () => {
    const payload = basePayload();
    payload.comparableMap = {
      svg: "<svg></svg>",
      width: 640,
      height: 400,
      unmapped: [],
      rasterDataUrl: null,
      unavailableReason: "Road map unavailable — Maps Static API is not enabled on the Google Cloud project.",
    };
    const html = buildReportHtml({ payload, mode: "final", photoDataUrls: {} });
    expect(html).toContain('class="map-panel map-unavailable');
    expect(html).toMatch(/Maps Static API is not enabled/);
    expect(html).not.toContain('class="map-raster"');
  });

  it("embeds roadmap raster map with legend and attribution when present", () => {
    const payload = basePayload();
    payload.comparableMap = {
      svg: "<svg></svg>",
      width: 640,
      height: 400,
      unmapped: [],
      rasterDataUrl: "data:image/png;base64,AAA",
      attribution: "Map data © Google",
      unavailableReason: null,
    };
    const html = buildReportHtml({ payload, mode: "final", photoDataUrls: {} });
    expect(html).toContain('class="map-raster"');
    expect(html).toMatch(/Subject property/);
    expect(html).toMatch(/Approved comparables/);
    expect(html).toMatch(/Road map of subject and approved comparables/);
    expect(html).toMatch(/Map data © Google/);
    expect(html).not.toContain('class="map-panel map-unavailable');
  });

  it("collapses photo strip for comps without photos", () => {
    const html = buildReportHtml({
      payload: basePayload(),
      mode: "final",
      photoDataUrls: {},
    });
    const cards = html.match(/<article class="comp[\s\S]*?<\/article>/g) ?? [];
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card).not.toContain('class="strip');
    }
  });
});
