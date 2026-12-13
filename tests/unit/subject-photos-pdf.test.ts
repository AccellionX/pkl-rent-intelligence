import { describe, expect, it } from "vitest";
import { selectSubjectPhotoPaths } from "@/lib/photos/select-for-pdf";
import { jsPdfImageFormat } from "@/lib/photos/load-for-pdf";
import type { CanonicalReportPayload } from "@/lib/reports/types";

function payloadWithPhotos(
  photos: NonNullable<CanonicalReportPayload["property"]["photos"]>,
  photoPaths: string[] = [],
): CanonicalReportPayload {
  return {
    schemaVersion: 1,
    assembledAt: "2026-12-13T00:00:00.000Z",
    status: "ready",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "r",
      title: "t",
      status: "in_progress",
      periodStart: "2026-11-03",
      periodEnd: "2026-11-10",
      preparedBy: "PKL",
      recommendedRentLow: 1900,
      recommendedRentHigh: 2000,
    },
    property: {
      id: "p",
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
      amenities: [],
      listingLinks: {},
      photoPaths,
      photos,
    },
    unitType: { id: "u", label: "2BR", beds: 2, baths: 1, description: null },
    availableUnits: [],
    pricing: {
      recommendedRentLow: 1900,
      recommendedRentHigh: 2000,
      recommendationSource: "manual_pkl",
      stats: {
        approvedCount: 0,
        eligibleGroupedCount: 0,
        blendedAverageRent: null,
        averagePsf: null,
        rangeLow: null,
        rangeHigh: null,
        averageDaysOnMarket: null,
        averageDistanceMiles: null,
        rentometerSetAverage: null,
        mlsSetAverage: null,
        hellodataSetAverage: null,
        formulas: {
          monthlyRent: "",
          blendedAverage: "",
          sameAddress: "",
          psf: "",
          rounding: "",
        },
      },
      chart: {
        subjectRents: [],
        compMonthlyRents: [],
        rangeLow: null,
        rangeHigh: null,
        blendedAverage: null,
      },
    },
    comparables: {
      approvedIncluded: [],
      approvedExcludedFromStats: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: [],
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
    narrative: { document: null, stale: false, inputFingerprint: "x" },
    privacyNote: "",
  };
}

describe("subject photo selection for PDF", () => {
  it("prefers staff uploads over MLS images and caps at three", () => {
    const payload = payloadWithPhotos([
      {
        id: "mls-1",
        storagePath: "mls/a.jpg",
        comparablePropertyId: null,
        sortOrder: 0,
        source: "mls",
        crop: null,
      },
      {
        id: "up-1",
        storagePath: "upload/1.jpg",
        comparablePropertyId: null,
        sortOrder: 5,
        source: "upload",
        crop: null,
      },
      {
        id: "up-2",
        storagePath: "upload/2.jpg",
        comparablePropertyId: null,
        sortOrder: 6,
        source: "upload",
        crop: null,
      },
    ]);
    expect(selectSubjectPhotoPaths(payload)).toEqual(["upload/1.jpg", "upload/2.jpg"]);
  });

  it("does not treat WebP as JPEG for jsPDF", () => {
    expect(jsPdfImageFormat("data:image/webp;base64,aaa")).toBeNull();
    expect(jsPdfImageFormat("data:image/jpeg;base64,aaa")).toBe("JPEG");
  });
});