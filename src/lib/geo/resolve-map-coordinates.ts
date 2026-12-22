import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { normalizeAddress } from "@/lib/extraction/normalize";
import { geocodeAddress, type GeocodeResult } from "./geocode";

type Client = SupabaseClient<Database>;

export type CoordinateProvenance =
  | "saved"
  | "geocode_address"
  | "geocode_name_location"
  | "places_name_location"
  | "unresolved";

export type ResolvedCoordinates = {
  latitude: number | null;
  longitude: number | null;
  provenance: CoordinateProvenance;
  status: "ok" | "uncertain" | "failed";
  reason: string | null;
};

function isValidCoord(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (lat == null || lng == null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

function acceptGeocode(result: GeocodeResult): boolean {
  return (
    result.status === "ok" &&
    isValidCoord(result.latitude, result.longitude)
  );
}

function fullAddress(opts: {
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): string {
  return [opts.line1, opts.city, opts.state, opts.postalCode]
    .filter(Boolean)
    .join(", ")
    .replace(/\s+/g, " ")
    .trim();
}

function getPlacesKey(): string | null {
  const key =
    process.env.GOOGLE_PLACES_API_KEY?.trim() ||
    process.env.GOOGLE_GEOCODING_API_KEY?.trim() ||
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    null;
  return key && key.length > 10 ? key : null;
}

function locationLooksReliable(
  formatted: string | null | undefined,
  city?: string | null,
  state?: string | null,
): boolean {
  const hay = (formatted ?? "").toLowerCase();
  if (!hay) return false;
  if (city && !hay.includes(city.trim().toLowerCase())) return false;
  if (state && !hay.includes(state.trim().toLowerCase())) return false;
  return true;
}

async function lookupPlaceCoordinates(opts: {
  name?: string | null;
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): Promise<ResolvedCoordinates | null> {
  const key = getPlacesKey();
  const query = [opts.name, opts.line1, opts.city, opts.state, opts.postalCode]
    .filter(Boolean)
    .join(", ")
    .trim();
  if (!key || query.length < 8) return null;

  const url = new URL("https://maps.googleapis.com/maps/api/place/findplacefromtext/json");
  url.searchParams.set("input", query);
  url.searchParams.set("inputtype", "textquery");
  url.searchParams.set("fields", "formatted_address,geometry,name,place_id");
  url.searchParams.set("key", key);

  try {
    const res = await fetch(url.toString());
    const payload = (await res.json()) as {
      status?: string;
      candidates?: Array<{
        formatted_address?: string;
        name?: string;
        geometry?: { location?: { lat?: number; lng?: number } };
      }>;
    };
    if (payload.status === "REQUEST_DENIED" || payload.status === "OVER_QUERY_LIMIT") {
      return null;
    }
    const candidates = payload.candidates ?? [];
    if (payload.status !== "OK" || candidates.length === 0) {
      return {
        latitude: null,
        longitude: null,
        provenance: "unresolved",
        status: "failed",
        reason: "Address or coordinates incomplete — not plotted",
      };
    }
    if (candidates.length > 1) {
      return {
        latitude: null,
        longitude: null,
        provenance: "unresolved",
        status: "uncertain",
        reason: "Address match is ambiguous — staff review required before plotting",
      };
    }
    const top = candidates[0]!;
    const lat = top.geometry?.location?.lat ?? null;
    const lng = top.geometry?.location?.lng ?? null;
    if (
      !isValidCoord(lat, lng) ||
      !locationLooksReliable(top.formatted_address, opts.city, opts.state)
    ) {
      return {
        latitude: null,
        longitude: null,
        provenance: "unresolved",
        status: "uncertain",
        reason: "Address match is ambiguous — staff review required before plotting",
      };
    }
    return {
      latitude: lat,
      longitude: lng,
      provenance: "places_name_location",
      status: "ok",
      reason: null,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve map coordinates without fabricating locations.
 * Prefer saved verified coords, then full-address geocode, then name + city/state.
 * Ambiguous / uncertain matches are flagged and not plotted.
 */
export async function resolveMapCoordinates(opts: {
  supabase: Client;
  latitude?: number | null;
  longitude?: number | null;
  name?: string | null;
  line1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
}): Promise<ResolvedCoordinates> {
  if (isValidCoord(opts.latitude, opts.longitude)) {
    return {
      latitude: opts.latitude!,
      longitude: opts.longitude!,
      provenance: "saved",
      status: "ok",
      reason: null,
    };
  }

  const addressGeo = await geocodeAddress({
    supabase: opts.supabase,
    line1: opts.line1,
    city: opts.city,
    state: opts.state,
    postalCode: opts.postalCode,
  });

  if (acceptGeocode(addressGeo)) {
    return {
      latitude: addressGeo.latitude,
      longitude: addressGeo.longitude,
      provenance: "geocode_address",
      status: "ok",
      reason: null,
    };
  }

  const normalized = normalizeAddress(fullAddress(opts));
  let normalizedGeo: GeocodeResult | null = null;
  if (normalized?.raw && normalized.raw !== fullAddress(opts)) {
    normalizedGeo = await geocodeAddress({
      supabase: opts.supabase,
      line1: normalized.line1 ?? opts.line1,
      city: opts.city ?? normalized.city,
      state: opts.state ?? normalized.state,
      postalCode: opts.postalCode ?? normalized.postalCode,
    });
    if (acceptGeocode(normalizedGeo)) {
      return {
        latitude: normalizedGeo.latitude,
        longitude: normalizedGeo.longitude,
        provenance: "geocode_address",
        status: "ok",
        reason: null,
      };
    }
  } else if (normalized?.line1 && normalized.line1 !== opts.line1) {
    normalizedGeo = await geocodeAddress({
      supabase: opts.supabase,
      line1: normalized.line1,
      city: opts.city,
      state: opts.state,
      postalCode: opts.postalCode,
    });
    if (acceptGeocode(normalizedGeo)) {
      return {
        latitude: normalizedGeo.latitude,
        longitude: normalizedGeo.longitude,
        provenance: "geocode_address",
        status: "ok",
        reason: null,
      };
    }
  }

  const name = opts.name?.trim();
  let namedGeo: GeocodeResult | null = null;
  if (name && (opts.city || opts.state || opts.postalCode)) {
    namedGeo = await geocodeAddress({
      supabase: opts.supabase,
      line1: name,
      city: opts.city,
      state: opts.state,
      postalCode: opts.postalCode,
    });
    if (acceptGeocode(namedGeo) && locationLooksReliable(namedGeo.formattedAddress, opts.city, opts.state)) {
      return {
        latitude: namedGeo.latitude,
        longitude: namedGeo.longitude,
        provenance: "geocode_name_location",
        status: "ok",
        reason: null,
      };
    }
  }

  const places = await lookupPlaceCoordinates(opts);
  if (places?.status === "ok") return places;

  const uncertain =
    addressGeo.status === "uncertain" ||
    normalizedGeo?.status === "uncertain" ||
    namedGeo?.status === "uncertain" ||
    places?.status === "uncertain";
  if (uncertain) {
    return {
      latitude: null,
      longitude: null,
      provenance: "unresolved",
      status: "uncertain",
      reason: "Address match is ambiguous — staff review required before plotting",
    };
  }

  return {
    latitude: null,
    longitude: null,
    provenance: "unresolved",
    status: "failed",
    reason:
      addressGeo.message?.trim() ||
      "Address or coordinates incomplete — not plotted",
  };
}
