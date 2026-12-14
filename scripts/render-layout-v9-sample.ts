import { mkdirSync, writeFileSync } from "node:fs";
import { extractText, getDocumentProxy } from "unpdf";
import { renderReportPdfWithJsPdf } from "../src/lib/pdf/jspdf-renderer";
import type { CanonicalReportPayload } from "../src/lib/reports/types";

async function main() {
  mkdirSync("tmp/pdf-v9-compare", { recursive: true });
  const payload = {
    schemaVersion: 1,
    status: "ready",
    assembledAt: "2026-12-15T00:00:00.000Z",
    organization: { id: "org", name: "PKL" },
    report: {
      id: "r1",
      title: "T",
      status: "in_progress",
      periodStart: "2026-11-01",
      periodEnd: "2026-11-07",
      preparedBy: "PKL",
      recommendedRentLow: 1850,
      recommendedRentHigh: 1950,
    },
    property: {
      id: "p1",
      name: "Layout Subject",
      marketingName: null,
      addressLine1: "1 Test",
      addressLine2: null,
      city: "Providence",
      state: "RI",
      postalCode: "02903",
      yearBuilt: 2015,
      stories: 4,
      unitCount: 20,
      amenities: ["Gym"],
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
        approvedCount: 2,
        eligibleGroupedCount: 2,
        blendedAverageRent: 1800,
        averagePsf: 2.4,
        rangeLow: 1700,
        rangeHigh: 2000,
        averageDaysOnMarket: 14,
        averageDistanceMiles: 1.5,
        rentometerSetAverage: 1800,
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
        subjectRents: [1900],
        compMonthlyRents: [1700, 2000],
        rangeLow: 1700,
        rangeHigh: 2000,
        blendedAverage: 1800,
        recommendedLow: 1850,
        recommendedHigh: 1950,
      },
      marketStats: [],
    },
    comparables: {
      approvedIncluded: [
        {
          comparablePropertyId: "c1",
          name: "Alpha",
          addressLine1: "2 Main",
          city: "Providence",
          state: "RI",
          postalCode: "02903",
          distanceMiles: 1,
          matchTier: "strongest",
          sourceType: "rentometer",
          rentMin: 1800,
          rentMax: 1800,
          monthlyRent: 1800,
          sqftMin: 800,
          sqftMax: 800,
          psf: 2.25,
          daysOnMarket: 10,
          yearBuilt: 2010,
          stories: 3,
          totalUnits: 40,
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
        {
          comparablePropertyId: "c2",
          name: "Beta",
          addressLine1: "3 Main",
          city: "Providence",
          state: "RI",
          postalCode: "02903",
          distanceMiles: 2,
          matchTier: "moderate",
          sourceType: "rentometer",
          rentMin: 1900,
          rentMax: 1900,
          monthlyRent: 1900,
          sqftMin: 850,
          sqftMax: 850,
          psf: 2.2,
          daysOnMarket: 8,
          yearBuilt: 2012,
          stories: 2,
          totalUnits: 20,
          mlsNumber: null,
          isActive: true,
          communityAmenities: ["Pool"],
          unitAmenities: [],
          listingUrl: null,
          notes: null,
          photoPaths: [],
          includedInStats: true,
          exclusionReason: null,
        },
      ],
      approvedExcluded: [],
      approvedExcludedFromStats: [],
      pending: [],
      rejectedOrUnreviewedOmittedCount: 0,
      methodology: ["Same beds", "Staff reviewed"],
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
          pricingExplanation: "Recommend 1850-1950.",
          compComparison: "Comps support.",
          marketContext: "Market ok.",
          weeklyPerformance: "No weekly.",
          suggestedActions: "Hold asking.",
        },
        originalSections: {
          pricingExplanation: "Recommend 1850-1950.",
          compComparison: "Comps support.",
          marketContext: "Market ok.",
          weeklyPerformance: "No weekly.",
          suggestedActions: "Hold asking.",
        },
        inputFingerprint: "fp",
        model: null,
        generatedAt: "2026-12-15T00:00:00.000Z",
        approvedAt: "2026-12-15T00:00:00.000Z",
        approvedBy: "t",
        editedBy: null,
        userEdited: false,
        agentWeeklyCommentsRef: null,
        warnings: [],
      },
      inputFingerprint: "fp",
      stale: false,
    },
    quality: {
      warnings: [],
      blockers: [],
      pendingConflictCount: 0,
      blockedComparableCount: 0,
      missingUnitTypeCount: 0,
      provenance: [],
    },
    privacyNote: "Prospect contact details are not included in owner reports.",
  } as CanonicalReportPayload;

  const out = await renderReportPdfWithJsPdf({
    payload,
    mode: "final",
    photoDataUrls: {},
  });
  writeFileSync("tmp/pdf-v9-compare/layout-v9-sample.pdf", out.bytes);
  const pdf = await getDocumentProxy(out.bytes.slice());
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [String(text)];
  console.log("v9 sample pages", out.pageCount);
  for (let i = 0; i < pages.length; i++) {
    const lines = String(pages[i] || "")
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);
    console.log(`P${i + 1}:`, lines.join(" | ").slice(0, 180));
  }
  const all = pages.join("\n");
  console.log("tours", /Tours and prospect feedback/i.test(all));
  console.log("amen empty", /Additional amenities not available/i.test(all));
  console.log("not published", /Not published on the source pull/i.test(all));
  console.log("comps on p3+", /The comparables side by side/i.test(pages.slice(2).join("\n")));
  console.log("rec on p2", /Our recommendation/i.test(pages[1] || ""));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
