import { describe, expect, it } from "vitest";
import {
  DOCUMENT_SLOTS,
  defaultMlsDialectForState,
  mlsDialectOptionsForState,
  mlsSlotLabelForState,
  resolveSourceTypeForSlot,
  slotIdForSourceType,
  summarizeSlotUploads,
} from "@/lib/uploads/document-slots";

describe("document slots", () => {
  it("defines five weekly document slots matching the client pack", () => {
    expect(DOCUMENT_SLOTS).toHaveLength(5);
    expect(DOCUMENT_SLOTS.map((s) => s.id)).toEqual([
      "rentometer",
      "hellodata",
      "mls",
      "zillow",
      "apartments",
    ]);
  });

  it("maps Rentometer files by extension", () => {
    expect(resolveSourceTypeForSlot("rentometer", "comps.csv")).toBe("rentometer_csv");
    expect(resolveSourceTypeForSlot("rentometer", "comps.XLSX")).toBe("rentometer_xlsx");
    expect(resolveSourceTypeForSlot("rentometer", "comps.pdf")).toBe("rentometer_pdf");
  });

  it("keeps fixed source types for non-Rentometer slots", () => {
    expect(resolveSourceTypeForSlot("hellodata", "market.pdf")).toBe("hellodata_pdf");
    expect(resolveSourceTypeForSlot("zillow", "leads.xlsx")).toBe("zillow_xlsx");
    expect(resolveSourceTypeForSlot("mls", "cma.pdf", { mlsDialect: "mls_ct_pdf" })).toBe(
      "mls_ct_pdf",
    );
    expect(resolveSourceTypeForSlot("mls", "cma.pdf")).toBe("mls_ri_pdf");
  });

  it("maps source types back to slot ids", () => {
    expect(slotIdForSourceType("mls_ri_pdf")).toBe("mls");
    expect(slotIdForSourceType("mls_ct_pdf")).toBe("mls");
    expect(slotIdForSourceType("rentometer_xlsx")).toBe("rentometer");
    expect(slotIdForSourceType("unknown")).toBeNull();
  });

  it("offers one MLS dialect per property state", () => {
    expect(mlsDialectOptionsForState("RI").map((o) => o.value)).toEqual(["mls_ri_pdf"]);
    expect(mlsDialectOptionsForState("CT").map((o) => o.value)).toEqual(["mls_ct_pdf"]);
    expect(defaultMlsDialectForState("RI")).toBe("mls_ri_pdf");
    expect(defaultMlsDialectForState("CT")).toBe("mls_ct_pdf");
    expect(mlsDialectOptionsForState("MA").length).toBeGreaterThan(1);
    expect(mlsSlotLabelForState("RI")).toBe("RI State-Wide MLS");
    expect(mlsSlotLabelForState("CT")).toBe("CT connectMLS");
    expect(mlsSlotLabelForState(null)).toBe("MLS");
  });

  it("marks slots uploaded from the latest matching document", () => {
    const summary = summarizeSlotUploads({
      reportRunId: "report-1",
      documents: [
        {
          id: "d1",
          originalFilename: "rent.csv",
          sourceType: "rentometer_csv",
          parseStatus: "parsed",
          reportRunId: "report-1",
          uploadedAt: "2026-01-02T00:00:00.000Z",
        },
        {
          id: "d2",
          originalFilename: "old-hello.pdf",
          sourceType: "hellodata_pdf",
          parseStatus: "parsed",
          reportRunId: null,
          uploadedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          id: "d3",
          originalFilename: "bad-zillow.xlsx",
          sourceType: "zillow_xlsx",
          parseStatus: "failed",
          reportRunId: "report-1",
          uploadedAt: "2026-01-03T00:00:00.000Z",
        },
        {
          id: "d4",
          originalFilename: "ct-mls.pdf",
          sourceType: "mls_ct_pdf",
          parseStatus: "needs_review",
          reportRunId: "report-1",
          uploadedAt: "2026-01-04T00:00:00.000Z",
        },
      ],
    });

    const byId = Object.fromEntries(summary.map((s) => [s.slotId, s]));
    expect(byId.rentometer?.uploaded).toBe(true);
    expect(byId.rentometer?.document?.id).toBe("d1");
    expect(byId.hellodata?.uploaded).toBe(true);
    expect(byId.hellodata?.document?.id).toBe("d2");
    expect(byId.zillow?.uploaded).toBe(false);
    expect(byId.zillow?.failed).toBe(true);
    expect(byId.mls?.uploaded).toBe(true);
    expect(byId.mls?.document?.id).toBe("d4");
    expect(byId.apartments?.uploaded).toBe(false);
  });

  it("prefers report-scoped docs over other reports when report is active", () => {
    const summary = summarizeSlotUploads({
      reportRunId: "report-1",
      documents: [
        {
          id: "other",
          originalFilename: "other-period.xlsx",
          sourceType: "apartments_xlsx",
          parseStatus: "parsed",
          reportRunId: "report-2",
          uploadedAt: "2026-02-01T00:00:00.000Z",
        },
        {
          id: "mine",
          originalFilename: "this-period.xlsx",
          sourceType: "apartments_xlsx",
          parseStatus: "parsed",
          reportRunId: "report-1",
          uploadedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    expect(summary.find((s) => s.slotId === "apartments")?.document?.id).toBe("mine");
  });
});
