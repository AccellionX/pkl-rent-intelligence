import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";
import { geocodeAddress } from "@/lib/geo/geocode";
import { resolveMapCoordinates } from "@/lib/geo/resolve-map-coordinates";

vi.mock("@/lib/geo/geocode", () => ({
  geocodeAddress: vi.fn(),
}));

const geocode = vi.mocked(geocodeAddress);
const supabase = {} as SupabaseClient<Database>;

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("resolveMapCoordinates", () => {
  it("prefers saved verified coordinates and never geocodes", async () => {
    const result = await resolveMapCoordinates({
      supabase,
      latitude: 41.82,
      longitude: -71.41,
      name: "30 Veterans",
      line1: "30 Veterans Memorial Parkway",
      city: "East Providence",
      state: "RI",
    });
    expect(result).toMatchObject({
      latitude: 41.82,
      longitude: -71.41,
      provenance: "saved",
      status: "ok",
    });
    expect(geocode).not.toHaveBeenCalled();
  });

  it("uses a reliable full-address geocode when saved coordinates are missing", async () => {
    geocode.mockResolvedValueOnce({
      status: "ok",
      latitude: 41.813,
      longitude: -71.37,
      formattedAddress: "30 Veterans Memorial Pkwy, East Providence, RI",
      cached: false,
      provider: "google",
    });
    const result = await resolveMapCoordinates({
      supabase,
      line1: "30 Veterans Memorial Parkway",
      city: "East Providence",
      state: "RI",
      postalCode: "02914",
    });
    expect(result.provenance).toBe("geocode_address");
    expect(result.status).toBe("ok");
    expect(result.latitude).toBe(41.813);
  });

  it("flags ambiguous geocodes and does not plot them", async () => {
    geocode.mockResolvedValue({
      status: "uncertain",
      latitude: 41.8,
      longitude: -71.4,
      formattedAddress: "East Providence, RI",
      cached: false,
      provider: "google",
      message: "Geocode result marked uncertain for manual review",
    });
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ status: "ZERO_RESULTS", candidates: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const result = await resolveMapCoordinates({
      supabase,
      name: "Kettle Point",
      line1: "1 Main",
      city: "East Providence",
      state: "RI",
    });
    expect(result.status).toBe("uncertain");
    expect(result.latitude).toBeNull();
    expect(result.longitude).toBeNull();
    expect(result.reason).toMatch(/ambiguous/i);
  });

  it("resolves a reliable Places match after address geocoding fails", async () => {
    geocode.mockResolvedValue({
      status: "failed",
      latitude: null,
      longitude: null,
      formattedAddress: null,
      cached: false,
      provider: "google",
      message: "Geocode status ZERO_RESULTS",
    });
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            status: "OK",
            candidates: [
              {
                name: "The Residences at Bold Point",
                formatted_address: "30 Veterans Memorial Pkwy, East Providence, RI 02914",
                geometry: { location: { lat: 41.8132, lng: -71.3701 } },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    const result = await resolveMapCoordinates({
      supabase,
      name: "The Residences at Bold Point",
      line1: "30 Veterans Memorial Parkway",
      city: "East Providence",
      state: "RI",
      postalCode: "02914",
    });
    expect(result).toMatchObject({
      provenance: "places_name_location",
      status: "ok",
      latitude: 41.8132,
      longitude: -71.3701,
    });
  });

  it("does not fabricate coordinates when lookup fails", async () => {
    geocode.mockResolvedValue({
      status: "failed",
      latitude: null,
      longitude: null,
      formattedAddress: null,
      cached: false,
      provider: "none",
      message: "Address too incomplete to geocode",
    });
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "");
    const result = await resolveMapCoordinates({
      supabase,
      name: "Unknown Court",
    });
    expect(result.status).toBe("failed");
    expect(result.latitude).toBeNull();
    expect(result.longitude).toBeNull();
    expect(result.provenance).toBe("unresolved");
  });
});
