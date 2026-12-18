import { describe, expect, it } from "vitest";
import {
  buildingGroupKey,
  recoverBuildingFactsFromBlock,
} from "@/lib/extraction/building-facts";
import { ownerFacingComparableNote, looksLikePlaceholderNarrative } from "@/lib/reports/assemble";
import {
  computeApprovedCompStats,
  flagRentDelta,
  isValidSqft,
  rentPerSquareFoot,
} from "@/lib/calculations";
import { looksCorruptedAddressPart } from "@/lib/extraction/apply-subject-identity";

describe("recoverBuildingFactsFromBlock", () => {
  it("recovers Year Built / Units / Stories from HelloData card text", () => {
    const raw = `Kettle Point (1.49 mi)
12 Captain John Jacobs Road
East Providence, RI 02914
Year Built 2018
# Units 228
Stories 4
1 BR $2334 699 $3.34`;
    expect(recoverBuildingFactsFromBlock(raw)).toEqual({
      yearBuilt: 2018,
      totalUnits: 228,
      stories: 4,
    });
  });

  it("recovers Bold Point subject facts used in Dec 2026 source package", () => {
    const raw = `The Residences at Bold Point
30 Veterans Memorial Parkway
East Providence, RI 02914
Year Built 2021
# Units 34
Stories 3
1 BR $2119 822 $2.58`;
    expect(recoverBuildingFactsFromBlock(raw)).toEqual({
      yearBuilt: 2021,
      totalUnits: 34,
      stories: 3,
    });
  });

  it("does not invent amenities or years when labels are absent", () => {
    expect(recoverBuildingFactsFromBlock("East Point Apartments\n1 BR $2267 700")).toEqual({
      yearBuilt: null,
      totalUnits: null,
      stories: null,
    });
  });
});

describe("buildingGroupKey", () => {
  it("merges Rentometer and HelloData variants of 446 Waterman", () => {
    expect(buildingGroupKey("446 Waterman Ave")).toBe(
      buildingGroupKey("446-448 Waterman Avenue"),
    );
  });
});

describe("owner-facing notes and placeholders", () => {
  it("strips known internal stamps from legacy note strings", () => {
    expect(ownerFacingComparableNote("Bulk accepted")).toBeNull();
    expect(ownerFacingComparableNote("Bulk accepted · Near waterfront")).toBe(
      "Near waterfront",
    );
  });

  it("does not auto-publish stripped leftovers in production assembly", async () => {
    const { resolveOwnerFacingComparableNotes } = await import(
      "@/lib/reports/owner-facing-notes"
    );
    expect(
      resolveOwnerFacingComparableNotes({
        ownerFacingNotes: null,
        internalNotes: "Bulk accepted · Near waterfront",
      }),
    ).toBeNull();
  });

  it("flags unfinished narrative placeholders", () => {
    expect(
      looksLikePlaceholderNarrative("need to check listings narratives to see if we can change"),
    ).toBe(true);
    expect(looksLikePlaceholderNarrative("Hold $2,000 for two more weeks.")).toBe(false);
  });
});

describe("suspicious sqft pricing rules", () => {
  it("excludes 90 sq ft Rentometer row from $/sq ft average but keeps rent", () => {
    expect(isValidSqft(90)).toBe(false);
    expect(rentPerSquareFoot(975, 90)).toBeNull();

    const stats = computeApprovedCompStats([
      {
        comparablePropertyId: "a",
        addressKey: "16 trenton st",
        buildingKey: "16 trenton st",
        unitTypeKey: "1br",
        source: "rentometer",
        rentMin: 975,
        rentMax: 975,
        sqftMin: 90,
        sqftMax: 90,
        psf: null,
        daysOnMarket: null,
        distanceMiles: 0.6,
        matchTier: "moderate",
        hasAvailableData: true,
        eligibleForStats: true,
      },
      {
        comparablePropertyId: "b",
        addressKey: "12 trenton st",
        buildingKey: "12 trenton st",
        unitTypeKey: "1br",
        source: "rentometer",
        rentMin: 1100,
        rentMax: 1100,
        sqftMin: 874,
        sqftMax: 874,
        psf: 1.26,
        daysOnMarket: null,
        distanceMiles: 0.61,
        matchTier: "moderate",
        hasAvailableData: true,
        eligibleForStats: true,
      },
    ]);
    expect(stats.blendedAverageRent).toBe(1038);
    expect(stats.averagePsf).toBe(1.26);
    expect(stats.rangeLow).toBe(975);
  });

  it("groups duplicate 446 Waterman sources as one building", () => {
    const key = buildingGroupKey("446 Waterman Ave");
    const stats = computeApprovedCompStats([
      {
        comparablePropertyId: "rento",
        addressKey: key,
        buildingKey: key,
        unitTypeKey: "1br",
        source: "rentometer",
        rentMin: 1800,
        rentMax: 1800,
        sqftMin: 720,
        sqftMax: 720,
        psf: 2.5,
        daysOnMarket: null,
        distanceMiles: 1.13,
        matchTier: "moderate",
        hasAvailableData: true,
        eligibleForStats: true,
      },
      {
        comparablePropertyId: "hello",
        addressKey: buildingGroupKey("446-448 Waterman Avenue"),
        buildingKey: buildingGroupKey("446-448 Waterman Avenue"),
        unitTypeKey: "1br",
        source: "hellodata",
        rentMin: 1900,
        rentMax: 1900,
        sqftMin: 720,
        sqftMax: 720,
        psf: 2.64,
        daysOnMarket: null,
        distanceMiles: 1.13,
        matchTier: "moderate",
        hasAvailableData: true,
        eligibleForStats: true,
      },
    ]);
    expect(stats.eligibleGroupedCount).toBe(1);
    expect(stats.blendedAverageRent).toBe(1850);
  });
});

describe("multi-source same-building rent gap", () => {
  it("flags Rentometer vs HelloData deltas above $25 for 446 Waterman", () => {
    const flag = flagRentDelta("rentometer", 1800, "hellodata", 1900);
    expect(flag.exceedsThreshold).toBe(true);
    expect(flag.absoluteDelta).toBe(100);
  });
});

describe("normalizeAddress Rentometer USA suffix", () => {
  it("parses Providence city instead of RI ZIP as city", async () => {
    const { normalizeAddress } = await import("@/lib/extraction/normalize");
    expect(normalizeAddress("500 Angell St, Providence, RI 02906, USA")).toMatchObject({
      line1: "500 Angell St",
      city: "Providence",
      state: "RI",
      postalCode: "02906",
    });
  });
});

describe("corrupted subject identity detection", () => {
  it("flags the observed Vateran / Roster Islan / 82822 corruption", () => {
    expect(looksCorruptedAddressPart("30 Vateran")).toBe(true);
    expect(looksCorruptedAddressPart("Roster Islan")).toBe(true);
    expect(looksCorruptedAddressPart("82822")).toBe(true);
    expect(looksCorruptedAddressPart("30 Veteran")).toBe(true);
    expect(looksCorruptedAddressPart("30 Veterans Memorial Parkway")).toBe(false);
    expect(looksCorruptedAddressPart("East Providence")).toBe(false);
  });
});
