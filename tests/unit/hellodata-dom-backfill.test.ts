import { describe, expect, it } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  applyHelloDataBuildingDaysOnMarket,
  extractRentsByUnitTypeRows,
  normalizeHelloDataBuildingNameKey,
  parseHelloDataPdfText,
} from "@/lib/extraction/hellodata-pdf";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import {
  CLIENT_REL,
  resolveClientPath,
} from "../helpers/client-source-paths";

const fixture = readFileSync(
  resolve(__dirname, "../fixtures/hellodata/synthetic-rent-comps.txt"),
  "utf8",
);

const REAL_VETS_HD_NOV =
  resolveClientPath("PKL_HELLODATA_VETS_PDF", ...CLIENT_REL.hellodataVeteransPdf) ||
  resolveClientPath("PKL_HELLODATA_VETS_PDF", ...CLIENT_REL.hellodataVeteransNov2026Pdf) ||
  "";

describe("HelloData listing Days on Market", () => {
  it("maps Rents by Unit Type Days on Mkt column (not Active count)", () => {
    const rows = extractRentsByUnitTypeRows(fixture);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Kettle Point", daysOnMarket: 83, activeCount: 13 }),
        expect.objectContaining({
          name: "Harbor View Apartments",
          daysOnMarket: 25,
          activeCount: 3,
        }),
      ]),
    );
  });

  it("matches Rent Comps names that include distance suffixes", () => {
    expect(normalizeHelloDataBuildingNameKey("Kettle Point (1.49 mi)")).toBe(
      "kettle point",
    );
    const buildings = parseHelloDataPdfText(fixture).buildings.map((b) => ({
      ...b,
      daysOnMarket: null as number | null,
    }));
    const rows = extractRentsByUnitTypeRows(fixture);
    const result = applyHelloDataBuildingDaysOnMarket(buildings, rows);
    expect(result.matched).toBeGreaterThanOrEqual(3);
    expect(buildings.find((b) => /Kettle/i.test(b.name))?.daysOnMarket).toBe(83);
  });

  it("renders HelloData listing DOM in the comparable summary and detail card", async () => {
    const payload = {
      schemaVersion: 1 as const,
      status: "ready" as const,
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
        name: "Subject",
        marketingName: null,
        addressLine1: "1 Test",
        addressLine2: null,
        city: "Providence",
        state: "RI",
        postalCode: "02903",
        yearBuilt: 2015,
        stories: 4,
        unitCount: 20,
        amenities: [],
        listingLinks: {},
        photoPaths: [],
      },
      propertyNotes: null,
      unitType: { id: "u1", label: "1BR", beds: 1, baths: 1, description: null },
      availableUnits: [],
      pricing: {
        recommendedRentLow: 1850,
        recommendedRentHigh: 1950,
        recommendationSource: "manual_pkl",
        stats: {
          approvedCount: 1,
          eligibleGroupedCount: 1,
          blendedAverageRent: 2326,
          averagePsf: 3.28,
          rangeLow: 2326,
          rangeHigh: 2326,
          averageDaysOnMarket: 48,
          averageDistanceMiles: 1.5,
          rentometerSetAverage: null,
          mlsSetAverage: null,
          hellodataSetAverage: 2326,
          formulas: {
            monthlyRent: "",
            blendedAverage: "",
            sameAddress: "",
            psf: "",
            rounding: "",
          },
        },
        chart: {
          subjectRents: [2146],
          compMonthlyRents: [2326],
          rangeLow: 2326,
          rangeHigh: 2326,
          blendedAverage: 2326,
          recommendedLow: 1850,
          recommendedHigh: 1950,
        },
        marketStats: [
          {
            unitTypeLabel: "1 BRs",
            daysOnMarket: 48,
            askingRent: 2216,
            listings: 24,
            sourceLabel: "HelloData",
          },
        ],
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
            rentMin: 2326,
            rentMax: 2326,
            monthlyRent: 2326,
            sqftMin: 710,
            sqftMax: 710,
            psf: 3.28,
            daysOnMarket: 83,
            yearBuilt: 2018,
            stories: 4,
            totalUnits: 228,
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
        approvedExcludedFromStats: [],
        pending: [],
        rejectedOrUnreviewedOmittedCount: 0,
        methodology: ["HelloData staff reviewed"],
      },
      weekly: {
        latestWeek: null,
        history: [],
        weeks: [],
        scopeNote: "Weekly platform metrics are property-wide, not unit-type allocations.",
      },
      narrative: {
        document: null,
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
    const pdf = await getDocumentProxy(out.bytes.slice());
    const { text } = await extractText(pdf, { mergePages: true });
    const all = Array.isArray(text) ? text.join("\n") : String(text);
    expect(all).toMatch(/Kettle Point/);
    expect(all).toMatch(/\b83\b/);
    // Market DOM may also appear in KPI/context; listing DOM must still be present.
    expect(all).toMatch(/48/);
  });

  it("parses real Veterans Nov HelloData building DOM when present", async () => {
    if (!existsSync(REAL_VETS_HD_NOV) || /12-03-2026|Dec/i.test(REAL_VETS_HD_NOV)) {
      console.warn("SKIP: Veterans Nov HelloData PDF not found at", REAL_VETS_HD_NOV);
      return;
    }
    const { parseHelloDataPdfBuffer } = await import("@/lib/extraction/hellodata-pdf");
    const parsed = await parseHelloDataPdfBuffer({
      filename: "06 HelloData report 11-08-2026.pdf",
      bytes: new Uint8Array(readFileSync(REAL_VETS_HD_NOV)),
    });
    expect(parsed.comparableBuildings.find((b) => /Kettle/i.test(b.name))?.daysOnMarket).toBe(
      83,
    );
    expect(
      parsed.comparableBuildings.find((b) => /Waterman/i.test(b.name))?.daysOnMarket,
    ).toBe(25);
  });
});
