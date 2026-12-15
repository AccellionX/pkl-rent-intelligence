import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseHelloDataPdfBuffer } from "@/lib/extraction/hellodata-pdf";

import {
  CLIENT_REL,
  resolveClientPath,
  repoReferenceFile,
} from "../helpers/client-source-paths";

const REAL_855_HD =
  resolveClientPath("PKL_HELLODATA_855_PDF", ...CLIENT_REL.hellodata855Pdf) ?? "";

const REAL_VETS_HD_NOV =
  resolveClientPath("PKL_HELLODATA_VETS_PDF", ...CLIENT_REL.hellodataVeteransPdf) ||
  resolveClientPath("PKL_HELLODATA_VETS_PDF", ...CLIENT_REL.hellodataVeteransNov2026Pdf) ||
  "";

const REAL_VETS_HD_DEC =
  process.env.PKL_HELLODATA_VETS_DEC_PDF?.trim() ||
  repoReferenceFile(...CLIENT_REL.hellodataVeteransDec2026Pdf) ||
  "";

describe("HelloData real PDF regression (local files only)", () => {
  it("parses 855 Providence HelloData when present", async () => {
    if (!existsSync(REAL_855_HD)) {
      console.warn("SKIP: 855 HelloData PDF not found at", REAL_855_HD);
      return;
    }
    const bytes = new Uint8Array(readFileSync(REAL_855_HD));
    const parsed = await parseHelloDataPdfBuffer({
      filename: "855_Providence_St_-11-14-2026.pdf",
      bytes,
    });
    expect(parsed.reportDate).toBe("11/14/2026");
    expect(parsed.subjectName).toMatch(/855 Providence/i);
    expect(parsed.buildings.some((b) => b.isSubject)).toBe(true);
    expect(parsed.comparableBuildings.length).toBe(18);
    expect(parsed.comparableBuildings.every((b) => !b.isSubject)).toBe(true);
    expect(parsed.marketMetrics.some((m) => m.beds === 2 && m.askingRent === 2152)).toBe(
      true,
    );
    const with2br = parsed.comparableBuildings.filter((b) =>
      b.unitTypes.some((u) => u.beds === 2 && u.available && u.rent != null),
    );
    expect(with2br.length).toBe(10);
  });

  it(
    "parses 30 Veterans Nov HelloData when present",
    async () => {
      if (!existsSync(REAL_VETS_HD_NOV) || /12-03-2026|Dec/i.test(REAL_VETS_HD_NOV)) {
        console.warn("SKIP: Veterans Nov HelloData PDF not found at", REAL_VETS_HD_NOV);
        return;
      }
      const bytes = new Uint8Array(readFileSync(REAL_VETS_HD_NOV));
      const parsed = await parseHelloDataPdfBuffer({
        filename: "06 HelloData report 11-08-2026.pdf",
        bytes,
      });
      expect(parsed.reportDate).toBe("11/8/2026");
      expect(parsed.subjectName).toMatch(/Bold Point/i);
      expect(parsed.comparableBuildings).toHaveLength(4);
      const kettle = parsed.comparableBuildings.find((b) => /Kettle Point/i.test(b.name));
      expect(kettle?.unitTypes.find((u) => u.beds === 1)?.rent).toBe(2326);
      // Building DOM from Rents by Unit Type — not market-wide 1BR DOM (48).
      expect(kettle?.daysOnMarket).toBe(83);
      const waterman = parsed.comparableBuildings.find((b) =>
        /Waterman/i.test(b.name),
      );
      expect(waterman?.daysOnMarket).toBe(25);
      const newport = parsed.comparableBuildings.find((b) =>
        /Newport Avenue/i.test(b.name),
      );
      expect(newport?.daysOnMarket).toBe(96);
      const eastPoint = parsed.comparableBuildings.find((b) =>
        /East Point/i.test(b.name),
      );
      expect(eastPoint?.daysOnMarket).toBe(56);
      expect(parsed.marketMetrics.find((m) => m.beds === 1)?.daysOnMarket).toBe(48);
      expect(kettle?.daysOnMarket).not.toBe(
        parsed.marketMetrics.find((m) => m.beds === 1)?.daysOnMarket,
      );
    },
    60_000,
  );

  it(
    "parses Dec 2026 Bold Point HelloData (OCR recovery) when present",
    async () => {
      if (!existsSync(REAL_VETS_HD_DEC)) {
        console.warn("SKIP: Dec Veterans HelloData not found at", REAL_VETS_HD_DEC);
        return;
      }
      if (!process.env.ANTHROPIC_API_KEY?.trim()) {
        console.warn("SKIP: ANTHROPIC_API_KEY required for image-encoded HelloData OCR");
        return;
      }
      const bytes = new Uint8Array(readFileSync(REAL_VETS_HD_DEC));
      const parsed = await parseHelloDataPdfBuffer({
        filename: "The Residences at Bold Point-12-03-2026 Hello Data.pdf",
        bytes,
      });
      expect(parsed.warnings.some((w) => w.code === "ai_text_recovery")).toBe(true);
      expect(parsed.reportDate).toMatch(/12\/0?3\/2026/);
      expect(parsed.subjectName).toMatch(/Bold Point/i);
      expect(parsed.comparableBuildings.length).toBeGreaterThanOrEqual(4);
      const subject = parsed.buildings.find((b) => b.isSubject);
      expect(subject?.yearBuilt).toBe(2021);
      expect(subject?.totalUnits).toBe(34);
      expect(subject?.stories).toBe(3);
      expect(parsed.marketMetrics.find((m) => m.beds === 1)?.daysOnMarket).toBe(58);
      expect(parsed.marketMetrics.find((m) => m.beds === 1)?.askingRent).toBe(2188);
    },
    180_000,
  );
});
