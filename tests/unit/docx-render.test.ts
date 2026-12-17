import { describe, expect, it } from "vitest";
import { computeApprovedCompStats } from "@/lib/calculations";
import { renderCanonicalReportDocx } from "@/lib/docx/render-report-docx";
import type { CanonicalReportPayload } from "@/lib/reports/types";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function fixture(): CanonicalReportPayload {
  const stats = computeApprovedCompStats([]);
  return {
    schemaVersion: 1,
    assembledAt: "2026-11-17T00:00:00.000Z",
    status: "ready",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "rep",
      title: "855 Providence 2BR",
      status: "waiting_on_review",
      periodStart: "2026-11-03",
      periodEnd: "2026-11-10",
      preparedBy: "PKL",
      recommendedRentLow: 1925,
      recommendedRentHigh: 2000,
    },
    property: {
      id: "prop",
      name: "855 Providence St",
      marketingName: null,
      addressLine1: "855 Providence St",
      addressLine2: null,
      city: "West Warwick",
      state: "RI",
      postalCode: "02893",
      yearBuilt: 1975,
      stories: 3,
      unitCount: 12,
      amenities: ["In-unit washer/dryer"],
      listingLinks: {},
      photoPaths: ["subject.png"],
    },
    unitType: { id: "ut", label: "2BR", beds: 2, baths: 1, description: null },
    availableUnits: [
      { id: "u7", unitNumber: "7", sqft: 900, askingRent: 2000, status: "available" },
    ],
    pricing: {
      recommendedRentLow: 1925,
      recommendedRentHigh: 2000,
      recommendationSource: "manual_pkl",
      stats,
      chart: {
        subjectRents: [2000],
        compMonthlyRents: [1950],
        rangeLow: 1900,
        rangeHigh: 2100,
        blendedAverage: 1950,
      },
    },
    comparables: {
      approvedIncluded: [
        {
          comparablePropertyId: "comp-1",
          name: "Nearby Court",
          addressLine1: "10 Main St",
          city: "West Warwick",
          state: "RI",
          postalCode: "02893",
          distanceMiles: 0.8,
          matchTier: "strongest",
          sourceType: "hellodata",
          rentMin: 1900,
          rentMax: 1950,
          monthlyRent: 1925,
          sqftMin: 880,
          sqftMax: 880,
          psf: 2.19,
          daysOnMarket: 12,
          yearBuilt: 1980,
          stories: 3,
          totalUnits: 24,
          mlsNumber: null,
          isActive: true,
          communityAmenities: ["Pool"],
          unitAmenities: ["Dishwasher"],
          listingUrl: null,
          notes: null,
          photoPaths: [],
          includedInStats: true,
          exclusionReason: null,
        },
      ],
      approvedExcludedFromStats: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: ["Approved listings only"],
    },
    weekly: {
      scopeNote: "Weekly platform metrics are property-wide, not unit-type allocations.",
      weeks: [],
      latestWeek: {
        weekStart: "2026-11-04",
        weekEnd: "2026-11-10",
        metricScope: "property",
        zillow: {
          weekly: { impressions: 100, listingViews: 20, totalLeads: 2 },
          listingToDate: { impressions: 400, listingViews: 80, totalLeads: 6 },
          conversionWeek: 0.1,
          conversionToDate: 0.075,
        },
        apartments: {
          phoneCalls: 1,
          emails: 1,
          totalLeads: 2,
          tours: 1,
          applications: 0,
        },
        agent: {
          toursScheduled: 1,
          toursCompleted: 1,
          applicationsReceived: 0,
          weeklyComments: "Quiet week",
          prospectFeedbackSummary: "Liked the kitchen",
          actionsPlannedNextWeek: "Follow up with the tour",
        },
      },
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
          pricingExplanation: "PKL recommends $1,925–$2,000.",
          compComparison: "Nearby Court is the closest match.",
          marketContext: "West Warwick 2BR context.",
          weeklyPerformance: "Two leads this week.",
          suggestedActions: "Follow up with the tour.",
        },
        originalSections: {
          pricingExplanation: "PKL recommends $1,925–$2,000.",
          compComparison: "Nearby Court is the closest match.",
          marketContext: "West Warwick 2BR context.",
          weeklyPerformance: "Two leads this week.",
          suggestedActions: "Follow up with the tour.",
        },
        inputFingerprint: "abc1234567890fingerprint",
        model: null,
        generatedAt: "2026-11-17T12:00:00.000Z",
        approvedAt: "2026-11-17T12:05:00.000Z",
        approvedBy: null,
        editedBy: null,
        userEdited: false,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      stale: false,
      inputFingerprint: "abc1234567890fingerprint",
    },
    privacyNote: "Prospect contact details are not included in owner reports.",
  };
}

describe("renderCanonicalReportDocx", () => {
  it("builds a Word file from the approved payload", async () => {
    const { bytes, filenameHint } = await renderCanonicalReportDocx({
      payload: fixture(),
      photoDataUrls: { "subject.png": PNG },
      mapSvg:
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="#F5F0E6"/></svg>',
      mapUnmapped: [{ label: "Far Court", reason: "No verified location" }],
    });

    expect(bytes.byteLength).toBeGreaterThan(1000);
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(filenameHint.endsWith(".docx")).toBe(true);
    expect(filenameHint).toContain("855 Providence St");
  });
});
