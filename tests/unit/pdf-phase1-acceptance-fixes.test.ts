import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import { normalizeNarrativeText } from "@/lib/reports/narrative-document";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function minimalPayload(overrides: Partial<CanonicalReportPayload> = {}): CanonicalReportPayload {
  const base: CanonicalReportPayload = {
    schemaVersion: 1,
    status: "ready",
    assembledAt: "2026-12-14T12:00:00.000Z",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "r1",
      title: "Test",
      status: "in_progress",
      periodStart: "2026-11-28",
      periodEnd: "2026-12-05",
      preparedBy: "PKL Management LLC",
      recommendedRentLow: 1900,
      recommendedRentHigh: 1975,
    },
    property: {
      id: "p1",
      name: "30 Veterans Memorial Parkway",
      marketingName: "The Residences at Bold Point",
      addressLine1: "30 Veterans Memorial Parkway",
      addressLine2: null,
      city: "East Providence",
      state: "RI",
      postalCode: "02914",
      yearBuilt: 2021,
      stories: 3,
      unitCount: 34,
      amenities: ["In-unit washer/dryer", "Parking", "Balcony"],
      listingLinks: {},
      photoPaths: ["subject-a.jpg"],
      photos: [
        {
          id: "ph1",
          storagePath: "subject-a.jpg",
          storageBucket: "report-photos",
          comparablePropertyId: null,
          sortOrder: 0,
          crop: null,
          source: "upload",
        },
      ],
    },
    propertyNotes: null,
    unitType: { id: "u1", label: "1BR", beds: 1, baths: 1, description: null },
    availableUnits: [
      {
        id: "au1",
        unitNumber: "A104",
        sqft: 896,
        askingRent: 1975,
        marketRent: null,
        status: "available",
        availableDate: "Now",
        notes: null,
        incomplete: false,
      },
    ],
    pricing: {
      recommendedRentLow: 1900,
      recommendedRentHigh: 1975,
      recommendationSource: "manual_pkl",
      stats: {
        approvedCount: 1,
        eligibleGroupedCount: 1,
        blendedAverageRent: 1950,
        averagePsf: 2.7,
        rangeLow: 1800,
        rangeHigh: 2100,
        averageDaysOnMarket: null,
        averageDistanceMiles: 1.2,
        rentometerSetAverage: 1950,
        hellodataSetAverage: null,
        mlsSetAverage: null,
        formulas: {
          monthlyRent: "",
          blendedAverage: "",
          sameAddress: "",
          psf: "",
          rounding: "",
        },
      },
      chart: {
        subjectRents: [1975],
        compMonthlyRents: [1950],
        rangeLow: 1800,
        rangeHigh: 2100,
        blendedAverage: 1950,
        recommendedLow: 1900,
        recommendedHigh: 1975,
      },
      marketStats: [],
    },
    comparables: {
      approvedIncluded: [
        {
          comparablePropertyId: "c1",
          name: "Kettle Point",
          addressLine1: "12 Captain John Jacobs Road",
          city: "East Providence",
          state: "RI",
          postalCode: "02914",
          distanceMiles: 1.49,
          matchTier: "strongest",
          sourceType: "hellodata",
          rentMin: 2334,
          rentMax: 2334,
          monthlyRent: 2334,
          sqftMin: 699,
          sqftMax: 699,
          psf: 3.34,
          daysOnMarket: null,
          yearBuilt: 2018,
          stories: 4,
          totalUnits: 228,
          mlsNumber: null,
          isActive: true,
          communityAmenities: ["Fitness center"],
          unitAmenities: ["In-unit washer/dryer"],
          listingUrl: null,
          notes: null,
          photoPaths: [],
          includedInStats: true,
          exclusionReason: null,
        },
      ],
      approvedExcludedFromStats: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: ["Pricing uses only staff-approved comparable listings."],
    },
    weekly: {
      scopeNote: "Weekly platform metrics are property-wide, not unit-type allocations.",
      weeks: [],
      latestWeek: {
        weekStart: "2026-11-25",
        weekEnd: "2026-12-01",
        metricScope: "property",
        zillow: {
          weekly: {
            impressions: 100,
            listingViews: 50,
            totalLeads: 5,
            phoneLeads: 0,
            emailLeads: 5,
            adImpressions: 10,
            adClicks: 2,
          },
          listingToDate: {
            impressions: null,
            listingViews: null,
            totalLeads: null,
            phoneLeads: null,
            emailLeads: null,
          },
          conversionWeek: 0.1,
          conversionToDate: null,
        },
        apartments: {
          phoneCalls: 1,
          emails: 2,
          totalLeads: 3,
          tours: null,
          applications: null,
        },
        agent: {
          toursScheduled: 1,
          toursCompleted: 0,
          applicationsReceived: 0,
          prospectFeedbackSummary: null,
          actionsPlannedNextWeek: "Follow up on weekend leads.",
          weeklyComments: null,
        },
      },
    },
    narrative: {
      document: {
        schemaVersion: 1,
        status: "approved",
        sections: {
          pricingExplanation: "Hold the current ask while leads convert.",
          compComparison: "",
          marketContext: "",
          weeklyPerformance: "",
          suggestedActions: "Follow up on weekend leads.",
        },
        originalSections: {
          pricingExplanation: "Hold the current ask while leads convert.",
          compComparison: "",
          marketContext: "",
          weeklyPerformance: "",
          suggestedActions: "Follow up on weekend leads.",
        },
        inputFingerprint: "test",
        model: null,
        generatedAt: "2026-12-14T12:00:00.000Z",
        approvedAt: "2026-12-14T12:00:00.000Z",
        approvedBy: "tester",
        editedBy: null,
        userEdited: true,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      stale: false,
      inputFingerprint: "test",
    },
    quality: {
      warnings: [],
      blockers: [],
      pendingConflictCount: 0,
      blockedComparableCount: 0,
      missingUnitTypeCount: 0,
      provenance: [],
    },
    privacyNote: "Prospect contact details are not included.",
  };
  return { ...base, ...overrides };
}

