import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { computeApprovedCompStats } from "@/lib/calculations";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import { buildReportHtml } from "@/lib/pdf/html-template";
import { PROVIDENCE_855_REFERENCE } from "@/data/855-providence-reference";
import { veteransBuilding, veteransComparables, veteransRecommendation } from "@/data/veterans";
import type { CanonicalReportPayload } from "@/lib/reports/types";

const OUT_DIR = resolve(process.cwd(), "tmp/phase1-audit");

describe("Phase 1 audit PDF render (fixture, not live production data)", () => {
  it("renders 855 Providence Letter PDF with gold sections and source-set averages", async () => {
    const ref = PROVIDENCE_855_REFERENCE;
    const comps = ref.included.map((c, i) => ({
      comparablePropertyId: c.key,
      name: c.displayName,
      addressLine1: c.addressLine1,
      city: c.city,
      state: c.state,
      postalCode: c.postalCode,
      distanceMiles: c.distanceMiles,
      matchTier: c.matchTier,
      sourceType: c.sourceFamily,
      rentMin: c.rentMin,
      rentMax: c.rentMax,
      monthlyRent: c.rentMin,
      sqftMin: c.sqftMin,
      sqftMax: c.sqftMax,
      psf: c.psf,
      daysOnMarket: c.daysOnMarket,
      yearBuilt: null as number | null,
      stories: null as number | null,
      totalUnits: c.unitCountAveraged,
      mlsNumber: null as string | null,
      isActive: true,
      communityAmenities: i === 0 ? ["Parking"] : [],
      unitAmenities: i === 0 ? ["In-unit washer/dryer"] : [],
      listingUrl: null as string | null,
      notes: c.notes,
      photoPaths: [] as string[],
      includedInStats: true,
      exclusionReason: null as string | null,
    }));
    const stats = computeApprovedCompStats(
      comps.map((c) => ({
        comparablePropertyId: c.comparablePropertyId,
        addressKey: c.addressLine1,
        buildingKey: c.comparablePropertyId,
        unitTypeKey: "2br",
        source: c.sourceType,
        rentMin: c.rentMin,
        rentMax: c.rentMax,
        sqftMin: c.sqftMin,
        sqftMax: c.sqftMax,
        psf: c.psf,
        daysOnMarket: c.daysOnMarket,
        distanceMiles: c.distanceMiles,
        matchTier: c.matchTier,
        hasAvailableData: true,
        eligibleForStats: true,
      })),
    );
    const payload: CanonicalReportPayload = {
      schemaVersion: 1,
      assembledAt: "2026-11-14T00:00:00.000Z",
      status: "ready",
      organization: { id: "org", name: "PKL" },
      report: {
        id: "855-audit",
        title: "855 Providence Street — 2 Bedroom",
        status: "sent",
        periodStart: "2026-11-03",
        periodEnd: "2026-11-10",
        preparedBy: "PKL Management LLC",
        recommendedRentLow: ref.subject.recommendationLow,
        recommendedRentHigh: ref.subject.recommendationHigh,
      },
      property: {
        id: "855",
        name: ref.subject.name,
        marketingName: null,
        addressLine1: ref.subject.addressLine1,
        addressLine2: null,
        city: ref.subject.city,
        state: ref.subject.state,
        postalCode: ref.subject.postalCode,
        yearBuilt: ref.subject.yearBuilt,
        stories: ref.subject.stories,
        unitCount: ref.subject.unitCount,
        amenities: ["In-unit washer/dryer"],
        listingLinks: {},
        photoPaths: [],
        photos: [],
      },
      unitType: { id: "2br", label: "2 Bedroom", beds: 2, baths: 1, description: null },
      availableUnits: [
        {
          id: "u7",
          unitNumber: "7",
          sqft: ref.subject.sqft,
          askingRent: ref.subject.askingRent,
          status: "available",
        },
      ],
      pricing: {
        recommendedRentLow: ref.subject.recommendationLow,
        recommendedRentHigh: ref.subject.recommendationHigh,
        recommendationSource: "manual_pkl",
        stats,
        chart: {
          subjectRents: [ref.subject.askingRent],
          compMonthlyRents: comps
            .map((c) => c.monthlyRent)
            .filter((n) => typeof n === "number" && Number.isFinite(n)),
          rangeLow: stats.rangeLow,
          rangeHigh: stats.rangeHigh,
          blendedAverage: stats.blendedAverageRent,
          recommendedLow: ref.subject.recommendationLow,
          recommendedHigh: ref.subject.recommendationHigh,
        },
      },
      comparables: {
        approvedIncluded: comps,
        approvedExcludedFromStats: [],
        rejectedOrUnreviewedOmittedCount: 0,
        methodology: ["Staff-approved comparable set."],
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
            pricingExplanation: "Hold asking near $2,000 while the curated set supports $1,925–$2,000.",
            compComparison: "Strongest matches sit in West Warwick and Cranston garden buildings.",
            marketContext: "HelloData wider 2BR context is labeled separately from the curated average.",
            weeklyPerformance: "No weekly file in this fixture render.",
            suggestedActions: "Hold current asking while leads convert.",
          },
          originalSections: {
            pricingExplanation: "",
            compComparison: "",
            marketContext: "",
            weeklyPerformance: "",
            suggestedActions: "",
          },
          inputFingerprint: "audit-855",
          model: "fixture",
          generatedAt: "2026-11-14T00:00:00.000Z",
          approvedAt: "2026-11-14T00:00:00.000Z",
          approvedBy: "auditor",
          editedBy: null,
          userEdited: false,
          agentWeeklyCommentsRef: null,
          warnings: [],
        },
        stale: false,
        inputFingerprint: "audit-855",
      },
      privacyNote: "Prospect contact details are not included.",
    };

    const html = buildReportHtml({ payload, mode: "final" });
    expect(html).toMatch(/Rental Pricing Analysis/);
    expect(html).toMatch(/#15224B/);
    expect(html).toMatch(/Source-set averages/);
    expect(html).toMatch(/Community \/ building/);
    expect(html).toMatch(/In-unit washer\/dryer/);
    expect(html).toMatch(/status-active/);
    expect(html).not.toMatch(/<script>/);

    const { bytes, pageCount } = renderReportPdfWithJsPdf({ payload, mode: "final" });
    expect(pageCount).toBeGreaterThanOrEqual(3);
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(resolve(OUT_DIR, "855-providence-fixture.pdf"), Buffer.from(bytes));

    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    const joined = Array.isArray(text) ? text.join("\n") : String(text);
    expect(joined).toMatch(/855 Providence/);
    expect(joined).toMatch(/1,925|1925/);
    expect(joined).toMatch(/Pricing rationale/);
    expect(joined).toMatch(/Active/);
    expect(joined).toMatch(/Blended average/);
    expect(joined).not.toMatch(/unsplash/i);
  });

  it("renders 30 Veterans fixture cards with HelloData amenities from seed data", async () => {
    const approvedIncluded = veteransComparables.slice(0, 4).map((c) => ({
      comparablePropertyId: c.id,
      name: c.name,
      addressLine1: c.address,
      city: c.city,
      state: c.state,
      postalCode: c.zip,
      distanceMiles: c.distanceMiles,
      matchTier: c.match as "strongest" | "moderate" | "context",
      sourceType: c.source.toLowerCase().includes("hello") ? "hellodata" : "rentometer",
      rentMin: c.rentMin,
      rentMax: c.rentMax,
      monthlyRent: c.rentMin,
      sqftMin: c.sqftMin,
      sqftMax: c.sqftMax,
      psf: c.psf,
      daysOnMarket: c.daysOnMarket,
      yearBuilt: c.yearBuilt,
      stories: c.stories,
      totalUnits: c.units,
      mlsNumber: null as string | null,
      isActive: true,
      communityAmenities: c.communityAmenities,
      unitAmenities: c.unitAmenities,
      listingUrl: null as string | null,
      notes: c.notes,
      photoPaths: [] as string[],
      includedInStats: true,
      exclusionReason: null as string | null,
    }));
    const stats = computeApprovedCompStats(
      approvedIncluded.map((c) => ({
        comparablePropertyId: c.comparablePropertyId,
        addressKey: c.addressLine1,
        buildingKey: c.comparablePropertyId,
        unitTypeKey: "1br",
        source: c.sourceType,
        rentMin: c.rentMin,
        rentMax: c.rentMax,
        sqftMin: c.sqftMin,
        sqftMax: c.sqftMax,
        psf: c.psf,
        daysOnMarket: c.daysOnMarket,
        distanceMiles: c.distanceMiles,
        matchTier: c.matchTier,
        hasAvailableData: true,
        eligibleForStats: true,
      })),
    );
    const payload: CanonicalReportPayload = {
      schemaVersion: 1,
      assembledAt: "2026-11-08T00:00:00.000Z",
      status: "ready",
      organization: { id: "org", name: "PKL" },
      report: {
        id: "vet-audit",
        title: "30 Veterans — 1 Bedroom",
        status: "sent",
        periodStart: "2026-10-22",
        periodEnd: "2026-11-08",
        preparedBy: "PKL Management LLC",
        recommendedRentLow: veteransRecommendation.low,
        recommendedRentHigh: veteransRecommendation.high,
      },
      property: {
        id: "vet",
        name: veteransBuilding.name,
        marketingName: veteransBuilding.name,
        addressLine1: veteransBuilding.address,
        addressLine2: null,
        city: veteransBuilding.city,
        state: veteransBuilding.state,
        postalCode: veteransBuilding.zip,
        yearBuilt: veteransBuilding.yearBuilt,
        stories: veteransBuilding.stories,
        unitCount: veteransBuilding.unitCount,
        amenities: veteransBuilding.amenities,
        listingLinks: {},
        photoPaths: [],
        photos: [],
      },
      unitType: { id: "1br", label: "1 Bedroom", beds: 1, baths: 1, description: null },
      availableUnits: [
        {
          id: "u1",
          unitNumber: "1",
          sqft: 819,
          askingRent: veteransRecommendation.high,
          status: "available",
        },
      ],
      pricing: {
        recommendedRentLow: veteransRecommendation.low,
        recommendedRentHigh: veteransRecommendation.high,
        recommendationSource: "manual_pkl",
        stats,
        chart: {
          subjectRents: [veteransRecommendation.high],
          compMonthlyRents: approvedIncluded.map((c) => c.monthlyRent!),
          rangeLow: stats.rangeLow,
          rangeHigh: stats.rangeHigh,
          blendedAverage: stats.blendedAverageRent,
          recommendedLow: veteransRecommendation.low,
          recommendedHigh: veteransRecommendation.high,
        },
      },
      comparables: {
        approvedIncluded,
        approvedExcludedFromStats: [],
        rejectedOrUnreviewedOmittedCount: 0,
        methodology: ["Fixture"],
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
      narrative: { document: null, stale: false, inputFingerprint: "vet" },
      privacyNote: "",
    };

    const { bytes } = renderReportPdfWithJsPdf({ payload, mode: "final" });
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(resolve(OUT_DIR, "30-veterans-fixture.pdf"), Buffer.from(bytes));
    const html = buildReportHtml({ payload, mode: "final" });
    expect(html).toMatch(/Fitness center/);
    expect(html).toMatch(/In-unit washer\/dryer/);
    expect(html).not.toMatch(/unsplash/i);
    expect(bytes.byteLength).toBeGreaterThan(2000);
  });
});