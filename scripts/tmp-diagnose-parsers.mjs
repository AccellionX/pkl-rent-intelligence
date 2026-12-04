import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import * as hello from "../src/lib/extraction/hellodata-pdf.ts";
import * as mls from "../src/lib/extraction/mls-detect.ts";

console.log("hello exports", Object.keys(hello));
console.log("mls exports", Object.keys(mls));

const helloBytes = new Uint8Array(
  readFileSync(
    "/Users/mushi/Downloads/The Residences at Bold Point-12-03-2026 Hello Data.pdf",
  ),
);
const mlsBytes = new Uint8Array(
  readFileSync("/Users/mushi/Downloads/Report6914Dec03-30 vet 1 bed RI MLS.pdf"),
);

const parseHello =
  hello.parseHelloDataPdfBuffer ||
  hello.parseHelloDataPdf ||
  hello.default;
const parseMls = mls.parseMlsPdfBuffer || mls.parseMlsPdf || mls.default;

console.log("HELLO...");
const h = await parseHello({ filename: "hello.pdf", bytes: helloBytes });
console.log(
  JSON.stringify(
    {
      comps: h.comps?.length,
      market: h.marketMetrics?.length,
      warnings: h.warnings?.slice(0, 12),
      sampleComp: h.comps?.[0]
        ? {
            name: h.comps[0].name,
            rent: h.comps[0].askingRent ?? h.comps[0].rent,
            beds: h.comps[0].beds,
          }
        : null,
      marketSample: h.marketMetrics?.[0],
    },
    null,
    2,
  ),
);

console.log("MLS...");
const m = await parseMls({
  filename: "mls.pdf",
  bytes: mlsBytes,
  dialectHint: "mls_ri_pdf",
});
console.log(
  JSON.stringify(
    {
      dialect: m.dialect,
      listings: m.listings?.length,
      warnings: m.warnings?.slice(0, 20),
      sample: m.listings?.[0],
    },
    null,
    2,
  ),
);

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
const { data: docs } = await supabase
  .from("source_documents")
  .select(
    "id,original_filename,source_type,parse_status,summary_metrics,warnings,parse_error",
  )
  .eq("property_id", ids.propertyId);
for (const d of docs || []) {
  const { count } = await supabase
    .from("extracted_values")
    .select("id", { count: "exact", head: true })
    .eq("source_document_id", d.id);
  console.log(
    "DOC",
    d.source_type,
    d.parse_status,
    "extracted",
    count,
    "err",
    d.parse_error,
    "summary",
    JSON.stringify(d.summary_metrics)?.slice(0, 250),
  );
  const { data: fields } = await supabase
    .from("extracted_values")
    .select("field_key,review_status")
    .eq("source_document_id", d.id)
    .limit(20);
  console.log(
    "  fields",
    (fields || []).map((f) => f.field_key).join(", "),
  );
}
