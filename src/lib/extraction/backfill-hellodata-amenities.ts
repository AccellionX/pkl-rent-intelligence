import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { normalizeHelloDataBuildingNameKey } from "./hellodata-pdf";
import type { HelloDataCompBuilding } from "./hellodata-types";

type Client = SupabaseClient<Database>;

function uniqueLabels(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Fill empty amenity arrays on approved HelloData comparable_unit_data rows
 * from a freshly parsed HelloData building list (including amenity matrix).
 *
 * Safe rules:
 * - Only source_type = hellodata
 * - Skip when substantive amenities already exist (staff or source)
 * - Synthetic "... community" management tags alone do not block enrichment
 * - Merges matrix values without removing existing labels
 * - Never changes rent, status, match_tier, DOM, or finalized snapshots
 */
export async function backfillApprovedHelloDataAmenities(opts: {
  supabase: Client;
  organizationId: string;
  propertyId: string;
  buildings: HelloDataCompBuilding[];
}): Promise<{ updated: number; skippedHasAmenities: number; unmatched: number }> {
  const withAmenities = opts.buildings.filter(
    (b) =>
      !b.isSubject &&
      (b.communityAmenities.length > 0 || b.unitAmenities.length > 0),
  );
  if (!withAmenities.length) {
    return { updated: 0, skippedHasAmenities: 0, unmatched: 0 };
  }

  const { data: comps, error: compsError } = await opts.supabase
    .from("comparable_properties")
    .select("id, name")
    .eq("subject_property_id", opts.propertyId)
    .eq("organization_id", opts.organizationId);

  if (compsError || !comps?.length) {
    return { updated: 0, skippedHasAmenities: 0, unmatched: 0 };
  }

  const { data: units, error: unitsError } = await opts.supabase
    .from("comparable_unit_data")
    .select("id, comparable_property_id, community_amenities, unit_amenities")
    .eq("organization_id", opts.organizationId)
    .eq("source_type", "hellodata")
    .eq("status", "approved")
    .in(
      "comparable_property_id",
      comps.map((c) => c.id),
    );

  if (unitsError || !units?.length) {
    return { updated: 0, skippedHasAmenities: 0, unmatched: 0 };
  }

  const nameById = new Map(comps.map((c) => [c.id, c.name ?? ""]));
  let updated = 0;
  let skippedHasAmenities = 0;
  let unmatched = 0;

  for (const unit of units) {
    const existingCommunity = Array.isArray(unit.community_amenities)
      ? unit.community_amenities.map((s) => String(s).trim()).filter(Boolean)
      : [];
    const existingUnit = Array.isArray(unit.unit_amenities)
      ? unit.unit_amenities.map((s) => String(s).trim()).filter(Boolean)
      : [];

    // Synthetic review tags like "Acme community" should not block matrix enrichment.
    const substantiveCommunity = existingCommunity.filter(
      (label) => !/\bcommunity$/i.test(label),
    );
    const hasSubstantiveAmenities =
      substantiveCommunity.length > 0 || existingUnit.length > 0;
    if (hasSubstantiveAmenities) {
      skippedHasAmenities += 1;
      continue;
    }

    const compName = nameById.get(unit.comparable_property_id) ?? "";
    const key = normalizeHelloDataBuildingNameKey(compName);
    const building =
      withAmenities.find(
        (b) => normalizeHelloDataBuildingNameKey(b.name) === key,
      ) ??
      withAmenities.find((b) => {
        const bKey = normalizeHelloDataBuildingNameKey(b.name);
        if (bKey.length < 6 || key.length < 6) return false;
        return bKey.includes(key) || key.includes(bKey);
      });

    if (!building) {
      unmatched += 1;
      continue;
    }

    const communityAmenities = uniqueLabels([
      ...existingCommunity,
      ...building.communityAmenities,
    ]);
    const unitAmenities = uniqueLabels([
      ...existingUnit,
      ...building.unitAmenities,
    ]);
    if (
      communityAmenities.length === existingCommunity.length &&
      unitAmenities.length === existingUnit.length
    ) {
      unmatched += 1;
      continue;
    }

    const { error } = await opts.supabase
      .from("comparable_unit_data")
      .update({
        community_amenities: communityAmenities,
        unit_amenities: unitAmenities,
      })
      .eq("id", unit.id)
      .eq("organization_id", opts.organizationId);

    if (!error) updated += 1;
  }

  return { updated, skippedHasAmenities, unmatched };
}
