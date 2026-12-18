import { describe, expect, it } from "vitest";
import {
  buildSubjectAmenityPersist,
  formatAmenityText,
  loadSubjectAmenityFields,
} from "@/lib/properties/amenity-fields";

describe("subject amenity fields", () => {
  it("keeps legacy comma-separated amenities uncategorized (no auto-guess)", () => {
    const fields = loadSubjectAmenityFields(
      ["Fitness center", "Washer/dryer", "Parking"],
      {},
    );
    expect(fields.community).toEqual([]);
    expect(fields.inUnit).toEqual([]);
    expect(fields.uncategorized).toEqual([
      "Fitness center",
      "Washer/dryer",
      "Parking",
    ]);
  });

  it("loads explicit categorized amenities from external_links", () => {
    const fields = loadSubjectAmenityFields(["Fitness center", "Washer/dryer"], {
      communityAmenities: ["Fitness center", "Parking"],
      unitAmenities: ["Washer/dryer"],
    });
    expect(fields.community).toEqual(["Fitness center", "Parking"]);
    expect(fields.inUnit).toEqual(["Washer/dryer"]);
    expect(fields.uncategorized).toEqual([]);
  });

  it("persists combined + categorized lists without dropping values", () => {
    const persisted = buildSubjectAmenityPersist({
      communityText: "Fitness center, Pool",
      inUnitText: "Dishwasher, Washer/dryer",
      uncategorizedText: "Extra legacy item",
    });
    expect(persisted.communityAmenities).toEqual(["Fitness center", "Pool"]);
    expect(persisted.unitAmenities).toEqual(["Dishwasher", "Washer/dryer"]);
    expect(persisted.amenities).toEqual([
      "Fitness center",
      "Pool",
      "Dishwasher",
      "Washer/dryer",
      "Extra legacy item",
    ]);
    expect(formatAmenityText(persisted.communityAmenities)).toBe(
      "Fitness center, Pool",
    );
  });
});
