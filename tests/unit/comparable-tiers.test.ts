import { describe, expect, it } from "vitest";
import {
  COMPARABLE_TIER_HEADINGS,
  COMPARABLE_TIER_ORDER,
  groupComparablesByTier,
  sortComparablesByTier,
} from "@/lib/reports/comparable-tiers";

describe("comparable tiers", () => {
  it("uses owner-facing headings without changing stored tier keys", () => {
    expect(COMPARABLE_TIER_ORDER).toEqual(["strongest", "moderate", "context"]);
    expect(COMPARABLE_TIER_HEADINGS.strongest).toBe("Strongest Comparable Properties");
    expect(COMPARABLE_TIER_HEADINGS.moderate).toBe("Moderate Comparable Properties");
    expect(COMPARABLE_TIER_HEADINGS.context).toBe("Context Comparable Properties");
  });

  it("sorts Strongest, then Moderate, then Context and preserves intra-tier order", () => {
    const input = [
      { id: "c-ctx", matchTier: "context" },
      { id: "s-1", matchTier: "strongest" },
      { id: "m-1", matchTier: "moderate" },
      { id: "s-2", matchTier: "strongest" },
      { id: "m-2", matchTier: "moderate" },
    ];
    expect(sortComparablesByTier(input).map((row) => row.id)).toEqual([
      "s-1",
      "s-2",
      "m-1",
      "m-2",
      "c-ctx",
    ]);
  });

  it("omits empty tiers from grouped output consumers", () => {
    const groups = groupComparablesByTier([
      { id: "m-1", matchTier: "moderate" },
      { id: "m-2", matchTier: "moderate" },
    ]);
    expect(groups.strongest).toEqual([]);
    expect(groups.moderate.map((row) => row.id)).toEqual(["m-1", "m-2"]);
    expect(groups.context).toEqual([]);
  });
});
