import { describe, expect, it } from "vitest";
import { parseHelloDataPdfText } from "@/lib/extraction/hellodata-pdf";

describe("HelloData OCR labeled building stats", () => {
  it("reads Year Built / # Units / Stories / Amenities from labeled OCR cards", () => {
    const text = `
Executive Summary
The Residences at Bold Point
30 Veterans Memorial Parkway
Report Date: 12/03/2026

Rent Comps
Benchmark your property against nearby comps.
The Residences at Bold Point
30 Veterans Memorial Parkway
East Providence, RI 02914
Top Off Realty
Year Built 2021
# Units 34
Stories 3
Amenities: In-unit washer/dryer; Parking; Pet-friendly
Studio
1 BR $2119 822 $2.58
2 BR $2592 875 $2.96
3 BR
Kettle Point (1.49 mi)
12 Captain John Jacobs Road
East Providence, RI 02915
A.R. Building Company
Similarity 40%
Year Built 2018
# Units 228
Stories 4
Amenities: Pool; Fitness center; In-unit washer/dryer
Studio
1 BR $2334 699 $3.34
2 BR $3099 1123 $2.76
3 BR
`.trim();

    const parsed = parseHelloDataPdfText(text);
    expect(parsed.reportDate).toBe("12/03/2026");
    expect(parsed.subjectName).toMatch(/Bold Point/i);

    const subject = parsed.buildings.find((b) => b.isSubject);
    expect(subject?.yearBuilt).toBe(2021);
    expect(subject?.totalUnits).toBe(34);
    expect(subject?.stories).toBe(3);
    expect(subject?.unitAmenities.join(" ")).toMatch(/washer/i);
    expect(subject?.communityAmenities.join(" ")).toMatch(/Parking|Pet/i);

    const kettle = parsed.comparableBuildings.find((b) => /Kettle Point/i.test(b.name));
    expect(kettle?.yearBuilt).toBe(2018);
    expect(kettle?.totalUnits).toBe(228);
    expect(kettle?.stories).toBe(4);
    expect(kettle?.communityAmenities.join(" ")).toMatch(/Pool|Fitness/i);
  });
});
