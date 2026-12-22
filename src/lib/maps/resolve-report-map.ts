import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { resolveMapCoordinates } from "@/lib/geo/resolve-map-coordinates";
import { sortComparablesByTier } from "@/lib/reports/comparable-tiers";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import {
  fetchGoogleRoadmapStaticMap,
  staticMapBytesToDataUrl,
  type StaticMapPoint,
} from "./google-static-map";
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
    markerNumber: number | null;
  }>;
  rasterDataUrl: string | null;
  rasterContentType: "image/png" | "image/jpeg" | null;
  attribution: string | null;
  unavailableReason: string | null;
  lookups: NonNullable<CanonicalReportPayload["comparableMap"]>["lookups"];
};

/**
 * Build a comparable map for a report payload.
 * Prefers Google Maps Static API roadmap imagery when configured.
 * Geocodes missing coordinates via Google when configured; never fabricates.
 * Does not mutate the immutable snapshot — callers attach map at render time.
 */
export async function resolveComparableMapForPayload(opts: {
  supabase: Client;
  payload: CanonicalReportPayload;
}): Promise<ResolvedReportMap> {
  // Reuse a successful roadmap raster within the same render only.
  // Do not short-circuit on unavailableReason — allow retry after API enablement.
  if (opts.payload.comparableMap?.rasterDataUrl) {
    const existing = opts.payload.comparableMap;
    return {
      svg: existing.svg,
      width: existing.width,
      height: existing.height,
      plotted: [],
      unmapped: existing.unmapped,
      legend: { subject: "Subject Property", comparable: "Approved Comparables" },
      subject: {
        latitude: opts.payload.property.latitude ?? null,
        longitude: opts.payload.property.longitude ?? null,
      },
      comps: sortComparablesByTier(opts.payload.comparables.approvedIncluded).map((c, i) => ({
        comparablePropertyId: c.comparablePropertyId,
        latitude: c.latitude ?? null,
        longitude: c.longitude ?? null,
        markerNumber: i + 1,
      })),
      rasterDataUrl: existing.rasterDataUrl ?? null,
      rasterContentType: existing.rasterContentType ?? null,
      attribution: existing.attribution ?? null,
      unavailableReason: existing.unavailableReason ?? null,
      lookups: existing.lookups,
    };
  }

  const prop = opts.payload.property;
  const subjectGeo = await resolveMapCoordinates({
    supabase: opts.supabase,
    latitude: prop.latitude,
    longitude: prop.longitude,
    name: prop.marketingName || prop.name,
    line1: prop.addressLine1,
    city: prop.city,
    state: prop.state,
    postalCode: prop.postalCode,
  });
  const subjectLat = subjectGeo.latitude;
  const subjectLng = subjectGeo.longitude;

  const lookups: NonNullable<ResolvedReportMap["lookups"]> = [
    {
      id: prop.id,
      label: prop.marketingName || prop.name,
      kind: "subject",
      provenance: subjectGeo.provenance,
      status: subjectGeo.status,
      reason: subjectGeo.reason,
    },
  ];

  const points: MapPointInput[] = [
    {
      id: prop.id,
      label: prop.marketingName || prop.name,
      kind: "subject",
      latitude: subjectLat,
      longitude: subjectLng,
      unmappedReason: subjectGeo.reason,
      addressLabel: [prop.addressLine1, prop.city, prop.state, prop.postalCode]
        .filter(Boolean)
        .join(", "),
    },
  ];

  const comps: ResolvedReportMap["comps"] = [];
  let markerNumber = 0;
  for (const c of sortComparablesByTier(opts.payload.comparables.approvedIncluded)) {
    const geo = await resolveMapCoordinates({
      supabase: opts.supabase,
      latitude: c.latitude,
      longitude: c.longitude,
      name: c.name,
      line1: c.addressLine1,
      city: c.city,
      state: c.state,
      postalCode: c.postalCode,
    });
    const lat = geo.latitude;
    const lng = geo.longitude;
    markerNumber += 1;
    lookups.push({
      id: c.comparablePropertyId,
      label: c.name,
      kind: "comparable",
      provenance: geo.provenance,
      status: geo.status,
      reason: geo.reason,
    });
    comps.push({
      comparablePropertyId: c.comparablePropertyId,
      latitude: lat,
      longitude: lng,
      markerNumber,
    });
    points.push({
      id: c.comparablePropertyId,
      label: c.name,
      kind: "comparable",
      latitude: lat,
      longitude: lng,
      markerNumber,
      unmappedReason: geo.reason,
      addressLabel: [c.addressLine1, c.city, c.state, c.postalCode]
        .filter(Boolean)
        .join(", "),
    });
  }

  const map = buildStaticComparableMap(points);

  const staticPoints: StaticMapPoint[] = [];
  if (subjectLat != null && subjectLng != null) {
    staticPoints.push({
      id: prop.id,
      kind: "subject",
      latitude: subjectLat,
      longitude: subjectLng,
    });
  }
  for (const c of comps) {
    if (c.latitude == null || c.longitude == null) continue;
    staticPoints.push({
      id: c.comparablePropertyId,
      kind: "comparable",
      latitude: c.latitude,
      longitude: c.longitude,
      markerNumber: c.markerNumber ?? undefined,
    });
  }

  let rasterDataUrl: string | null = null;
  let rasterContentType: "image/png" | "image/jpeg" | null = null;
  let attribution: string | null = null;
  let unavailableReason: string | null = null;

  const roadmap = await fetchGoogleRoadmapStaticMap(staticPoints);
  if (roadmap.ok) {
    rasterDataUrl = staticMapBytesToDataUrl(roadmap.bytes, roadmap.contentType);
    rasterContentType = roadmap.contentType;
    attribution = roadmap.attribution;
  } else {
    unavailableReason = roadmap.reason;
  }

  return {
    ...map,
    subject: { latitude: subjectLat, longitude: subjectLng },
    comps,
    rasterDataUrl,
    rasterContentType,
    attribution,
    unavailableReason,
    lookups,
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
    rasterDataUrl: map.rasterDataUrl,
    rasterContentType: map.rasterContentType,
    attribution: map.attribution,
    unavailableReason: map.unavailableReason,
    lookups: map.lookups,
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