describe("Phase 1 PDF acceptance fixes", () => {
  it("normalizes arrow characters that corrupt in Helvetica", () => {
    expect(normalizeNarrativeText("Views → leads")).toContain("to");
    expect(normalizeNarrativeText("Views !’ leads")).toMatch(/Views to leads/i);
  });

  it("renders marketing name, building facts, amenities, and ASCII conversion label", async () => {
    const photoPath = resolve(
      process.cwd(),
      "references/30-veterans/photos/the-residences-at-bold-point-east-providence-ri-building-photo 1.jpg",
    );
    const photoDataUrls: Record<string, string> = {};
    if (existsSync(photoPath)) {
      photoDataUrls["subject-a.jpg"] =
        `data:image/jpeg;base64,${readFileSync(photoPath).toString("base64")}`;
    }

    const payload = minimalPayload();
    const { bytes } = await renderReportPdfWithJsPdf({
      payload,
      mode: "draft",
      photoDataUrls,
    });
    expect(bytes.byteLength).toBeGreaterThan(5_000);

    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: true });
    const joined = Array.isArray(text) ? text.join("\n") : String(text);

    expect(joined).toMatch(/The Residences at Bold Point/);
    expect(joined).toMatch(/30 Veterans Memorial Parkway/);
    expect(joined).toMatch(/East Providence/);
    expect(joined).toMatch(/02914/);
    expect(joined).toMatch(/2021/);
    expect(joined).toMatch(/34\s*\/\s*3/);
    expect(joined).toMatch(/In-unit washer\/dryer|washer\/dryer/i);
    expect(joined).toMatch(/Views to leads/);
    expect(joined).not.toMatch(/Views\s*!'/);
    expect(joined).not.toMatch(/Bulk accepted/i);
    expect(joined).toMatch(/Our recommendation/);
    expect(joined).toMatch(/Kettle Point/);
    expect(joined).toMatch(/2018/);
    expect(joined).toMatch(/228\s*\/\s*4/);

    // Subject section should precede recommendation (page break after units).
    const subjectIdx = joined.indexOf("Subject property");
    const recIdx = joined.indexOf("Our recommendation");
    expect(subjectIdx).toBeGreaterThanOrEqual(0);
    expect(recIdx).toBeGreaterThan(subjectIdx);
  });
});
