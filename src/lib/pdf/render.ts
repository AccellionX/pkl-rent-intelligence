import type { CanonicalReportPayload } from "@/lib/reports/types";
import { assertNoClientProspectPii } from "@/lib/privacy/client-report-payload";
import { assertCanRenderPdf, type PdfMode } from "./finalization";
import { renderReportPdfWithJsPdf } from "./jspdf-renderer";
import { buildReportHtml } from "./html-template";

export type RenderedReportPdf = {
  bytes: Uint8Array;
  pageCount: number;
  engine: "jspdf" | "playwright";
  mode: PdfMode;
  htmlPreview: string;
};

function rendererMode(): "jspdf" | "playwright" | "auto" {
  const raw = (process.env.PDF_RENDERER ?? "auto").trim().toLowerCase();
  if (raw === "playwright" || raw === "jspdf" || raw === "auto") return raw;
  return "auto";
}

/**
 * Render a branded PDF from the canonical assembly payload.
 * Default: auto — Playwright HTML twin when Chromium is available, else jsPDF.
 * Set PDF_RENDERER=playwright|jspdf to force one engine.
 */
export async function renderCanonicalReportPdf(opts: {
  payload: CanonicalReportPayload;
  mode: PdfMode;
  photoDataUrls?: Record<string, string>;
  /** Staff acknowledgments for warn-only readiness items (e.g. missing_weekly). */
  acknowledgedWarningKeys?: string[];
}): Promise<RenderedReportPdf> {
  assertNoClientProspectPii(opts.payload);
  assertCanRenderPdf(opts.payload, opts.mode, opts.acknowledgedWarningKeys ?? []);

  const htmlPreview = buildReportHtml({
    payload: opts.payload,
    mode: opts.mode,
    photoDataUrls: opts.photoDataUrls,
  });

  const mode = rendererMode();
  const tryPlaywright = mode === "playwright" || mode === "auto";

  if (tryPlaywright) {
    try {
      const { renderReportPdfWithPlaywright } = await import("./playwright-renderer");
      const result = await renderReportPdfWithPlaywright({
        payload: opts.payload,
        mode: opts.mode,
        photoDataUrls: opts.photoDataUrls,
        allowWhenAuto: mode === "auto",
      });
      return {
        bytes: result.bytes,
        pageCount: result.pageCount,
        engine: "playwright",
        mode: opts.mode,
        htmlPreview,
      };
    } catch (err) {
      if (mode === "playwright") throw err;
      // auto: fall through to jsPDF
    }
  }

  const result = renderReportPdfWithJsPdf({
    payload: opts.payload,
    mode: opts.mode,
    photoDataUrls: opts.photoDataUrls,
  });
  return {
    bytes: result.bytes,
    pageCount: result.pageCount,
    engine: "jspdf",
    mode: opts.mode,
    htmlPreview,
  };
}
