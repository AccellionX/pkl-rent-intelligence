import type { CanonicalReportPayload } from "@/lib/reports/types";
import type { PdfMode } from "./finalization";
import { buildReportHtml } from "./html-template";

/** Best-effort page count from PDF object stream (Playwright does not return it). */
function countPdfPages(bytes: Uint8Array): number {
  const text = Buffer.from(bytes).toString("latin1");
  const matches = text.match(/\/Type\s*\/Page(?![s\w])/g);
  return matches?.length && matches.length > 0 ? matches.length : -1;
}

/**
 * Playwright HTML→PDF path — closest visual match to the 855 gold sample.
 * Prefer this when Chromium is installed (local / Railway worker).
 * jsPDF remains the serverless fallback.
 */
export async function renderReportPdfWithPlaywright(opts: {
  payload: CanonicalReportPayload;
  mode: PdfMode;
  photoDataUrls?: Record<string, string>;
  /** When true, skip the PDF_RENDERER=playwright env gate (used by auto mode). */
  allowWhenAuto?: boolean;
}): Promise<{ bytes: Uint8Array; pageCount: number; engine: "playwright" }> {
  if (!opts.allowWhenAuto && process.env.PDF_RENDERER !== "playwright") {
    throw new Error("Playwright renderer disabled (set PDF_RENDERER=playwright)");
  }

  // Hide from bundlers so the web service can ship without Chromium.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let playwrightMod: any;
  try {
    const dynamicImport = new Function("m", "return import(m)") as (
      m: string,
    ) => Promise<unknown>;
    playwrightMod = await dynamicImport("playwright");
  } catch (err) {
    // Vitest/CJS sometimes rejects Function-import; fall back to createRequire.
    try {
      const { createRequire } = await import("node:module");
      const { join } = await import("node:path");
      playwrightMod = createRequire(join(process.cwd(), "package.json"))("playwright");
    } catch {
      throw new Error(
        `playwright package is not installed — use jsPDF renderer or a Railway worker (${
          err instanceof Error ? err.message : "import failed"
        })`,
      );
    }
  }

  const html = buildReportHtml({
    payload: opts.payload,
    mode: opts.mode,
    photoDataUrls: opts.photoDataUrls,
  });

  const browser = await playwrightMod.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    // networkidle lets Google Fonts (Source Sans 3) finish loading for print fidelity
    await page.setContent(html, { waitUntil: "networkidle", timeout: 60_000 });
    // Margins + page numbers come from CSS @page in html-template (avoid double footers).
    const pdfBuffer = await page.pdf({
      format: "Letter",
      printBackground: true,
      displayHeaderFooter: false,
      preferCSSPageSize: true,
      margin: { top: "0", bottom: "0", left: "0", right: "0" },
    });
    const bytes = new Uint8Array(pdfBuffer);
    return {
      bytes,
      pageCount: countPdfPages(bytes),
      engine: "playwright",
    };
  } finally {
    await browser.close();
  }
}
