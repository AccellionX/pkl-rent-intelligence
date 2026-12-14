import { describe, expect, it } from "vitest";
import { classifyUploadByFilename } from "@/lib/uploads/classify-upload";

describe("classifyUploadByFilename", () => {
  it("maps typical client export names into the five pack slots", () => {
    expect(
      classifyUploadByFilename("20261114-Rentometer-855_Providence.csv")?.slotId,
    ).toBe("rentometer");
    expect(classifyUploadByFilename("06 HelloData report 11-08-2026.pdf")?.sourceType).toBe(
      "hellodata_pdf",
    );
    expect(
      classifyUploadByFilename("03 Zillow listing performance 10-22-2026.xlsx")?.slotId,
    ).toBe("zillow");
    expect(
      classifyUploadByFilename("04 Apartments.com report 10-22-2026.xlsx")?.slotId,
    ).toBe("apartments");
    expect(classifyUploadByFilename("05 RI MLS CMA report 11-01-2026.pdf")?.sourceType).toBe(
      "mls_ri_pdf",
    );
    // Ambiguous client filenames rely on PDF content sniffing (e.g. connectMLS markers).
    expect(classifyUploadByFilename("Report (1).pdf")).toBeNull();
  });

  it("detects CT MLS from connectMLS-style names", () => {
    expect(classifyUploadByFilename("CT connectMLS CMA.pdf")?.sourceType).toBe("mls_ct_pdf");
  });

  it("treats dated address-only PDFs as HelloData candidates (not Rentometer)", () => {
    const hit = classifyUploadByFilename("855 Providence St.-12-13-2026.pdf");
    expect(hit?.slotId).toBe("hellodata");
    expect(hit?.sourceType).toBe("hellodata_pdf");
    expect(hit?.confidence).toBe("medium");
  });
});
