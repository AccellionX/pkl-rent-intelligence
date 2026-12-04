import { readFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { persistHelloDataParse } from "../src/lib/extraction/persist-hellodata.ts";
import { persistMlsParse } from "../src/lib/extraction/persist-mls.ts";

const ids = JSON.parse(readFileSync("/tmp/pkl-veterans-ids.json", "utf8"));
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
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const userId = "1e639e76-02df-46dc-a5b0-082876b9f76f";

const hello = new Uint8Array(
  readFileSync(
    "/Users/mushi/Downloads/30 Veterans 1BR report - source files/06 HelloData report 11-08-2026.pdf",
  ),
);
const mls = new Uint8Array(
  readFileSync(
    "/Users/mushi/Downloads/30 Veterans 1BR report - source files/05 RI MLS CMA report 11-01-2026.pdf",
  ),
);

const h = await persistHelloDataParse({
  supabase,
  organizationId: ids.organizationId,
  propertyId: ids.propertyId,
  reportRunId: ids.reportId,
  unitTypeId: ids.unitTypeId,
  filename: "06 HelloData report 11-08-2026.pdf",
  contentType: "application/pdf",
  bytes: hello,
  uploadedBy: userId,
  focusBeds: 1,
});
console.log("hello", {
  extractionCount: h.extractionCount,
  match: h.matchSummary,
  conflicts: h.conflictCount,
});

const m = await persistMlsParse({
  supabase,
  organizationId: ids.organizationId,
  propertyId: ids.propertyId,
  reportRunId: ids.reportId,
  unitTypeId: ids.unitTypeId,
  filename: "05 RI MLS CMA report 11-01-2026.pdf",
  contentType: "application/pdf",
  bytes: mls,
  uploadedBy: userId,
  sourceType: "mls_ri_pdf",
  focusBeds: 1,
});
console.log("mls", {
  extractionCount: m.extractionCount,
  listings: m.listingCount,
  dialect: m.dialect,
  match: m.matchSummary,
});
