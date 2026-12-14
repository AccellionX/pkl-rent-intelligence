import { describe, expect, it } from "vitest";
import { snapshotNarrativeFingerprint } from "@/lib/reports/narrative-workflow";
import { PDF_LAYOUT_VERSION } from "@/lib/pdf/brand";

describe("snapshot approval fingerprint", () => {
  it("matches identical approved narratives for reuse when layout matches", () => {
    const payload = {
      narrative: {
        inputFingerprint: "abc",
        document: { approvedAt: "2026-11-18T00:00:00.000Z", inputFingerprint: "abc" },
      },
      property: { photoPaths: ["a.jpg"] },
      comparables: { approvedIncluded: [{ photoPaths: ["c1.jpg"] }] },
      snapshotMeta: { layoutVersion: PDF_LAYOUT_VERSION },
    };
    expect(snapshotNarrativeFingerprint(payload)).toBe(
      `abc|2026-11-18T00:00:00.000Z|a.jpg::c1.jpg|layout:${PDF_LAYOUT_VERSION}`,
    );
    expect(snapshotNarrativeFingerprint(payload)).toBe(
      snapshotNarrativeFingerprint(structuredClone(payload)),
    );
  });

  it("differs when approval time changes", () => {
    const a = {
      narrative: {
        inputFingerprint: "abc",
        document: { approvedAt: "2026-11-18T00:00:00.000Z" },
      },
      snapshotMeta: { layoutVersion: PDF_LAYOUT_VERSION },
    };
    const b = {
      narrative: {
        inputFingerprint: "abc",
        document: { approvedAt: "2026-11-18T01:00:00.000Z" },
      },
      snapshotMeta: { layoutVersion: PDF_LAYOUT_VERSION },
    };
    expect(snapshotNarrativeFingerprint(a)).not.toBe(snapshotNarrativeFingerprint(b));
  });

  it("differs when layout version is missing on older snapshots", () => {
    const withLayout = {
      narrative: {
        inputFingerprint: "abc",
        document: { approvedAt: "2026-11-18T00:00:00.000Z" },
      },
      snapshotMeta: { layoutVersion: PDF_LAYOUT_VERSION },
    };
    const legacy = {
      narrative: {
        inputFingerprint: "abc",
        document: { approvedAt: "2026-11-18T00:00:00.000Z" },
      },
    };
    expect(snapshotNarrativeFingerprint(withLayout)).not.toBe(
      snapshotNarrativeFingerprint(legacy),
    );
  });
});
