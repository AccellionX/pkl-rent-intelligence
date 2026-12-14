import { describe, expect, it } from "vitest";
import { evaluatePdfFinalization } from "@/lib/pdf/finalization";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { toUserFacingError } from "@/lib/ui/user-facing-error";

function minimalPayload(
  overrides: Partial<CanonicalReportPayload> & {
    quality?: { warnings: string[]; incompleteFlags?: string[] };
  },
): CanonicalReportPayload {
  return {
    schemaVersion: 1,
    assembledAt: new Date().toISOString(),
    status: "ready",
    organization: { id: "o1", name: "PKL" },
    report: {
      id: "r1",
      title: "Test",
      status: "in_progress",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-07",
      preparedBy: null,
      recommendedRentLow: 1800,
      recommendedRentHigh: 1900,
    },
    property: {
      id: "p1",
      name: "Test Prop",
      marketingName: null,
      addressLine1: "1 Main",
      addressLine2: null,
      city: "Providence",
      state: "RI",
      postalCode: "02903",
      yearBuilt: null,
      stories: null,
      unitCount: null,
      amenities: [],
      listingLinks: {},
      photoPaths: ["a.jpg"],
    },
    propertyNotes: null,
    unitType: { id: "u1", label: "1BR", beds: 1, baths: 1, description: null },
    availableUnits: [],
    pricing: {
      recommendedRentLow: 1800,
      recommendedRentHigh: 1900,
      recommendationSource: "manual_pkl",
      stats: {
        eligibleGroupedCount: 3,
        blendedAverageRent: 1800,
        rangeLow: 1600,
        rangeHigh: 2000,
      } as CanonicalReportPayload["pricing"]["stats"],
      chart: {
        subjectRents: [],
        compMonthlyRents: [],
        rangeLow: 1600,
        rangeHigh: 2000,
        blendedAverage: 1800,
        recommendedLow: 1800,
        recommendedHigh: 1900,
      },
    },
    comparables: {
      approvedIncluded: [
        {
          comparablePropertyId: "c1",
          name: "Comp",
          addressLine1: "2 Main",
          city: "Providence",
          state: "RI",
          postalCode: null,
          distanceMiles: 12,
          matchTier: "moderate",
          sourceType: "rentometer",
          rentMin: 1700,
          rentMax: 1700,
          monthlyRent: 1700,
          sqftMin: 50,
          sqftMax: 50,
          psf: null,
          daysOnMarket: null,
          yearBuilt: null,
          stories: null,
          totalUnits: null,
          mlsNumber: null,
          isActive: true,
          communityAmenities: [],
          unitAmenities: [],
          listingUrl: null,
          notes: null,
          photoPaths: [],
          includedInStats: true,
          exclusionReason: null,
        },
      ],
      approvedExcluded: [],
      pending: [],
    },
    weekly: { latestWeek: null, history: [], weeks: [] },
    narrative: {
      document: {
        schemaVersion: 1,
        status: "approved",
        sections: {
          pricingExplanation: "ok",
          compComparison: "ok",
          marketContext: "ok",
          weeklyPerformance: "ok",
          suggestedActions: "ok",
        },
        originalSections: {
          pricingExplanation: "ok",
          compComparison: "ok",
          marketContext: "ok",
          weeklyPerformance: "ok",
          suggestedActions: "ok",
        },
        inputFingerprint: "fp",
        model: null,
        generatedAt: new Date().toISOString(),
        approvedAt: new Date().toISOString(),
        approvedBy: "u",
        editedBy: null,
        userEdited: false,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      inputFingerprint: "fp",
      stale: false,
    },
    quality: {
      warnings: [
        "One or more approved comps are more than 10 miles from the subject.",
        "Unusual square footage detected on an approved comparable.",
        ...(overrides.quality?.warnings ?? []),
      ],
      incompleteFlags: overrides.quality?.incompleteFlags ?? [],
    },
    ...overrides,
  } as CanonicalReportPayload;
}

describe("finalization acknowledgeable warnings", () => {
  it("requires distant_comps and suspicious_sqft until acknowledged", () => {
    const payload = minimalPayload({});
    const before = evaluatePdfFinalization(payload);
    expect(before.ok).toBe(false);
    expect(before.acknowledgeableKeys).toEqual(
      expect.arrayContaining(["distant_comps", "suspicious_sqft", "missing_weekly"]),
    );

    const after = evaluatePdfFinalization(payload, [
      "distant_comps",
      "suspicious_sqft",
      "missing_weekly",
    ]);
    expect(after.ok).toBe(true);
    expect(after.acknowledgeableKeys).toEqual([]);
  });

  it("maps acknowledge-remaining API copy for staff", () => {
    expect(toUserFacingError("Acknowledge remaining item: distant_comps")).toMatch(
      /distant comparables/i,
    );
    expect(toUserFacingError("Acknowledge remaining item: suspicious_sqft")).toMatch(
      /square-footage/i,
    );
  });
});
