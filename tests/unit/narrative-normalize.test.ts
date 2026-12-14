import { describe, expect, it } from "vitest";
import {
  collapseSpacedOutLetters,
  normalizeNarrativeText,
} from "@/lib/reports/narrative-document";

describe("narrative text normalize", () => {
  it("collapses spaced-out OCR letter runs", () => {
    expect(collapseSpacedOutLetters("Z i l l o w weekly leads")).toBe("Zillow weekly leads");
    expect(collapseSpacedOutLetters("2 0 2 6-11-25")).toBe("2026-11-25");
  });

  it("replaces arrows and corrupted arrow glyphs for PDF-safe copy", () => {
    expect(normalizeNarrativeText("For week 2026-11-25→2026-12-01")).toContain(
      "2026-11-25 to 2026-12-01",
    );
    expect(normalizeNarrativeText("For week 2026-11-25!'2026-12-01")).toContain(
      "2026-11-25 to 2026-12-01",
    );
  });
});
