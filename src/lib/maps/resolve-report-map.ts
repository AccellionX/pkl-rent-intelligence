import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { geocodeAddress } from "@/lib/geo/geocode";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import {
  buildStaticComparableMap,
  type MapPointInput,
  type StaticCompMapResult,
} from "./static-comp-map";

type Client = SupabaseClient<Database>;

export type ResolvedReportMap = StaticCompMapResult & {
  /** Coordinates resolved for this render (may include fresh geocodes). */
  subject: { latitude: number | null; longitude: number | null };
  comps: Array<{
    comparablePropertyId: string;
    latitude: number | null;
    longitude: number | null;
  }>;
};

/**
 * Build a static comparable map for a report payload.
 * Geocodes missing coordinates via Google when configured; never fabricates.
 * Does not mutate the immutable snapshot — callers attach map at render time.
 */
export async function resolveComparableMapForPayload(opts: {
  supabase: Client;
  payload: CanonicalReportPayload;
}): Promise<ResolvedReportMap> {
  if (opts.payload.comparableMap?.svg) {
    return {
      svg: opts.payload.comparableMap.svg,
      width: opts.payload.comparableMap.width,
      height: opts.payload.comparableMap.height,
      plotted: [],
      unmapped: opts.payload.comparableMap.unmapped,
      legend: { subject: "Subject Property", comparable: "Approved Comparables" },
      subject: {
        latitude: opts.payload.property.latitude ?? null,
        longitude: opts.payload.property.longitude ?? null,
      },
      comps: opts.payload.comparables.approvedIncluded.map((c) => ({
        comparablePropertyId: c.comparablePropertyId,
        latitude: c.latitude ?? null,
        longitude: c.longitude ?? null,
      })),
    };
  }

  const prop = opts.payload.property;
  let subjectLat = prop.latitude ?? null;
  let subjectLng = prop.longitude ?? null;

  if (subjectLat == null || subjectLng == null) {
    const geo = await geocodeAddress({
      supabase: opts.supabase,
      line1: prop.addressLine1,
      city: prop.city,
      state: prop.state,
      postalCode: prop.postalCode,
    });
    if (geo.status === "ok") {
      subjectLat = geo.latitude;
      subjectLng = geo.longitude;
    }
  }

  const points: MapPointInput[] = [
    {
      id: prop.id,
      label: prop.marketingName || prop.name,
      kind: "subject",
      latitude: subjectLat,
      longitude: subjectLng,
      addressLabel: [prop.addressLine1, prop.city, prop.state, prop.postalCode]
        .filter(Boolean)
        .join(", "),
    },
  ];

  const comps: ResolvedReportMap["comps"] = [];
  for (const c of opts.payload.comparables.approvedIncluded) {
    let lat = c.latitude ?? null;
    let lng = c.longitude ?? null;
    if (lat == null || lng == null) {
      const geo = await geocodeAddress({
        supabase: opts.supabase,
        line1: c.addressLine1,
        city: c.city,
        state: c.state,
        postalCode: c.postalCode,
      });
      if (geo.status === "ok") {
        lat = geo.latitude;
        lng = geo.longitude;
      }
    }
    comps.push({
      comparablePropertyId: c.comparablePropertyId,
      latitude: lat,
      longitude: lng,
    });
    points.push({
      id: c.comparablePropertyId,
      label: c.name,
      kind: "comparable",
      latitude: lat,
      longitude: lng,
      addressLabel: [c.addressLine1, c.city, c.state, c.postalCode]
        .filter(Boolean)
        .join(", "),
    });
  }

  const map = buildStaticComparableMap(points);
  return {
    ...map,
    subject: { latitude: subjectLat, longitude: subjectLng },
    comps,
  };
}

/** Apply resolved map coordinates onto a mutable payload copy used only for rendering. */
export function applyResolvedMapToPayload(
  payload: CanonicalReportPayload,
  map: ResolvedReportMap,
): void {
  payload.comparableMap = {
    svg: map.svg,
    width: map.width,
    height: map.height,
    unmapped: map.unmapped,
  };
  payload.property.latitude = map.subject.latitude;
  payload.property.longitude = map.subject.longitude;
  for (const resolved of map.comps) {
    const comp = payload.comparables.approvedIncluded.find(
      (c) => c.comparablePropertyId === resolved.comparablePropertyId,
    );
    if (comp) {
      comp.latitude = resolved.latitude;
      comp.longitude = resolved.longitude;
    }
  }
}
