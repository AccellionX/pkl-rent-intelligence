import { describe, expect, it } from "vitest";
import { buildStaticComparableMap } from "@/lib/maps/static-comp-map";

describe("static comparable map", () => {
  it("plots subject and approved comps with verified coordinates", () => {
    const map = buildStaticComparableMap([
      {
        id: "subject",
        label: "30 Veterans",
        kind: "subject",
        latitude: 41.824,
        longitude: -71.412,
      },
      {
        id: "c1",
        label: "Kettle Point",
        kind: "comparable",
        latitude: 41.83,
        longitude: -71.4,
      },
      {
        id: "c2",
        label: "Missing coords",
        kind: "comparable",
        latitude: null,
        longitude: null,
      },
    ]);

    expect(map.plotted.some((p) => p.kind === "subject")).toBe(true);
    expect(map.plotted.some((p) => p.id === "c1")).toBe(true);
    expect(map.plotted.some((p) => p.id === "c2")).toBe(false);
    expect(map.unmapped.some((u) => u.id === "c2")).toBe(true);
    expect(map.svg).toContain("Subject Property");
    expect(map.svg).toContain("Approved Comparables");
    expect(map.svg).not.toMatch(/41\.999|fabricat/i);
  });

  it("does not invent coordinates for empty inputs", () => {
    const map = buildStaticComparableMap([
      {
        id: "subject",
        label: "Unknown",
        kind: "subject",
        latitude: null,
        longitude: null,
      },
    ]);
    expect(map.plotted).toHaveLength(0);
    expect(map.svg).toContain("Comparable map unavailable");
  });

  it("rejects null-island placeholders", () => {
    const map = buildStaticComparableMap([
      {
        id: "subject",
        label: "Bad",
        kind: "subject",
        latitude: 0,
        longitude: 0,
      },
    ]);
    expect(map.plotted).toHaveLength(0);
  });
});
