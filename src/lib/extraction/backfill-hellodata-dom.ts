import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { normalizeHelloDataBuildingNameKey } from "./hellodata-pdf";
import type { HelloDataCompBuilding } from "./hellodata-types";

type Client = SupabaseClient<Database>;

/**
 * Fill missing days_on_market on approved HelloData comparable_unit_data rows
 * from a freshly parsed HelloData building list.
 *
 * Safe rules:
 * - Only source_type = hellodata
 * - Only where days_on_market IS NULL (never overwrite staff-entered DOM)
 * - Never changes rent, status, match_tier, amenities, or finalized snapshots
 */
export async function backfillApprovedHelloDataDaysOnMarket(opts: {
  supabase: Client;
  organizationId: string;
  propertyId: string;
  buildings: HelloDataCompBuilding[];
}): Promise<{ updated: number; skippedHasDom: number; unmatched: number }> {
  const withDom = opts.buildings.filter(
    (b) => !b.isSubject && b.daysOnMarket != null,
  );
  if (!withDom.length) {
    return { updated: 0, skippedHasDom: 0, unmatched: 0 };
  }

  const { data: comps, error: compsError } = await opts.supabase
    .from("comparable_properties")
    .select("id, name")
    .eq("subject_property_id", opts.propertyId)
    .eq("organization_id", opts.organizationId);

  if (compsError || !comps?.length) {
    return { updated: 0, skippedHasDom: 0, unmatched: 0 };
  }

  const { data: units, error: unitsError } = await opts.supabase
    .from("comparable_unit_data")
    .select("id, comparable_property_id, days_on_market")
    .eq("organization_id", opts.organizationId)
    .eq("source_type", "hellodata")
    .eq("status", "approved")
    .in(
      "comparable_property_id",
      comps.map((c) => c.id),
    );

  if (unitsError || !units?.length) {
    return { updated: 0, skippedHasDom: 0, unmatched: 0 };
  }

  const nameById = new Map(comps.map((c) => [c.id, c.name ?? ""]));
  let updated = 0;
  let skippedHasDom = 0;
  let unmatched = 0;

  for (const unit of units) {
    if (unit.days_on_market != null) {
      skippedHasDom += 1;
      continue;
    }
    const compName = nameById.get(unit.comparable_property_id) ?? "";
    const key = normalizeHelloDataBuildingNameKey(compName);
    const building =
      withDom.find(
        (b) => normalizeHelloDataBuildingNameKey(b.name) === key,
      ) ??
      withDom.find((b) => {
        const bKey = normalizeHelloDataBuildingNameKey(b.name);
        if (bKey.length < 6 || key.length < 6) return false;
        return bKey.includes(key) || key.includes(bKey);
      });

    if (!building || building.daysOnMarket == null) {
      unmatched += 1;
      continue;
    }

    const { error } = await opts.supabase
      .from("comparable_unit_data")
      .update({ days_on_market: building.daysOnMarket })
      .eq("id", unit.id)
      .eq("organization_id", opts.organizationId)
      .eq("source_type", "hellodata")
      .is("days_on_market", null);

    if (!error) updated += 1;
  }

  return { updated, skippedHasDom, unmatched };
}
