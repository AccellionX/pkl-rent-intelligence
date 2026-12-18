#!/usr/bin/env node
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";

// Load env
for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const require = createRequire(import.meta.url);

async function main() {
  // Use vitest/vite-node style via dynamic ts import through npx tsx child is awkward —
  // call SQL update from extracted JSON produced by a prior unit test artifact if needed.
  // Prefer spawning tsx on a .ts helper.
  const { execFileSync } = await import("node:child_process");
  const helper = `
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "fs";
import { parseHelloDataPdfBuffer } from "../src/lib/extraction/hellodata-pdf.ts";
import { backfillApprovedHelloDataAmenities } from "../src/lib/extraction/backfill-hellodata-amenities.ts";

async function run() {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  const { data: prop } = await admin.from("properties").select("id, organization_id, name").eq("name", "30 Veterans").single();
  if (!prop) throw new Error("property missing");
  const { data: comps } = await admin.from("comparable_properties").select("id,name").eq("subject_property_id", prop.id);
  const ids = (comps ?? []).map((c) => c.id);
  const nameById = Object.fromEntries((comps ?? []).map((c) => [c.id, c.name]));
  const { data: before } = await admin.from("comparable_unit_data").select("comparable_property_id, community_amenities, unit_amenities").eq("source_type","hellodata").eq("status","approved").in("comparable_property_id", ids);
  console.log(JSON.stringify({ before: (before ?? []).map((u) => ({ name: nameById[u.comparable_property_id], c: (u.community_amenities||[]).length, u: (u.unit_amenities||[]).length })) }));
  const bytes = new Uint8Array(readFileSync("references/30-veterans/sources/06 HelloData report 11-08-2026.pdf"));
  const parsed = await parseHelloDataPdfBuffer({ filename: "hellodata.pdf", bytes });
  const backfill = await backfillApprovedHelloDataAmenities({ supabase: admin, organizationId: prop.organization_id, propertyId: prop.id, buildings: parsed.buildings });
  const { data: after } = await admin.from("comparable_unit_data").select("comparable_property_id, community_amenities, unit_amenities").eq("source_type","hellodata").eq("status","approved").in("comparable_property_id", ids);
  console.log(JSON.stringify({ backfill, after: (after ?? []).map((u) => ({ name: nameById[u.comparable_property_id], community: u.community_amenities, unit: u.unit_amenities })) }, null, 2));
}
run();
`;
  fs.writeFileSync("tmp/backfill-amenities-helper.ts", helper);
  execFileSync("npx", ["tsx", "tmp/backfill-amenities-helper.ts"], {
    stdio: "inherit",
    env: process.env,
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
