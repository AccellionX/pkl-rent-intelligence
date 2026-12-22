import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  buildMarkerOverlaySvg,
  fitStaticMapViewport,
  overlayNumberedMapMarkers,
  projectToImagePixel,
} from "@/lib/maps/overlay-map-markers";

async function pngRaster(width: number, height: number): Promise<Uint8Array> {
  const buf = await sharp({
    create: { width, height, channels: 3, background: "#d9e2ea" },
  })
    .png()
    .toBuffer();
  return new Uint8Array(buf);
}

describe("roadmap marker overlay", () => {
  const points = [
    { latitude: 41.813, longitude: -71.37, kind: "subject" as const },
    { latitude: 41.82, longitude: -71.36, kind: "comparable" as const, markerNumber: 1 },
    { latitude: 41.73, longitude: -71.45, kind: "comparable" as const, markerNumber: 10 },
    { latitude: 41.71, longitude: -71.48, kind: "comparable" as const, markerNumber: 25 },
  ];

  it("fits a viewport that keeps every verified point on the map", () => {
    const viewport = fitStaticMapViewport(points, { width: 640, height: 420, scale: 2 });
    expect(viewport.zoom).toBeGreaterThanOrEqual(2);
    for (const p of points) {
      const pixel = projectToImagePixel(p.latitude, p.longitude, viewport);
      expect(pixel.x).toBeGreaterThan(0);
      expect(pixel.x).toBeLessThan(viewport.width * viewport.scale);
      expect(pixel.y).toBeGreaterThan(0);
      expect(pixel.y).toBeLessThan(viewport.height * viewport.scale);
    }
  });

  it("draws table numbers instead of Static Maps letter labels", () => {
    const viewport = fitStaticMapViewport(points, { width: 640, height: 420, scale: 2 });
    const svg = buildMarkerOverlaySvg(points, viewport);
    expect(svg).toContain('data-label="S"');
    expect(svg).toContain('data-label="1"');
    expect(svg).toContain('data-label="10"');
    expect(svg).toContain('data-label="25"');
    expect(svg).not.toContain('data-label="A"');
    expect(svg).not.toContain("<text");
  });

  it("composites numbered markers onto a PNG raster", async () => {
    const viewport = fitStaticMapViewport(points, { width: 320, height: 210, scale: 1 });
    const base = await pngRaster(320, 210);
    const out = await overlayNumberedMapMarkers(base, points, viewport);
    expect(out[0]).toBe(0x89);
    expect(out.length).toBeGreaterThan(base.length);
  });
});
