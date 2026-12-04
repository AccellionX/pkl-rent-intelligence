import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { persistHelloDataParse } from "../src/lib/extraction/persist-hellodata.ts";
import { persistMlsParse } from "../src/lib/extraction/persist-mls.ts";

const env = Object.fromEntries(
  readFileSync(".env", "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const supabase = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
);
const ids = JSON.parse(readFileSync("/tmp/pkl-veterans-ids.json", "utf8"));

const targets = [
  {
    id: "7e6a7602-0510-482f-a50e-fa4ccc425428",
    kind: "mls",
  },
  {
    id: "d94bf3ad-c2bf-4a78-8b53-9f915187e2f6",
    kind: "hellodata",
  },
];

for (const t of targets) {
  const { data: existing, error } = await supabase
    .from("source_documents")
    .select("*")
    .eq("id", t.id)
    .single();
  if (error) throw error;
  const downloaded = await supabase.storage
    .from(existing.storage_bucket)
    .download(existing.storage_path);
  if (downloaded.error || !downloaded.data) {
    throw downloaded.error || new Error("download failed");
  }
  const buffer = new Uint8Array(await downloaded.data.arrayBuffer());
  console.log("reprocess", existing.original_filename, t.kind);
  if (t.kind === "mls") {
    const result = await persistMlsParse({
      supabase,
      organizationId: existing.organization_id,
      propertyId: existing.property_id,
      reportRunId: existing.report_run_id,
      unitTypeId: existing.unit_type_id,
      filename: existing.original_filename,
      contentType: existing.content_type,
      bytes: buffer,
      uploadedBy: existing.uploaded_by,
      replaceDocumentId: existing.id,
      sourceType: "mls_ri_pdf",
      focusBeds: 1,
    });
    console.log("mls result", {
      documentId: result.documentId,
      listingCount: result.listingCount,
      extractionCount: result.extractionCount,
    });
  } else {
    const result = await persistHelloDataParse({
      supabase,
      organizationId: existing.organization_id,
      propertyId: existing.property_id,
      reportRunId: existing.report_run_id,
      unitTypeId: existing.unit_type_id,
      filename: existing.original_filename,
      contentType: existing.content_type,
      bytes: buffer,
      uploadedBy: existing.uploaded_by,
      replaceDocumentId: existing.id,
      focusBeds: 1,
    });
    console.log("hd result", {
      documentId: result.documentId,
      extractionCount: result.extractionCount,
    });
  }
}

const { data: docs } = await supabase
  .from("source_documents")
  .select("id, original_filename, parse_status, warnings, summary_metrics")
  .eq("property_id", ids.propertyId)
  .in("id", targets.map((t) => t.id));
for (const d of docs || []) {
  console.log("---", d.original_filename, d.parse_status);
  console.log("warnings", JSON.stringify(d.warnings)?.slice(0, 300));
  console.log("summary", JSON.stringify(d.summary_metrics)?.slice(0, 200));
}
