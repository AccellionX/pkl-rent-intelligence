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

/** Vector glyphs so Railway/Linux renders numbers even when system fonts are missing. */
const GLYPHS: Record<string, string> = {
  "0": "M3.1 0.6 H6.9 C8.3 0.6 9.2 1.7 9.2 3.2 V8.8 C9.2 10.3 8.3 11.4 6.9 11.4 H3.1 C1.7 11.4 0.8 10.3 0.8 8.8 V3.2 C0.8 1.7 1.7 0.6 3.1 0.6 Z M3.3 2.4 C2.8 2.4 2.5 2.8 2.5 3.4 V8.6 C2.5 9.2 2.8 9.6 3.3 9.6 H6.7 C7.2 9.6 7.5 9.2 7.5 8.6 V3.4 C7.5 2.8 7.2 2.4 6.7 2.4 Z",
  "1": "M3.4 2.2 L6.1 0.7 H7.6 V11.3 H5.7 V3.1 L4.1 4.0 Z",
  "2": "M1.1 3.3 C1.1 1.6 2.5 0.6 4.8 0.6 C7.3 0.6 8.8 1.8 8.8 3.7 C8.8 5.1 8.0 6.1 6.2 7.3 L3.6 9.5 H8.9 V11.3 H1.0 V9.6 L4.8 6.3 C6.2 5.3 6.8 4.7 6.8 3.8 C6.8 2.9 6.1 2.3 4.9 2.3 C3.7 2.3 3.0 2.9 2.9 3.8 H1.1 Z",
  "3": "M1.2 3.2 C1.4 1.5 2.9 0.6 5.0 0.6 C7.3 0.6 8.8 1.8 8.8 3.6 C8.8 4.8 8.1 5.6 6.9 6.0 C8.3 6.4 9.1 7.4 9.1 8.8 C9.1 10.5 7.5 11.5 5.0 11.5 C2.7 11.5 1.2 10.4 1.0 8.6 H2.9 C3.1 9.4 3.8 9.8 5.0 9.8 C6.3 9.8 7.1 9.3 7.1 8.5 C7.1 7.6 6.3 7.1 4.8 7.1 H3.8 V5.4 H4.8 C6.1 5.4 6.8 4.9 6.8 4.0 C6.8 3.1 6.1 2.5 5.0 2.5 C3.9 2.5 3.2 3.0 3.1 3.8 H1.2 Z",
  "4": "M6.0 11.3 V8.8 H0.8 V7.2 L5.7 0.7 H7.9 V7.1 H9.3 V8.8 H7.9 V11.3 Z M6.0 7.1 V3.3 L3.1 7.1 Z",
  "5": "M8.7 0.7 V2.5 H3.3 L3.0 5.0 C3.6 4.6 4.4 4.4 5.3 4.4 C7.6 4.4 9.1 5.8 9.1 8.0 C9.1 10.2 7.4 11.5 4.9 11.5 C2.6 11.5 1.1 10.3 0.9 8.5 H2.8 C3.0 9.3 3.8 9.8 4.9 9.8 C6.2 9.8 7.1 9.1 7.1 8.0 C7.1 6.9 6.3 6.2 5.0 6.2 C4.2 6.2 3.5 6.5 3.1 7.0 L1.3 6.6 L1.8 0.7 Z",
  "6": "M8.6 3.3 H6.7 C6.5 2.6 5.9 2.3 5.0 2.3 C3.5 2.3 2.6 3.5 2.6 5.5 C3.2 4.8 4.1 4.4 5.3 4.4 C7.5 4.4 9.0 5.8 9.0 8.0 C9.0 10.2 7.3 11.5 4.9 11.5 C2.3 11.5 0.8 9.6 0.8 6.3 C0.8 2.7 2.5 0.6 5.1 0.6 C7.2 0.6 8.4 1.6 8.6 3.3 Z M4.9 6.1 C3.8 6.1 3.0 6.8 3.0 8.0 C3.0 9.1 3.8 9.8 4.9 9.8 C6.1 9.8 6.9 9.1 6.9 8.0 C6.9 6.8 6.1 6.1 4.9 6.1 Z",
  "7": "M1.0 0.7 H9.0 V2.4 L4.5 11.3 H2.4 L6.8 2.5 H1.0 Z",
  "8": "M5.0 0.6 C7.3 0.6 8.8 1.8 8.8 3.6 C8.8 4.8 8.1 5.6 7.0 6.0 C8.3 6.4 9.2 7.4 9.2 8.8 C9.2 10.5 7.5 11.5 5.0 11.5 C2.5 11.5 0.8 10.5 0.8 8.8 C0.8 7.4 1.7 6.4 3.0 6.0 C1.9 5.6 1.2 4.8 1.2 3.6 C1.2 1.8 2.7 0.6 5.0 0.6 Z M5.0 2.3 C4.0 2.3 3.3 2.8 3.3 3.7 C3.3 4.6 4.0 5.1 5.0 5.1 C6.0 5.1 6.7 4.6 6.7 3.7 C6.7 2.8 6.0 2.3 5.0 2.3 Z M5.0 6.8 C3.8 6.8 3.0 7.4 3.0 8.5 C3.0 9.5 3.8 10.1 5.0 10.1 C6.2 10.1 7.0 9.5 7.0 8.5 C7.0 7.4 6.2 6.8 5.0 6.8 Z",
  "9": "M1.4 8.7 H3.3 C3.5 9.4 4.1 9.7 5.0 9.7 C6.5 9.7 7.4 8.5 7.4 6.5 C6.8 7.2 5.9 7.6 4.7 7.6 C2.5 7.6 1.0 6.2 1.0 4.0 C1.0 1.8 2.7 0.6 5.1 0.6 C7.7 0.6 9.2 2.4 9.2 5.7 C9.2 9.3 7.5 11.5 4.9 11.5 C2.8 11.5 1.6 10.4 1.4 8.7 Z M5.1 2.2 C3.9 2.2 3.1 2.9 3.1 4.0 C3.1 5.2 3.9 5.9 5.1 5.9 C6.2 5.9 7.0 5.2 7.0 4.0 C7.0 2.9 6.2 2.2 5.1 2.2 Z",
  S: "M8.5 3.2 H6.6 C6.4 2.5 5.8 2.2 4.9 2.2 C3.9 2.2 3.3 2.6 3.3 3.3 C3.3 4.0 3.8 4.3 5.3 4.7 C7.6 5.3 8.8 6.2 8.8 8.1 C8.8 10.2 7.2 11.5 4.8 11.5 C2.5 11.5 1.1 10.3 0.9 8.4 H2.9 C3.1 9.3 3.8 9.8 4.9 9.8 C6.0 9.8 6.7 9.3 6.7 8.5 C6.7 7.7 6.1 7.3 4.5 6.9 C2.4 6.3 1.2 5.4 1.2 3.6 C1.2 1.7 2.7 0.6 4.9 0.6 C7.0 0.6 8.3 1.6 8.5 3.2 Z",
};

