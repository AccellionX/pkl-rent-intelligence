import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { computeApprovedCompStats } from "@/lib/calculations";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import type { CanonicalReportPayload } from "@/lib/reports/types";

const OUT_DIR = resolve(process.cwd(), "tmp/phase1-audit");
const HD_JSON = resolve(process.cwd(), "tmp/hd-dec-parse.json");
const MLS_JSON = resolve(process.cwd(), "tmp/mls-dec-parse.json");
const PHOTO_DIR = resolve(process.cwd(), "references/30-veterans/photos");

describe("Veterans Dec 2026 real-document PDF render", () => {
  it("renders Letter PDF from OCR-parsed HelloData/MLS + subject photos", async () => {
    if (!existsSync(HD_JSON) || !existsSync(MLS_JSON)) {
      console.warn("SKIP: run OCR probe first to produce tmp/hd-dec-parse.json");
      return;
    }
    const hd = JSON.parse(readFileSync(HD_JSON, "utf8")) as {
      market: Array<{
        beds: number;
        daysOnMarket: number | null;
        askingRent: number | null;
        listings: number | null;
        avgSqft: number | null;
      }>;
      sample: Array<{
        name: string;
        yearBuilt: number | null;
        unitTypes: Array<{
          beds: number;
          rent: number | null;
          sqft: number | null;
          psf: number | null;
          available: boolean;
        }>;
      }>;
      subject: {
        yearBuilt: number | null;
        stories: number | null;
        totalUnits: number | null;
        unitTypes: Array<{
          beds: number;
          rent: number | null;
          sqft: number | null;
        }>;
      } | null;
    };
    const mls = JSON.parse(readFileSync(MLS_JSON, "utf8")) as {
      sample: Array<{
        mls: string;
        address: string;
        rent: number | null;
        sqft: number | null;
      }>;
    };

    const photoDataUrls: Record<string, string> = {};
    for (const name of [
      "the-residences-at-bold-point-east-providence-ri-building-photo 1.jpg",
      "the-residences-at-bold-point-east-providence-ri-building-photo 2.jpg",
      "3 the-residences-at-bold-point-east-providence-ri-1-br-1-ba.jpg",
    ]) {
      const p = resolve(PHOTO_DIR, name);
      if (!existsSync(p)) continue;
      photoDataUrls[name] = `data:image/jpeg;base64,${readFileSync(p).toString("base64")}`;
    }
    expect(Object.keys(photoDataUrls).length).toBeGreaterThanOrEqual(2);

    const compsFromHd = hd.sample.map((c, i) => {
      const u1 = c.unitTypes.find((u) => u.beds === 1 && u.available);
      return {
        comparablePropertyId: `hd-${i}`,
        name: c.name,
        addressLine1: c.name,
        city: "East Providence",
        state: "RI",
        postalCode: "02914",
        distanceMiles: null as number | null,
        matchTier: (i < 2 ? "strongest" : "moderate") as "strongest" | "moderate",
        sourceType: "hellodata",
        rentMin: u1?.rent ?? null,
        rentMax: u1?.rent ?? null,
        monthlyRent: u1?.rent ?? null,
        sqftMin: u1?.sqft ?? null,
        sqftMax: u1?.sqft ?? null,
        psf: u1?.psf ?? null,
        daysOnMarket: null as number | null,
        yearBuilt: c.yearBuilt,
        stories: null as number | null,
        totalUnits: null as number | null,
        mlsNumber: null as string | null,
        isActive: true,
        communityAmenities: [] as string[],
        unitAmenities: [] as string[],
        listingUrl: null as string | null,
        notes: null as string | null,
        photoPaths: [] as string[],
        includedInStats: u1?.rent != null,
        exclusionReason: null as string | null,
      };
    });

    const compsFromMls = mls.sample.map((l) => ({
      comparablePropertyId: `mls-${l.mls}`,
      name: l.address,
      addressLine1: l.address,
      city: "Providence",
      state: "RI",
      postalCode: "02903",
      distanceMiles: null as number | null,
      matchTier: "moderate" as const,
      sourceType: "mls",
      rentMin: l.rent,
      rentMax: l.rent,
      monthlyRent: l.rent,
      sqftMin: l.sqft,
      sqftMax: l.sqft,
      psf: l.rent && l.sqft ? Math.round((l.rent / l.sqft) * 100) / 100 : null,
      daysOnMarket: null as number | null,
      yearBuilt: null as number | null,
      stories: null as number | null,
      totalUnits: null as number | null,
      mlsNumber: l.mls,
      isActive: true,
      communityAmenities: [] as string[],
      unitAmenities: [] as string[],
      listingUrl: null as string | null,
      notes: null as string | null,
      photoPaths: [] as string[],
      includedInStats: true,
      exclusionReason: null as string | null,
    }));

    const approvedIncluded = [...compsFromHd, ...compsFromMls].filter(
      (c) => c.rentMin != null,
    );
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
        eligibleForStats: c.includedInStats,
      })),
    );

    const market1 = hd.market.find((m) => m.beds === 1);
    const u1 = hd.subject?.unitTypes.find((u) => u.beds === 1);

    const payload: CanonicalReportPayload = {
      schemaVersion: 1,
      assembledAt: "2026-12-03T00:00:00.000Z",
      status: "ready",
      organization: { id: "org", name: "PKL" },
      report: {
        id: "vets-real-dec",
        title: "30 Veterans Memorial Parkway — 1 Bedroom",
        status: "sent",
        periodStart: "2026-11-24",
        periodEnd: "2026-12-01",
        preparedBy: "PKL Management LLC",
        recommendedRentLow: 2075,
        recommendedRentHigh: 2200,
      },
      property: {
        id: "vets",
        name: "30 Veterans Memorial Parkway",
        marketingName: "The Residences at Bold Point",
        addressLine1: "30 Veterans Memorial Parkway",
        addressLine2: null,
        city: "East Providence",
        state: "RI",
        postalCode: "02914",
        yearBuilt: hd.subject?.yearBuilt ?? 2021,
        stories: hd.subject?.stories ?? 3,
        unitCount: hd.subject?.totalUnits ?? 34,
        amenities: ["In-unit washer/dryer", "Parking", "Pets allowed"],
        listingLinks: {},
        photoPaths: Object.keys(photoDataUrls),
        photos: [],
      },
      unitType: { id: "1br", label: "1 Bedroom", beds: 1, baths: 1, description: null },
      availableUnits: [
        {
          id: "u1",
          unitNumber: "1",
          sqft: u1?.sqft ?? 819,
          askingRent: u1?.rent ?? 2200,
          status: "available",
        },
      ],
      pricing: {
        recommendedRentLow: 2075,
        recommendedRentHigh: 2200,
        recommendationSource: "manual_pkl",
        stats: {
          ...stats,
          averageDaysOnMarket: market1?.daysOnMarket ?? stats.averageDaysOnMarket,
        },
        chart: {
          subjectRents: [u1?.rent ?? 2200],
          compMonthlyRents: approvedIncluded
            .map((c) => c.monthlyRent)
            .filter((n): n is number => typeof n === "number"),
          rangeLow: stats.rangeLow,
          rangeHigh: stats.rangeHigh,
          blendedAverage: stats.blendedAverageRent,
          recommendedLow: 2075,
          recommendedHigh: 2200,
        },
        marketStats: market1
          ? [
              {
                unitTypeLabel: "1 BRs",
                daysOnMarket: market1.daysOnMarket,
                askingRent: market1.askingRent,
                listings: market1.listings,
                sourceLabel: "HelloData",
              },
            ]
          : [],
      },
      comparables: {
        approvedIncluded,
        approvedExcludedFromStats: [],
        rejectedOrUnreviewedOmittedCount: 0,
        methodology: [
          "Dec 2026 HelloData + RI MLS uploads (Claude OCR for image-encoded PDFs)",
        ],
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
            pricingExplanation:
              "PKL recommends $2,075–$2,200 for the 1 Bedroom based on reviewed comps and current subject positioning.",
            compComparison: `Selected-comp asking average $${stats.blendedAverageRent} across ${stats.eligibleGroupedCount} building group(s).`,
            marketContext: `HelloData market days on market for 1 BRs: ${market1?.daysOnMarket ?? "—"}. Asking rent and sq ft averages use approved comps only.`,
            weeklyPerformance:
              "For week 2026-11-24→2026-12-01 (property-wide): figures from uploaded Zillow and Apartments.com files.",
            suggestedActions:
              "Hold current asking while leads convert; step down only if applications stall.",
          },
          originalSections: {
            pricingExplanation: "",
            compComparison: "",
            marketContext: "",
            weeklyPerformance: "",
            suggestedActions: "",
          },
          inputFingerprint: "vets-real-dec",
          model: "fixture",
          generatedAt: "2026-12-03T00:00:00.000Z",
          approvedAt: "2026-12-03T00:00:00.000Z",
          approvedBy: "auditor",
          editedBy: null,
          userEdited: false,
          agentWeeklyCommentsRef: null,
          warnings: [],
        },
        stale: false,
        inputFingerprint: "vets-real-dec",
      },
      privacyNote: "Prospect contact details are not included.",
    };

    const { bytes, pageCount } = renderReportPdfWithJsPdf({
      payload,
      mode: "final",
      photoDataUrls,
    });
    mkdirSync(OUT_DIR, { recursive: true });
    writeFileSync(resolve(OUT_DIR, "30-veterans-real-dec2026.pdf"), Buffer.from(bytes));
    expect(pageCount).toBeGreaterThanOrEqual(2);
    expect(bytes.byteLength).toBeGreaterThan(50_000);

    const pdf = await getDocumentProxy(bytes);
    const { text } = await extractText(pdf, { mergePages: true });
    const joined = Array.isArray(text) ? text.join("\n") : String(text);
    expect(joined).toMatch(/30 Veterans Memorial Parkway/i);
    expect(joined).toMatch(/Recommended|2,?075|2075/);
    expect(joined).toMatch(/Kettle Point|Medway|Thayer/i);
  });
});
