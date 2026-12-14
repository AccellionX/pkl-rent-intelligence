import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync } from "node:fs";
import { assembleReportPayload, ownerFacingComparableNote } from "../src/lib/reports/assemble";
import { evaluatePdfFinalization } from "../src/lib/pdf/finalization";
import { evaluatePayloadReadiness } from "../src/lib/reports/readiness";
import { renderReportPdfWithJsPdf } from "../src/lib/pdf/jspdf-renderer";
import { collectReportPhotosForPdf } from "../src/lib/photos/collect-for-pdf";
import { loadReportPhotosForPdf } from "../src/lib/photos/load-for-pdf";
import { extractText, getDocumentProxy } from "unpdf";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase env");

  const sb = createClient(url, key, { auth: { persistSession: false } });
  const reportId = "d2f200d8-1dde-4497-86e2-9bbf09ee4c0e";
  const propId = "b406ce69-d1ec-4365-baa2-09c5b3e5689e";
  const payload = await assembleReportPayload(sb, reportId);
  const readiness = evaluatePayloadReadiness(payload);
  const finalization = evaluatePdfFinalization(payload);

  const warnings = payload.quality.warnings;
  const { data: conflicts } = await sb
    .from("source_value_conflicts")
    .select(
      "id,status,field_key,left_source,right_source,absolute_delta,comparable_property_id,left_value,right_value",
    )
    .eq("property_id", propId);

  const watermans = payload.comparables.approvedIncluded.filter((c) =>
    /446 Waterman/i.test(`${c.name} ${c.addressLine1}`),
  );

  const checks = {
    placeholderNarrative:
      warnings.some((w) => /placeholder wording/i.test(w)) ||
      readiness.warnings.some((w) => w.key === "placeholder_narrative"),
    distantComps:
      warnings.some((w) => /more than 10 miles/i.test(w)) ||
      readiness.warnings.some((w) => w.key === "distant_comps"),
    suspiciousSqft:
      warnings.some((w) => /unusual square footage/i.test(w)) ||
      readiness.warnings.some((w) => w.key === "suspicious_sqft"),
    waterman: {
      pendingConflicts: (conflicts ?? []).filter((c) => c.status === "pending").length,
      allConflicts: conflicts ?? [],
      approvedBothSources: watermans.map((c) => ({
        source: c.sourceType,
        rent: c.monthlyRent,
        included: c.includedInStats,
      })),
      groupedInStats: payload.pricing.stats.eligibleGroupedCount,
      approvedCount: payload.comparables.approvedIncluded.length,
    },
  };

  console.log(
    JSON.stringify(
      {
        warnings: payload.quality.warnings,
        readinessWarnings: readiness.warnings.map((w) => ({
          key: w.key,
          ack: w.acknowledgeable,
          message: w.message,
        })),
        readinessRequired: readiness.required.map((r) => r.key),
        finalization: {
          ok: finalization.ok,
          blockers: finalization.blockers,
          ackKeys: finalization.acknowledgeableKeys,
        },
        checks,
        bulkAcceptedInAssembledNotes: payload.comparables.approvedIncluded.some((c) =>
          /bulk accepted/i.test(c.notes ?? ""),
        ),
        ownerFacingBulk: ownerFacingComparableNote("Bulk accepted"),
      },
      null,
      2,
    ),
  );

  const photos = collectReportPhotosForPdf(payload);
  const loaded = await loadReportPhotosForPdf(sb, photos);
  const rendered = await renderReportPdfWithJsPdf({
    payload,
    mode: "draft",
    photoDataUrls: loaded.urls,
  });
  mkdirSync("tmp/phase1-audit", { recursive: true });
  writeFileSync(
    "tmp/phase1-audit/30-veterans-readiness-check.pdf",
    Buffer.from(rendered.bytes),
  );
  const pdf = await getDocumentProxy(new Uint8Array(rendered.bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  const joined = Array.isArray(text) ? text.join("\n") : String(text);
  console.log(
    JSON.stringify(
      {
        pages: rendered.pageCount,
        hasBulkAccepted: /Bulk accepted/i.test(joined),
        hasViewsArrowCorrupt: /Views\s*!'/.test(joined),
        hasViewsToLeads: /Views to leads/.test(joined),
        hasBoldPoint: /Bold Point/.test(joined),
        has2021: /2021/.test(joined),
        hasRecommendationAfterSubject:
          joined.indexOf("Subject property") >= 0 &&
          joined.indexOf("Our recommendation") >
            joined.indexOf("Subject property"),
        photoLoadFailed: loaded.failed.length,
        photoUrls: Object.keys(loaded.urls).length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
