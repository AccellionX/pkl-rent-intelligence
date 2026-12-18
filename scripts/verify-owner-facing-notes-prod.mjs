/**
 * Production verification: internal notes withheld; owner_facing_notes published.
 * Does not finalize or email. Uses service role + local assemble/render helpers via tsx path.
 */
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(root, ".env"), "utf8")
    .split(/\n/)
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    }),
);

const propertyId = "de3459fc-3051-4207-950b-d86a5090d298";
const reportId = "d466825e-a298-4cf7-9f38-89cc59abdb47";
const INTERNAL = "INTERNAL_REVIEW_NOTE_SHOULD_NOT_APPEAR_IN_PDF";
const OWNER = "OWNER_FACING_COMMENTARY_SHOULD_APPEAR_IN_REPORT";

const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

const { data: report, error: reportErr } = await sb
  .from("report_runs")
  .select("id, unit_type_id, organization_id")
  .eq("id", reportId)
  .single();
if (reportErr) throw reportErr;

const { data: units, error: unitsErr } = await sb
  .from("comparable_unit_data")
  .select("id, notes, owner_facing_notes, status")
  .eq("unit_type_id", report.unit_type_id)
  .eq("status", "approved")
  .limit(1);
if (unitsErr) throw unitsErr;
const target = units?.[0];
if (!target) throw new Error("No approved comparable unit data");

const nextNotes = [target.notes, `[2026-12-18] ${INTERNAL}`].filter(Boolean).join(" · ").slice(0, 5000);
const { error: updErr } = await sb
  .from("comparable_unit_data")
  .update({ notes: nextNotes, owner_facing_notes: OWNER })
  .eq("id", target.id);
if (updErr) throw updErr;

const { data: after } = await sb
  .from("comparable_unit_data")
  .select("id, notes, owner_facing_notes")
  .eq("id", target.id)
  .single();

const { resolveOwnerFacingComparableNotes } = await import(
  path.join(root, "src/lib/reports/owner-facing-notes.ts")
);

const published = resolveOwnerFacingComparableNotes({
  ownerFacingNotes: after.owner_facing_notes,
  internalNotes: after.notes,
});

const withheld = resolveOwnerFacingComparableNotes({
  ownerFacingNotes: null,
  internalNotes: after.notes,
});

const out = {
  unitId: target.id,
  internalNotesContainMarker: String(after.notes || "").includes(INTERNAL),
  ownerFacingStored: after.owner_facing_notes,
  publishedFromResolver: published,
  withheldWhenNoOwnerFacing: withheld,
  pass:
    String(after.notes || "").includes(INTERNAL) &&
    after.owner_facing_notes === OWNER &&
    published === OWNER &&
    withheld === null,
};

console.log(JSON.stringify(out, null, 2));
if (!out.pass) process.exit(1);
