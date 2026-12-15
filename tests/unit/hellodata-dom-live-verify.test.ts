import { mkdirSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { backfillApprovedHelloDataDaysOnMarket } from "@/lib/extraction/backfill-hellodata-dom";
import { parseHelloDataPdfBuffer } from "@/lib/extraction/hellodata-pdf";
import { renderReportPdfWithJsPdf } from "@/lib/pdf/jspdf-renderer";
import { assembleReportPayload } from "@/lib/reports/assemble";

const enabled = process.env.LIVE_HELLODATA_DOM_VERIFY === "1";

describe.runIf(enabled)("live HelloData DOM backfill + PDF", () => {
  it(
    "backfills null HelloData DOM and shows values in assembled PDF",
    async () => {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
      expect(url && key).toBeTruthy();

      const supabase = createClient(url!, key!, {
        auth: { persistSession: false },
      });
      mkdirSync("tmp/hellodata-dom", { recursive: true });

      const { data: props } = await supabase
        .from("properties")
        .select("id, name")
        .ilike("name", "%veterans%latest%")
        .order("created_at", { ascending: false })
        .limit(5);

      let propertyId = props?.[0]?.id ?? null;
      if (!propertyId) {
        const { data: docs } = await supabase
          .from("source_documents")
          .select("property_id")
          .eq("source_type", "hellodata_pdf")
          .order("created_at", { ascending: false })
          .limit(1);
        propertyId = docs?.[0]?.property_id ?? null;
      }
      expect(propertyId).toBeTruthy();

      const { data: hdDocs } = await supabase
        .from("source_documents")
        .select("*")
        .eq("property_id", propertyId!)
        .eq("source_type", "hellodata_pdf")
        .order("created_at", { ascending: false })
        .limit(1);
      expect(hdDocs?.length).toBeGreaterThan(0);
      const doc = hdDocs![0]!;

      const downloaded = await supabase.storage
        .from(doc.storage_bucket)
        .download(doc.storage_path);
      expect(downloaded.error).toBeFalsy();
      const bytes = new Uint8Array(await downloaded.data!.arrayBuffer());
      const parsed = await parseHelloDataPdfBuffer({
        filename: doc.original_filename,
        bytes,
      });

      const buildingDom = parsed.comparableBuildings.filter(
        (b) => b.daysOnMarket != null,
      );
      expect(buildingDom.length).toBeGreaterThan(0);

      const backfill = await backfillApprovedHelloDataDaysOnMarket({
        supabase,
        organizationId: doc.organization_id,
        propertyId: propertyId!,
        buildings: parsed.buildings,
      });
      writeFileSync(
        "tmp/hellodata-dom/live-backfill.json",
        JSON.stringify(
          {
            propertyId,
            filename: doc.original_filename,
            buildingDom: buildingDom.map((b) => ({
              name: b.name,
              daysOnMarket: b.daysOnMarket,
            })),
            marketDom: parsed.marketMetrics.find((m) => m.beds === 1)?.daysOnMarket,
            backfill,
          },
          null,
          2,
        ),
      );

      const { data: reports } = await supabase
        .from("report_runs")
        .select("id, title, status")
        .eq("property_id", propertyId!)
        .order("created_at", { ascending: false })
        .limit(1);
      expect(reports?.length ?? 0).toBeGreaterThan(0);

      const payload = await assembleReportPayload(supabase, reports![0]!.id);
      const helloComps = payload.comparables.approvedIncluded.filter(
        (c) => c.sourceType === "hellodata",
      );
      expect(helloComps.length).toBeGreaterThan(0);
      expect(helloComps.some((c) => c.daysOnMarket != null)).toBe(true);

      const pdf = await renderReportPdfWithJsPdf({
        payload,
        mode: "draft",
        photoDataUrls: {},
      });
      const outPdf = `tmp/hellodata-dom/live-${propertyId!.slice(0, 8)}.pdf`;
      writeFileSync(outPdf, pdf.bytes);
      const proxy = await getDocumentProxy(pdf.bytes.slice());
      const { text } = await extractText(proxy, { mergePages: true });
      const all = Array.isArray(text) ? text.join("\n") : String(text);
      writeFileSync(outPdf.replace(/\.pdf$/, ".txt"), all);

      for (const comp of helloComps) {
        if (comp.daysOnMarket == null) continue;
        expect(all).toContain(String(comp.daysOnMarket));
      }
    },
    180_000,
  );
});
