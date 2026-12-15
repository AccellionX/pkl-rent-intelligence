/**
 * Live verification: backfill missing HelloData listing DOM, assemble a report,
 * render PDF, and assert building DOM values appear.
 * Does not mutate finalized snapshots or overwrite non-null DOM.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { extractText, getDocumentProxy } from "unpdf";

function loadEnv() {
  return Object.fromEntries(
    readFileSync(".env", "utf8")
      .split("\n")
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }),
  );
}

const env = loadEnv();
const supabase = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL,
  env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

const {
  parseHelloDataPdfBuffer,
} = await import("../src/lib/extraction/hellodata-pdf.ts");
const {
  backfillApprovedHelloDataDaysOnMarket,
} = await import("../src/lib/extraction/backfill-hellodata-dom.ts");
const { assembleReportPayload } = await import("../src/lib/reports/assemble.ts");
const { renderReportPdfWithJsPdf } = await import("../src/lib/pdf/jspdf-renderer.ts");

mkdirSync("tmp/hellodata-dom", { recursive: true });

// Prefer the latest-test Veterans property if present; else any property with HelloData PDF.
const { data: props } = await supabase
  .from("properties")
  .select("id, name")
  .ilike("name", "%veterans%latest%")
  .order("created_at", { ascending: false })
  .limit(5);

let propertyId = props?.[0]?.id ?? null;
let propertyName = props?.[0]?.name ?? null;

if (!propertyId) {
  const { data: docs } = await supabase
    .from("source_documents")
    .select("property_id, original_filename, created_at")
    .eq("source_type", "hellodata_pdf")
    .order("created_at", { ascending: false })
    .limit(1);
  propertyId = docs?.[0]?.property_id ?? null;
}

if (!propertyId) {
  console.error("No HelloData property found");
  process.exit(2);
}

const { data: property } = await supabase
  .from("properties")
  .select("id, name")
  .eq("id", propertyId)
  .single();
propertyName = property?.name ?? propertyId;
console.log("property", propertyName, propertyId);

const { data: hdDocs } = await supabase
  .from("source_documents")
  .select("*")
  .eq("property_id", propertyId)
  .eq("source_type", "hellodata_pdf")
  .order("created_at", { ascending: false })
  .limit(3);

if (!hdDocs?.length) {
  console.error("No HelloData source documents on property");
  process.exit(2);
}

const doc = hdDocs[0];
console.log("hellodata doc", doc.original_filename, doc.id, doc.parse_status);

const downloaded = await supabase.storage
  .from(doc.storage_bucket)
  .download(doc.storage_path);
if (downloaded.error || !downloaded.data) {
  console.error("download failed", downloaded.error?.message);
  process.exit(1);
}
const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
const parsed = await parseHelloDataPdfBuffer({
  filename: doc.original_filename,
  bytes,
});

const buildingDom = parsed.comparableBuildings
  .filter((b) => b.daysOnMarket != null)
  .map((b) => ({ name: b.name, daysOnMarket: b.daysOnMarket }));
console.log("parsed building DOM", buildingDom);
console.log(
  "market 1BR DOM",
  parsed.marketMetrics.find((m) => m.beds === 1)?.daysOnMarket ?? null,
);

const before = await supabase
  .from("comparable_unit_data")
  .select("id, days_on_market, comparable_property_id, source_type, status")
  .eq("organization_id", doc.organization_id)
  .eq("source_type", "hellodata")
  .eq("status", "approved");

const { data: comps } = await supabase
  .from("comparable_properties")
  .select("id, name")
  .eq("subject_property_id", propertyId);

const compIds = new Set((comps ?? []).map((c) => c.id));
const beforeRows = (before.data ?? []).filter((u) =>
  compIds.has(u.comparable_property_id),
);
console.log(
  "approved hellodata before",
  beforeRows.map((u) => ({
    name: comps.find((c) => c.id === u.comparable_property_id)?.name,
    days_on_market: u.days_on_market,
  })),
);

const backfill = await backfillApprovedHelloDataDaysOnMarket({
  supabase,
  organizationId: doc.organization_id,
  propertyId,
  buildings: parsed.buildings,
});
console.log("backfill", backfill);

const after = await supabase
  .from("comparable_unit_data")
  .select("id, days_on_market, comparable_property_id")
  .eq("organization_id", doc.organization_id)
  .eq("source_type", "hellodata")
  .eq("status", "approved");
const afterRows = (after.data ?? []).filter((u) =>
  compIds.has(u.comparable_property_id),
);
console.log(
  "approved hellodata after",
  afterRows.map((u) => ({
    name: comps.find((c) => c.id === u.comparable_property_id)?.name,
    days_on_market: u.days_on_market,
  })),
);

const { data: reports } = await supabase
  .from("reports")
  .select("id, title, status, unit_type_id")
  .eq("property_id", propertyId)
  .order("created_at", { ascending: false })
  .limit(5);

const report = reports?.[0];
if (!report) {
  console.error("No report run on property — PDF assemble BLOCKED");
  process.exit(3);
}
console.log("report", report.id, report.title, report.status);

const payload = await assembleReportPayload(supabase, report.id);
const helloComps = payload.comparables.approvedIncluded.filter(
  (c) => c.sourceType === "hellodata",
);
console.log(
  "assembled HelloData DOM",
  helloComps.map((c) => ({ name: c.name, daysOnMarket: c.daysOnMarket })),
);

const pdf = await renderReportPdfWithJsPdf({
  payload,
  mode: "draft",
  photoDataUrls: {},
});
const outPath = `tmp/hellodata-dom/live-${propertyId.slice(0, 8)}.pdf`;
writeFileSync(outPath, pdf.bytes);
const proxy = await getDocumentProxy(pdf.bytes.slice());
const { text } = await extractText(proxy, { mergePages: true });
const all = Array.isArray(text) ? text.join("\n") : String(text);
writeFileSync(outPath.replace(/\.pdf$/, ".txt"), all);

const expected = buildingDom.filter((b) =>
  helloComps.some((c) =>
    c.name.toLowerCase().includes(b.name.toLowerCase().slice(0, 8)) ||
    b.name.toLowerCase().includes(c.name.toLowerCase().slice(0, 8)),
  ),
);

let ok = true;
for (const row of expected) {
  const present = all.includes(String(row.daysOnMarket));
  console.log(
    present ? "PDF_HAS_DOM" : "PDF_MISSING_DOM",
    row.name,
    row.daysOnMarket,
  );
  if (!present) ok = false;
}

if (!helloComps.length) {
  console.log("No approved HelloData comps in assembled report — review still needed");
  process.exit(4);
}

if (!expected.length) {
  console.log("Parsed DOM could not be matched to approved comps");
  process.exit(5);
}

console.log(ok ? "VERIFY_PASS" : "VERIFY_FAIL", outPath);
process.exit(ok ? 0 : 1);
