import { describe, expect, it } from "vitest";
import { parseHelloDataAmenitiesFromBlock } from "@/lib/extraction/hellodata-amenities";

describe("HelloData amenity parsing", () => {
  it("detects gym, pool, and in-unit laundry from comp card text", () => {
    const block = `
East Point Apartments (1.22 mi)
40-150 East Point Drive, East Providence, RI 02916
Year Built 1988
# Units 180
Stories 3
Fitness center · Swimming pool · In-unit washer/dryer
1 BR $1,850 750 $2.47
`;
    const parsed = parseHelloDataAmenitiesFromBlock(block);
    expect(parsed.communityAmenities).toEqual(
      expect.arrayContaining(["Fitness center", "Pool"]),
    );
    expect(parsed.unitAmenities).toEqual(
      expect.arrayContaining(["In-unit washer/dryer"]),
    );
  });

  it("reads Amenities: lines from Claude OCR transcription", () => {
    const parsed = parseHelloDataAmenitiesFromBlock(
      "East Point Apartments (1.22 mi)\nAmenities: Pool; Gym; Pets allowed\n1 BR $1850 750 $2.47",
    );
    expect(parsed.communityAmenities).toEqual(
      expect.arrayContaining(["Pool", "Fitness center", "Pets allowed"]),
    );
  });
});