function labelGlyphs(label: string, color: string, scale: number, cy: number): string {
  const glyphW = 7.2 * scale;
  const glyphH = 11.4 * scale;
  const gap = 1.1 * scale;
  const total = label.length * glyphW + Math.max(0, label.length - 1) * gap;
  let x = -total / 2;
  const y = cy - glyphH / 2;
  return [...label]
    .map((ch) => {
      const d = GLYPHS[ch];
      const node = d
        ? `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${(scale * 0.72).toFixed(3)})"><path d="${d}" fill="${color}"/></g>`
        : "";
      x += glyphW + gap;
      return node;
    })
    .join("");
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
  const pinH = 8 * opts.scale;
  const cy = -ry - 1;
  return [
    `<g data-label="${opts.label}" transform="translate(${opts.x.toFixed(1)} ${opts.y.toFixed(1)})">`,
    `<ellipse cx="0" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${opts.fill}" stroke="#ffffff" stroke-width="${(1.6 * opts.scale).toFixed(1)}"/>`,
    `<path d="M${(-5 * opts.scale).toFixed(1)} ${(-3 * opts.scale).toFixed(1)} L0 ${pinH.toFixed(1)} L${(5 * opts.scale).toFixed(1)} ${(-3 * opts.scale).toFixed(1)} Z" fill="${opts.fill}"/>`,
    labelGlyphs(opts.label, opts.text, opts.scale, cy),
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
