/**
 * Deterministic static comparable map (SVG → PNG-ready data URL).
 * Uses only verified lat/lng — never fabricates coordinates.
 */

export type MapPointKind = "subject" | "comparable";

export type MapPointInput = {
  id: string;
  label: string;
  kind: MapPointKind;
  latitude: number | null;
  longitude: number | null;
  addressLabel?: string | null;
  /** Stable 1-based comparable number aligned with the comps table. */
  markerNumber?: number | null;
  unmappedReason?: string | null;
};

export type StaticCompMapResult = {
  /** SVG markup suitable for embedding / rasterizing */
  svg: string;
  /** Width / height in px */
  width: number;
  height: number;
  plotted: Array<{ id: string; label: string; kind: MapPointKind; x: number; y: number }>;
  unmapped: Array<{ id: string; label: string; kind: MapPointKind; reason: string }>;
  legend: { subject: string; comparable: string };
};

const NAVY = "#1B2A4A";
const GOLD = "#C4A35A";
const BEIGE = "#F5F0E6";
const INK = "#2C2C2C";
const MUTED = "#6B7280";

function isValidCoord(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (lat == null || lng == null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  // Reject null-island / zero placeholders
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

/** Web-mercator-ish linear projection for local clusters (US Letter map panel). */
function project(
  lat: number,
  lng: number,
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number },
  plot: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  const padLat = Math.max((bounds.maxLat - bounds.minLat) * 0.12, 0.002);
  const padLng = Math.max((bounds.maxLng - bounds.minLng) * 0.12, 0.002);
  const minLat = bounds.minLat - padLat;
  const maxLat = bounds.maxLat + padLat;
  const minLng = bounds.minLng - padLng;
  const maxLng = bounds.maxLng + padLng;
  const x = plot.left + ((lng - minLng) / (maxLng - minLng || 1)) * plot.width;
  const y = plot.top + ((maxLat - lat) / (maxLat - minLat || 1)) * plot.height;
  return { x, y };
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Group properties that share nearly-identical coordinates so markers stay readable.
 */
function clusterPoints(
  points: Array<{
    id: string;
    label: string;
    kind: MapPointKind;
    lat: number;
    lng: number;
    markerNumber: number | null;
  }>,
): Array<{
  lat: number;
  lng: number;
  members: Array<{
    id: string;
    label: string;
    kind: MapPointKind;
    markerNumber: number | null;
  }>;
}> {
  const clusters: Array<{
    lat: number;
    lng: number;
    members: Array<{
      id: string;
      label: string;
      kind: MapPointKind;
      markerNumber: number | null;
    }>;
  }> = [];
  const eps = 0.00015; // ~15m
  for (const p of points) {
    const existing = clusters.find(
      (c) => Math.abs(c.lat - p.lat) < eps && Math.abs(c.lng - p.lng) < eps,
    );
    if (existing) {
      existing.members.push({
        id: p.id,
        label: p.label,
        kind: p.kind,
        markerNumber: p.markerNumber,
      });
    } else {
      clusters.push({
        lat: p.lat,
        lng: p.lng,
        members: [
          {
            id: p.id,
            label: p.label,
            kind: p.kind,
            markerNumber: p.markerNumber,
          },
        ],
      });
    }
  }
  return clusters;
}

export function buildStaticComparableMap(
  inputs: MapPointInput[],
  opts?: { width?: number; height?: number },
): StaticCompMapResult {
  const width = opts?.width ?? 720;
  const height = opts?.height ?? 420;
  const legend = { subject: "Subject Property", comparable: "Approved Comparables" };

  const unmapped: StaticCompMapResult["unmapped"] = [];
  const mappable: Array<{
    id: string;
    label: string;
    kind: MapPointKind;
    lat: number;
    lng: number;
    markerNumber: number | null;
  }> = [];

  for (const p of inputs) {
    if (!isValidCoord(p.latitude, p.longitude)) {
      unmapped.push({
        id: p.id,
        label: p.label,
        kind: p.kind,
        reason: p.unmappedReason?.trim() || "Address or coordinates incomplete — not plotted",
      });
      continue;
    }
    mappable.push({
      id: p.id,
      label: p.label,
      kind: p.kind,
      lat: p.latitude!,
      lng: p.longitude!,
      markerNumber: p.markerNumber ?? null,
    });
  }

  const plot = { left: 36, top: 28, width: width - 72, height: height - 88 };
  const plotted: StaticCompMapResult["plotted"] = [];

  if (!mappable.length) {
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="${BEIGE}"/>
  <rect x="12" y="12" width="${width - 24}" height="${height - 24}" fill="#fff" stroke="${NAVY}" stroke-width="1.5" rx="4"/>
  <text x="${width / 2}" y="${height / 2 - 8}" text-anchor="middle" fill="${NAVY}" font-family="Helvetica, Arial, sans-serif" font-size="14" font-weight="700">Comparable map unavailable</text>
  <text x="${width / 2}" y="${height / 2 + 14}" text-anchor="middle" fill="${MUTED}" font-family="Helvetica, Arial, sans-serif" font-size="11">No verified coordinates for the subject or approved comparables.</text>
</svg>`;
    return { svg, width, height, plotted, unmapped, legend };
  }

  const bounds = {
    minLat: Math.min(...mappable.map((p) => p.lat)),
    maxLat: Math.max(...mappable.map((p) => p.lat)),
    minLng: Math.min(...mappable.map((p) => p.lng)),
    maxLng: Math.max(...mappable.map((p) => p.lng)),
  };

  const clusters = clusterPoints(mappable);
  const markerEls: string[] = [];

  let fallbackCompNumber = 0;
  clusters.forEach((cluster) => {
    const base = project(cluster.lat, cluster.lng, bounds, plot);
    const count = cluster.members.length;

    // Spread overlapping markers in a small ring for readability
    cluster.members.forEach((m, i) => {
      const angle = count === 1 ? 0 : (i / count) * Math.PI * 2 - Math.PI / 2;
      const radius = count === 1 ? 0 : 10;
      const x = base.x + Math.cos(angle) * radius;
      const y = base.y + Math.sin(angle) * radius;
      plotted.push({ id: m.id, label: m.label, kind: m.kind, x, y });

      if (m.kind === "subject") {
        markerEls.push(`
          <circle cx="${x}" cy="${y}" r="9" fill="${GOLD}" stroke="${NAVY}" stroke-width="2"/>
          <circle cx="${x}" cy="${y}" r="3.5" fill="${NAVY}"/>
          <text x="${x}" y="${y - 14}" text-anchor="middle" fill="${NAVY}" font-family="Helvetica, Arial, sans-serif" font-size="9" font-weight="700">${escapeXml(shortLabel(m.label))}</text>
        `);
      } else {
        fallbackCompNumber += 1;
        const num = m.markerNumber ?? fallbackCompNumber;
        markerEls.push(`
          <circle cx="${x}" cy="${y}" r="7" fill="${NAVY}" stroke="#fff" stroke-width="1.5"/>
          <text x="${x}" y="${y + 3.2}" text-anchor="middle" fill="#fff" font-family="Helvetica, Arial, sans-serif" font-size="8" font-weight="700">${num}</text>
          <text x="${x}" y="${y - 12}" text-anchor="middle" fill="${INK}" font-family="Helvetica, Arial, sans-serif" font-size="8">${escapeXml(shortLabel(m.label))}</text>
        `);
      }
    });
  });

  const unmappedNote =
    unmapped.length > 0
      ? `<text x="24" y="${height - 14}" fill="${MUTED}" font-family="Helvetica, Arial, sans-serif" font-size="9">${unmapped.length} comparable${unmapped.length === 1 ? "" : "s"} could not be mapped (incomplete address/coordinates).</text>`
      : "";

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="${BEIGE}"/>
  <rect x="12" y="12" width="${width - 24}" height="${height - 52}" fill="#fff" stroke="${NAVY}" stroke-width="1.25" rx="4"/>
  <text x="28" y="34" fill="${NAVY}" font-family="Helvetica, Arial, sans-serif" font-size="13" font-weight="700">Comparable property map</text>
  <!-- soft grid -->
  ${[0.25, 0.5, 0.75]
    .map(
      (t) =>
        `<line x1="${plot.left}" y1="${plot.top + plot.height * t}" x2="${plot.left + plot.width}" y2="${plot.top + plot.height * t}" stroke="#E8E2D6" stroke-width="1"/>
         <line x1="${plot.left + plot.width * t}" y1="${plot.top}" x2="${plot.left + plot.width * t}" y2="${plot.top + plot.height}" stroke="#E8E2D6" stroke-width="1"/>`,
    )
    .join("")}
  ${markerEls.join("")}
  <!-- legend -->
  <g transform="translate(28, ${height - 36})">
    <circle cx="8" cy="0" r="7" fill="${GOLD}" stroke="${NAVY}" stroke-width="1.5"/>
    <circle cx="8" cy="0" r="2.5" fill="${NAVY}"/>
    <text x="22" y="4" fill="${INK}" font-family="Helvetica, Arial, sans-serif" font-size="10">${escapeXml(legend.subject)}</text>
    <circle cx="180" cy="0" r="6" fill="${NAVY}" stroke="#fff" stroke-width="1"/>
    <text x="194" y="4" fill="${INK}" font-family="Helvetica, Arial, sans-serif" font-size="10">${escapeXml(legend.comparable)}</text>
  </g>
  ${unmappedNote}
</svg>`;

  return { svg, width, height, plotted, unmapped, legend };
}

function shortLabel(label: string): string {
  const t = label.trim();
  if (t.length <= 22) return t;
  return `${t.slice(0, 20)}…`;
}

/** SVG data URL for HTML/DOCX embedding. */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}
