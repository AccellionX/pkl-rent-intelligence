import { readFileSync, writeFileSync } from "fs";
import { createClient } from "@supabase/supabase-js";
import { persistRentometerParse } from "../src/lib/extraction/persist.ts";
import { persistHelloDataParse } from "../src/lib/extraction/persist-hellodata.ts";
import { persistMlsParse } from "../src/lib/extraction/persist-mls.ts";
import {
  persistZillowWeeklyParse,
  persistApartmentsWeeklyParse,
} from "../src/lib/extraction/persist-weekly.ts";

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
const jobs = [];

console.log("1 rentometer...");
{
  const bytes = new Uint8Array(
    readFileSync(
      "/Users/mushi/Downloads/20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv",
    ),
  );
  const r = await persistRentometerParse({
    supabase,
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
    reportRunId: ids.reportId,
    unitTypeId: ids.unitTypeId,
    sourceType: "rentometer_csv",
    filename:
      "20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv",
    contentType: "text/csv",
    bytes,
    uploadedBy: userId,
    subjectAddress: "30 Veterans Memorial Parkway, East Providence, RI 02914",
  });
  jobs.push({
    kind: "rentometer",
    extractionCount: r.extractionCount,
    candidateCount: r.parse.kind === "tabular" ? r.parse.candidateCount : null,
  });
}

console.log("2 hellodata...");
{
  const bytes = new Uint8Array(
    readFileSync(
      "/Users/mushi/Downloads/The Residences at Bold Point-12-03-2026 Hello Data.pdf",
    ),
  );
  const r = await persistHelloDataParse({
    supabase,
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
    reportRunId: ids.reportId,
    unitTypeId: ids.unitTypeId,
    filename: "The Residences at Bold Point-12-03-2026 Hello Data.pdf",
    contentType: "application/pdf",
    bytes,
    uploadedBy: userId,
    focusBeds: 1,
  });
  jobs.push({
    kind: "hellodata",
    extractionCount: r.extractionCount,
    matchSummary: r.matchSummary,
    conflictCount: r.conflictCount,
  });
}

console.log("3 mls...");
{
  const bytes = new Uint8Array(
    readFileSync("/Users/mushi/Downloads/Report6914Dec03-30 vet 1 bed RI MLS.pdf"),
  );
  const r = await persistMlsParse({
    supabase,
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
    reportRunId: ids.reportId,
    unitTypeId: ids.unitTypeId,
    filename: "Report6914Dec03-30 vet 1 bed RI MLS.pdf",
    contentType: "application/pdf",
    bytes,
    uploadedBy: userId,
    sourceType: "mls_ri_pdf",
    focusBeds: 1,
  });
  jobs.push({
    kind: "mls",
    extractionCount: r.extractionCount,
    listingCount: r.listingCount,
    dialect: r.dialect,
    matchSummary: r.matchSummary,
  });
}

console.log("4 zillow...");
{
  const bytes = new Uint8Array(
    readFileSync(
      "/Users/mushi/Downloads/Zillow Listing Performance - As of December 01, 2026.xlsx",
    ),
  );
  const r = await persistZillowWeeklyParse({
    supabase,
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
    reportRunId: ids.reportId,
    filename: "Zillow Listing Performance - As of December 01, 2026.xlsx",
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    bytes,
    uploadedBy: userId,
  });
  jobs.push({
    kind: "zillow",
    snapshots: r.parse.snapshots.length,
    weeklyMetricIds: r.weeklyMetricIds,
    warnings: r.parse.warnings,
    match: r.parse.snapshots[0]?.matchConfidence,
    leads: r.parse.snapshots[0]?.metrics?.totalLeads,
    weekStart: r.parse.snapshots[0]?.weekStart,
    weekEnd: r.parse.snapshots[0]?.weekEnd,
  });
}

console.log("5 apartments...");
{
  const bytes = new Uint8Array(
    readFileSync(
      "/Users/mushi/Downloads/APT.com - Lead Details Report - 30 Veterans .xlsx",
    ),
  );
  const r = await persistApartmentsWeeklyParse({
    supabase,
    organizationId: ids.organizationId,
    propertyId: ids.propertyId,
    reportRunId: ids.reportId,
    filename: "APT.com - Lead Details Report - 30 Veterans .xlsx",
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    bytes,
    uploadedBy: userId,
  });
  jobs.push({
    kind: "apartments",
    weeklyMetricId: r.weeklyMetricId,
    phones: r.parse.phoneCalls,
    emails: r.parse.emails,
    totalLeads: r.parse.totalLeads,
    propertyName: r.parse.propertyNameFromReport,
    weekStart: r.parse.weekStart,
    weekEnd: r.parse.weekEnd,
    warnings: r.parse.warnings.map((w) => w.code),
  });
}

const wm = await supabase
  .from("weekly_metrics")
  .select("id,week_start,week_end,zillow_metrics,apartments_metrics")
  .eq("property_id", ids.propertyId);

const summary = {
  jobs,
  weekly: (wm.data || []).map((w) => ({
    id: w.id,
    week_start: w.week_start,
    week_end: w.week_end,
    zillowLeads: w.zillow_metrics?.metrics?.totalLeads ?? null,
    aptPhones: w.apartments_metrics?.metrics?.phoneCalls ?? null,
    aptEmails: w.apartments_metrics?.metrics?.emails ?? null,
  })),
};
console.log(JSON.stringify(summary, null, 2));
writeFileSync("/tmp/pkl-upload-results.json", JSON.stringify(summary, null, 2));
