/**
 * Overlay table-numbered markers onto a Google roadmap raster.
 * Google Static Maps labels are single-character only (1–9 then A–Z), so
 * comparable numbers above 9 are drawn here and stay aligned with the table.
 * Stored coordinates are never changed.
 */

export type OverlayMapPoint = {
  latitude: number;
  longitude: number;
  kind: "subject" | "comparable";
  markerNumber?: number;
};

export type StaticMapViewport = {
  centerLat: number;
  centerLng: number;
  zoom: number;
  width: number;
  height: number;
  scale: 1 | 2;
};

const TILE = 256;
const MIN_ZOOM = 2;
const MAX_ZOOM = 18;

function clampLat(lat: number): number {
  return Math.min(85.05112878, Math.max(-85.05112878, lat));
}

export function latLngToWorld(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const size = TILE * 2 ** zoom;
  const clamped = clampLat(lat);
  const sin = Math.sin((clamped * Math.PI) / 180);
  const x = ((lng + 180) / 360) * size;
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size;
  return { x, y };
}

export function worldToLatLng(x: number, y: number, zoom: number): { lat: number; lng: number } {
  const size = TILE * 2 ** zoom;
  const lng = (x / size) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / size;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lng };
}

export function fitStaticMapViewport(
  points: OverlayMapPoint[],
  opts: { width: number; height: number; scale: 1 | 2; padding?: number },
): StaticMapViewport {
  const padding = opts.padding ?? 36;
  const usableW = Math.max(32, opts.width - padding * 2);
  const usableH = Math.max(32, opts.height - padding * 2);

  if (points.length === 1) {
    return {
      centerLat: points[0]!.latitude,
      centerLng: points[0]!.longitude,
      zoom: 14,
      width: opts.width,
      height: opts.height,
      scale: opts.scale,
    };
  }

  for (let zoom = MAX_ZOOM; zoom >= MIN_ZOOM; zoom -= 1) {
    const worlds = points.map((p) => latLngToWorld(p.latitude, p.longitude, zoom));
    const xs = worlds.map((w) => w.x);
    const ys = worlds.map((w) => w.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    if (maxX - minX <= usableW && maxY - minY <= usableH) {
      const mid = worldToLatLng((minX + maxX) / 2, (minY + maxY) / 2, zoom);
      return {
        centerLat: mid.lat,
        centerLng: mid.lng,
        zoom,
        width: opts.width,
        height: opts.height,
        scale: opts.scale,
      };
    }
  }

  const worlds = points.map((p) => latLngToWorld(p.latitude, p.longitude, MIN_ZOOM));
  const mid = worldToLatLng(
    (Math.min(...worlds.map((w) => w.x)) + Math.max(...worlds.map((w) => w.x))) / 2,
    (Math.min(...worlds.map((w) => w.y)) + Math.max(...worlds.map((w) => w.y))) / 2,
    MIN_ZOOM,
  );
  return {
    centerLat: mid.lat,
    centerLng: mid.lng,
    zoom: MIN_ZOOM,
    width: opts.width,
    height: opts.height,
    scale: opts.scale,
  };
}

export function projectToImagePixel(
  lat: number,
  lng: number,
  viewport: StaticMapViewport,
): { x: number; y: number } {
  const world = latLngToWorld(lat, lng, viewport.zoom);
  const center = latLngToWorld(viewport.centerLat, viewport.centerLng, viewport.zoom);
  const x = (world.x - center.x + viewport.width / 2) * viewport.scale;
  const y = (world.y - center.y + viewport.height / 2) * viewport.scale;
  return { x, y };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function markerSvg(opts: {
  x: number;
  y: number;
  label: string;
  fill: string;
  text: string;
  scale: number;
}): string {
  const digits = opts.label.length;
  const rx = (digits > 1 ? 13 : 11) * opts.scale;
  const ry = 11 * opts.scale;
  const font = (digits > 1 ? 11 : 12) * opts.scale;
  const pinH = 8 * opts.scale;
  return [
    `<g transform="translate(${opts.x.toFixed(1)} ${opts.y.toFixed(1)})">`,
    `<ellipse cx="0" cy="${(-ry - 1).toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${opts.fill}" stroke="#ffffff" stroke-width="${(1.6 * opts.scale).toFixed(1)}"/>`,
    `<path d="M${(-5 * opts.scale).toFixed(1)} ${(-3 * opts.scale).toFixed(1)} L0 ${pinH.toFixed(1)} L${(5 * opts.scale).toFixed(1)} ${(-3 * opts.scale).toFixed(1)} Z" fill="${opts.fill}"/>`,
    `<text x="0" y="${(-ry + font * 0.35).toFixed(1)}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${font.toFixed(1)}" font-weight="700" fill="${opts.text}">${escapeXml(opts.label)}</text>`,
    `</g>`,
  ].join("");
}

function spreadOverlaps(
  placed: Array<{ x: number; y: number }>,
  minDist: number,
): Array<{ x: number; y: number }> {
  const out = placed.map((p) => ({ ...p }));
  for (let i = 0; i < out.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const dx = out[i]!.x - out[j]!.x;
      const dy = out[i]!.y - out[j]!.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= minDist) continue;
      const angle = dist < 0.5 ? (i * 1.7) % (Math.PI * 2) : Math.atan2(dy, dx);
      const push = minDist - dist + 1;
      out[i]!.x += Math.cos(angle) * push;
      out[i]!.y += Math.sin(angle) * push;
    }
  }
  return out;
}

export function buildMarkerOverlaySvg(
  points: OverlayMapPoint[],
  viewport: StaticMapViewport,
): string {
  const imgW = viewport.width * viewport.scale;
  const imgH = viewport.height * viewport.scale;
  const projected = points.map((p) => projectToImagePixel(p.latitude, p.longitude, viewport));
  const spread = spreadOverlaps(projected, 22 * viewport.scale);
  const markers = points
    .map((p, i) => {
      const pos = spread[i]!;
      const x = Math.min(imgW - 16, Math.max(16, pos.x));
      const y = Math.min(imgH - 18, Math.max(22, pos.y));
      if (p.kind === "subject") {
        return markerSvg({
          x,
          y,
          label: "S",
          fill: "#C4A35A",
          text: "#15224B",
          scale: viewport.scale,
        });
      }
      const n = p.markerNumber ?? i;
      return markerSvg({
        x,
        y,
        label: String(n),
        fill: "#15224B",
        text: "#ffffff",
        scale: viewport.scale,
      });
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}">${markers}</svg>`;
}

export async function overlayNumberedMapMarkers(
  bytes: Uint8Array,
  points: OverlayMapPoint[],
  viewport: StaticMapViewport,
): Promise<Uint8Array> {
  const sharp = (await import("sharp")).default;
  const svg = Buffer.from(buildMarkerOverlaySvg(points, viewport));
  const out = await sharp(Buffer.from(bytes))
    .composite([{ input: svg, top: 0, left: 0 }])
    .png()
    .toBuffer();
  return new Uint8Array(out);
}
