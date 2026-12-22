import { describe, expect, it, vi, afterEach } from "vitest";
import sharp from "sharp";
import {
  fetchGoogleRoadmapStaticMap,
  hasGoogleStaticMapsKeyConfigured,
  staticMapMarkerLabel,
  staticMapBytesToDataUrl,
} from "@/lib/maps/google-static-map";

async function roadmapPng(): Promise<Uint8Array> {
  const buf = await sharp({
    create: { width: 1280, height: 840, channels: 3, background: "#e8eef3" },
  })
    .png()
    .toBuffer();
  return new Uint8Array(buf);
}

const PNG_1X1 = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("google static map helpers", () => {
  it("labels markers 1-9 then A+", () => {
    expect(staticMapMarkerLabel(1)).toBe("1");
    expect(staticMapMarkerLabel(9)).toBe("9");
    expect(staticMapMarkerLabel(10)).toBe("A");
    expect(staticMapMarkerLabel(11)).toBe("B");
  });

  it("builds a data URL from png bytes", () => {
    const url = staticMapBytesToDataUrl(PNG_1X1, "image/png");
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("returns no_key when Maps Static key is missing", async () => {
    vi.stubEnv("GOOGLE_MAPS_STATIC_API_KEY", "");
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "");
    vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
    expect(hasGoogleStaticMapsKeyConfigured()).toBe(false);
    const result = await fetchGoogleRoadmapStaticMap([
      { id: "s", kind: "subject", latitude: 41.82, longitude: -71.37 },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("no_key");
  });

  it("returns no_points when coordinates are missing/invalid", async () => {
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    const result = await fetchGoogleRoadmapStaticMap([
      { id: "s", kind: "subject", latitude: 0, longitude: 0 },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("no_points");
  });

  it("returns api_disabled when Google says the API is not activated", async () => {
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("This API is not activated on your API project.", {
          status: 403,
          headers: { "content-type": "text/plain" },
        }),
      ),
    );
    const result = await fetchGoogleRoadmapStaticMap([
      { id: "s", kind: "subject", latitude: 41.82, longitude: -71.37 },
      {
        id: "c1",
        kind: "comparable",
        latitude: 41.83,
        longitude: -71.36,
        markerNumber: 1,
      },
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("api_disabled");
  });

  it("returns roadmap png bytes on success", async () => {
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(Buffer.from(await roadmapPng()), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      ),
    );
    const result = await fetchGoogleRoadmapStaticMap([
      { id: "s", kind: "subject", latitude: 41.82, longitude: -71.37 },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.maptype).toBe("roadmap");
      expect(result.attribution).toMatch(/Google/i);
      expect(result.bytes.length).toBeGreaterThan(8);
      expect(result.contentType).toBe("image/png");
    }
  });

  it("requests roadmap maptype and overlays table marker numbers", async () => {
    vi.stubEnv("GOOGLE_GEOCODING_API_KEY", "test-key-abcdefghij");
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("maptype=roadmap");
      expect(url).not.toContain("maptype=hybrid");
      expect(url).not.toContain("maptype=satellite");
      expect(url).toContain("scale=2");
      expect(url).toContain("center=");
      expect(url).toContain("zoom=");
      expect(url).not.toMatch(/label%3AA|label:A/);
      return new Response(Buffer.from(await roadmapPng()), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchGoogleRoadmapStaticMap([
      { id: "s", kind: "subject", latitude: 41.82, longitude: -71.37 },
      {
        id: "c1",
        kind: "comparable",
        latitude: 41.83,
        longitude: -71.36,
        markerNumber: 1,
      },
      {
        id: "c10",
        kind: "comparable",
        latitude: 41.84,
        longitude: -71.35,
        markerNumber: 10,
      },
    ]);
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    if (result.ok) {
      expect(result.bytes.length).toBeGreaterThan(100);
      expect(result.contentType).toBe("image/png");
    }
  });
});
