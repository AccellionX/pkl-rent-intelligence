import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractHelloDataAmenityMatricesFromPdf,
  normalizeAmenityMatrixLabel,
} from "@/lib/extraction/hellodata-amenity-matrix";
import { parseHelloDataPdfBuffer } from "@/lib/extraction/hellodata-pdf";

const SAMPLE = resolve(
  process.cwd(),
  "references/30-veterans/sources/06 HelloData report 11-08-2026.pdf",
);

describe("hellodata amenity matrix", () => {
  it("normalizes matrix column labels", () => {
    expect(normalizeAmenityMatrixLabel("Fitness Center")).toBe("Fitness center");
    expect(normalizeAmenityMatrixLabel("Swimming Pool")).toBe("Pool");
    expect(normalizeAmenityMatrixLabel("Washer Dryer In Unit")).toBe(
      "In-unit washer/dryer",
    );
    expect(normalizeAmenityMatrixLabel("Club House Party Room")).toBe(
      "Clubhouse / party room",
    );
  });

  it.skipIf(!existsSync(SAMPLE))(
    "extracts building and unit amenities from the 30 Veterans HelloData PDF",
    async () => {
      const bytes = new Uint8Array(readFileSync(SAMPLE));
      const matrix = await extractHelloDataAmenityMatricesFromPdf(bytes);

      const kettle = matrix.byBuildingName["Kettle Point"];
      expect(kettle).toBeTruthy();
      expect(kettle!.communityAmenities).toEqual(
        expect.arrayContaining([
          "Elevator",
          "Fitness center",
          "Pets allowed",
          "Pool",
        ]),
      );
      expect(kettle!.unitAmenities).toEqual(
        expect.arrayContaining([
          "Dishwasher",
          "In-unit washer/dryer",
          "Private outdoor space",
        ]),
      );

      const waterman = matrix.byBuildingName["135 - 153 Waterman Avenue"];
      expect(waterman).toBeTruthy();
      expect(waterman!.communityAmenities).toEqual(
        expect.arrayContaining(["Fitness center", "Pets allowed"]),
      );
      expect(waterman!.communityAmenities).not.toContain("Pool");

      const bold = matrix.byBuildingName["The Residences at Bold Point"];
      expect(bold).toBeTruthy();
      expect(bold!.communityAmenities).toEqual(
        expect.arrayContaining(["Pets allowed", "Pool"]),
      );
      expect(bold!.unitAmenities).toEqual(
        expect.arrayContaining(["Central air", "In-unit washer/dryer"]),
      );
    },
  );

  it.skipIf(!existsSync(SAMPLE))(
    "merges amenity matrix into parseHelloDataPdfBuffer buildings",
    async () => {
      const bytes = new Uint8Array(readFileSync(SAMPLE));
      const parsed = await parseHelloDataPdfBuffer({
        filename: "06 HelloData report 11-08-2026.pdf",
        bytes,
      });
      const kettle = parsed.buildings.find((b) => /kettle point/i.test(b.name));
      expect(kettle).toBeTruthy();
      expect(kettle!.communityAmenities.length).toBeGreaterThan(0);
      expect(kettle!.unitAmenities.length).toBeGreaterThan(0);
      expect(kettle!.communityAmenities).toEqual(
        expect.arrayContaining(["Fitness center", "Pool"]),
      );
    },
  );
});
