import { describe, expect, it } from "vitest";
import {
  isInternalReviewNotePart,
  listingUrlFromComparableNotes,
  resolveOwnerFacingComparableNotes,
  stripInternalReviewStamps,
} from "@/lib/reports/owner-facing-notes";

describe("owner-facing comparable notes", () => {
  it("never promotes internal review reasons into new owner-facing exports", () => {
    expect(
      resolveOwnerFacingComparableNotes({
        ownerFacingNotes: null,
        internalNotes: "Accepted during comparable review · Near waterfront",
      }),
    ).toBeNull();

    expect(
      resolveOwnerFacingComparableNotes({
        ownerFacingNotes: null,
        internalNotes: "Staff comparable review — strong finishes",
      }),
    ).toBeNull();

    expect(
      resolveOwnerFacingComparableNotes({
        ownerFacingNotes: null,
        internalNotes: "[2026-03-18] Bulk accepted",
      }),
    ).toBeNull();
  });

  it("includes explicitly designated owner-facing commentary", () => {
    expect(
      resolveOwnerFacingComparableNotes({
        ownerFacingNotes: "Similar finishes and strong location match.",
        internalNotes: "Accepted during comparable review",
      }),
    ).toBe("Similar finishes and strong location match.");
  });

  it("preserves internal stamps when stripping for diagnostics", () => {
    expect(isInternalReviewNotePart("Bulk accepted")).toBe(true);
    expect(isInternalReviewNotePart("Near waterfront")).toBe(false);
    expect(stripInternalReviewStamps("Bulk accepted · Near waterfront")).toBe(
      "Near waterfront",
    );
  });

  it("still extracts listing URLs from internal notes for map/links", () => {
    expect(
      listingUrlFromComparableNotes(
        "Accepted during comparable review · Website: https://example.com/listing",
      ),
    ).toBe("https://example.com/listing");
  });

  it("does not mutate historical snapshots (resolver is pure)", () => {
    const snapshotNotes = {
      ownerFacingNotes: null as string | null,
      internalNotes: "Accepted during comparable review",
    };
    const first = resolveOwnerFacingComparableNotes(snapshotNotes);
    const second = resolveOwnerFacingComparableNotes(snapshotNotes);
    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(snapshotNotes.internalNotes).toBe("Accepted during comparable review");
  });
});
