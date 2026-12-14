import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { assembleReportPayload } from "../src/lib/reports/assemble";
import { collectReportPhotosForPdf } from "../src/lib/photos/collect-for-pdf";
import { loadReportPhotosForPdf } from "../src/lib/photos/load-for-pdf";
import { renderReportPdfWithJsPdf } from "../src/lib/pdf/jspdf-renderer";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase env");
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const reportId = "d2f200d8-1dde-4497-86e2-9bbf09ee4c0e";
  const payload = await assembleReportPayload(sb, reportId);
  console.log(
    JSON.stringify(
      {
        property: {
          name: payload.property.name,
          marketingName: payload.property.marketingName,
          addressLine1: payload.property.addressLine1,
          city: payload.property.city,
          postalCode: payload.property.postalCode,
          yearBuilt: payload.property.yearBuilt,
          unitCount: payload.property.unitCount,
          stories: payload.property.stories,
          amenities: payload.property.amenities,
          subjectPhotos: (payload.property.photos ?? []).filter((p) => !p.comparablePropertyId).length,
        },
        stats: {
          blended: payload.pricing.stats.blendedAverageRent,
          psf: payload.pricing.stats.averagePsf,
          range: [payload.pricing.stats.rangeLow, payload.pricing.stats.rangeHigh],
          groups: payload.pricing.stats.eligibleGroupedCount,
        },
        approvedComps: payload.comparables.approvedIncluded.length,
        warnings: payload.quality.warnings,
        sample: payload.comparables.approvedIncluded.slice(0, 3).map((c) => ({
          name: c.name,
          year: c.yearBuilt,
          units: c.totalUnits,
          stories: c.stories,
          psf: c.psf,
          notes: c.notes,
          city: c.city,
        })),
        trenton: payload.comparables.approvedIncluded.find((c) => /16 Trenton/i.test(c.name)),
        waterman446: payload.comparables.approvedIncluded.filter((c) =>
          /446 Waterman/i.test(`${c.name} ${c.addressLine1}`),
        ).map((c) => ({ name: c.name, source: c.sourceType, rent: c.monthlyRent })),
      },
      null,
      2,
    ),
  );

  const photos = collectReportPhotosForPdf(payload);
  const loaded = await loadReportPhotosForPdf(sb, photos);
  console.log("photoUrls", Object.keys(loaded.urls).length, "failed", loaded.failed.length);

  const rendered = await renderReportPdfWithJsPdf({
    payload,
    mode: "draft",
    photoDataUrls: loaded.urls,
  });
  const outDir = resolve("tmp/phase1-audit");
  mkdirSync(outDir, { recursive: true });
  const out = resolve(outDir, "30-veterans-corrected-live-draft.pdf");
  writeFileSync(out, Buffer.from(rendered.bytes));
  console.log("wrote", out, "pages", rendered.pageCount, "bytes", rendered.bytes.byteLength);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
