import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { persistHelloDataParse } from "../src/lib/extraction/persist-hellodata.ts";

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
const id = "d94bf3ad-c2bf-4a78-8b53-9f915187e2f6";
const { data: existing, error } = await supabase
  .from("source_documents")
  .select("*")
  .eq("id", id)
  .single();
if (error) throw error;
const downloaded = await supabase.storage
  .from(existing.storage_bucket)
  .download(existing.storage_path);
if (downloaded.error || !downloaded.data) throw downloaded.error;
const buffer = new Uint8Array(await downloaded.data.arrayBuffer());

for (let attempt = 1; attempt <= 3; attempt++) {
  try {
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
    console.log("ok", result);
    const { data } = await supabase
      .from("source_documents")
      .select("id, warnings, summary_metrics, parse_status")
      .eq("id", result.documentId)
      .single();
    console.log(JSON.stringify(data, null, 2));
    process.exit(0);
  } catch (e) {
    console.log("attempt", attempt, e.message);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}
process.exit(1);
