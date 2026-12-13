import { describe, expect, it } from "vitest";
import { renderPdfFilename } from "@/lib/pdf/filename-template";

describe("PDF filename template", () => {
  it("renders custom tokens", () => {
    const name = renderPdfFilename("{property}_{unitType}_{periodEnd}_v{version}", {
      propertyName: "855 Providence Street",
      unitTypeLabel: "2 Bedroom",
      periodStart: "2026-11-03",
      periodEnd: "2026-11-10",
      version: 2,
      reportId: "abc-123-def",
      mode: "final",
    });
    expect(name).toMatch(/855 Providence Street/);
    expect(name).toMatch(/2 Bedroom/);
    expect(name).toMatch(/2026-11-10/);
    expect(name).toMatch(/v2\.pdf$/);
  });
});