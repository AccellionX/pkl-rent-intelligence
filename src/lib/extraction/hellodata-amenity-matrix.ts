/**
 * Extract Building / Unit amenity matrices from HelloData PDFs using
 * positioned text (checkmark X → column header). Never invents amenities.
 */

import { getDocumentProxy } from "unpdf";

function normalizeBuildingNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s*\(\d+(?:\.\d+)?\s*mi\)\s*$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type AmenityMatrixEntry = {
  communityAmenities: string[];
  unitAmenities: string[];
};

export type AmenityMatrixResult = {
  byBuildingKey: Record<string, AmenityMatrixEntry>;
  byBuildingName: Record<string, AmenityMatrixEntry>;
};

type TextItem = {
  str: string;
  x: number;
  y: number;
};

const CHECKMARK_RE = /[\uE000-\uF8FF]/;
const COLUMN_MATCH_MAX_DX = 55;

/** Display labels aligned with hellodata-amenities.ts where equivalents exist. */
const LABEL_NORMALIZE: Record<string, string> = {
  "club house": "Clubhouse",
  clubhouse: "Clubhouse",
  "party room": "Party room",
  "club house party room": "Clubhouse / party room",
  elevator: "Elevator",
  "fitness center": "Fitness center",
  "game room": "Game room",
  "parking garage": "Parking",
  parking: "Parking",
  "pets allowed": "Pets allowed",
  "rooftop space": "Rooftop deck",
  rooftop: "Rooftop deck",
  "swimming pool": "Pool",
  pool: "Pool",
  "central air conditioning": "Central air",
  "central air": "Central air",
  dishwasher: "Dishwasher",
  "hardwood floor": "Updated flooring",
  "high ceilings": "High ceilings",
  "patio or balcony": "Private outdoor space",
  "stainless steel appliances": "Stainless appliances",
  "walk in closet": "Walk-in closet",
  "washer dryer in unit": "In-unit washer/dryer",
};

function uniqueLabels(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function normalizeAmenityMatrixLabel(raw: string): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return cleaned;
  const mapped = LABEL_NORMALIZE[cleaned.toLowerCase()];
  if (mapped) return mapped;
  return cleaned
    .split(" ")
    .map((w) => (w.length ? w[0]!.toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(" ");
}

function emptyEntry(): AmenityMatrixEntry {
  return { communityAmenities: [], unitAmenities: [] };
}

function ensureEntry(
  byKey: Record<string, AmenityMatrixEntry>,
  byName: Record<string, AmenityMatrixEntry>,
  name: string,
): AmenityMatrixEntry {
  const key = normalizeBuildingNameKey(name);
  if (!byKey[key]) {
    byKey[key] = emptyEntry();
    byName[name] = byKey[key]!;
  } else if (!byName[name]) {
    byName[name] = byKey[key]!;
  }
  return byKey[key]!;
}

function yBucket(y: number): number {
  return Math.round(y / 3) * 3;
}

function nearestColumnIndex(x: number, columns: Array<{ label: string; x: number }>): number {
  let best = -1;
  let bestDx = COLUMN_MATCH_MAX_DX;
  for (let i = 0; i < columns.length; i++) {
    const dx = Math.abs(columns[i]!.x - x);
    if (dx < bestDx) {
      bestDx = dx;
      best = i;
    }
  }
  return best;
}

/**
 * Parse one amenity matrix section from positioned page items.
 * Header row contains section label (e.g. "Building Amenities") plus column titles.
 * Property rows: name at left, checkmarks aligned to column x.
 */
export function parseAmenityMatrixSectionFromItems(
  items: TextItem[],
  sectionTitle: "Building Amenities" | "Unit Amenities",
): Array<{ name: string; amenities: string[] }> {
  const titleRe =
    sectionTitle === "Building Amenities"
      ? /^Building Amenities$/i
      : /^Unit Amenities$/i;

  const titleItems = items.filter((it) => titleRe.test(it.str.trim()));
  if (!titleItems.length) return [];

  // Prefer the header that sits with column labels (not the big section heading alone).
  const headerCandidates = titleItems
    .map((title) => {
      const sameY = items
        .filter((it) => Math.abs(it.y - title.y) <= 4 && it.x > title.x + 20)
        .sort((a, b) => a.x - b.x);
      return { title, columns: sameY };
    })
    .filter((c) => c.columns.length >= 2)
    .sort((a, b) => b.columns.length - a.columns.length);

  const header = headerCandidates[0];
  if (!header) return [];

  const columns = header.columns
    .map((c) => ({
      label: normalizeAmenityMatrixLabel(c.str),
      x: c.x,
    }))
    .filter((c) => c.label.length > 1);

  if (!columns.length) return [];

  const headerY = header.title.y;
  const nameMinX = header.title.x - 5;
  const nameMaxX = columns[0]!.x - 30;

  // Stop before the other amenity section or page footer.
  const stopY =
    items
      .filter((it) => {
        if (it.y >= headerY - 2) return false;
        const s = it.str.trim();
        if (sectionTitle === "Building Amenities" && /^Unit Amenities$/i.test(s)) return true;
        if (/^HelloData/i.test(s) || /^Page\b/i.test(s)) return true;
        return false;
      })
      .map((it) => it.y)
      .sort((a, b) => b - a)[0] ?? -Infinity;

  const rowsByY = new Map<number, TextItem[]>();
  for (const it of items) {
    if (it.y >= headerY - 2) continue;
    if (it.y <= stopY + 8) continue;
    const key = yBucket(it.y);
    if (!rowsByY.has(key)) rowsByY.set(key, []);
    rowsByY.get(key)!.push(it);
  }

  // Pair name rows with nearby checkmark rows (often 1–3 y units apart).
  const sortedYs = [...rowsByY.keys()].sort((a, b) => b - a);
  const results: Array<{ name: string; amenities: string[] }> = [];
  const usedY = new Set<number>();

  for (const y of sortedYs) {
    if (usedY.has(y)) continue;
    const row = (rowsByY.get(y) ?? []).sort((a, b) => a.x - b.x);
    const nameParts = row.filter(
      (it) =>
        it.x >= nameMinX &&
        it.x <= nameMaxX + 40 &&
        !CHECKMARK_RE.test(it.str) &&
        it.str.trim().length > 2 &&
        !/^Building Amenities$/i.test(it.str) &&
        !/^Unit Amenities$/i.test(it.str),
    );
    if (!nameParts.length) continue;
    const name = nameParts
      .map((p) => p.str.trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || /benchmark|evaluate how|amenities against/i.test(name)) continue;

    const checkItems: TextItem[] = [];
    for (const ny of sortedYs) {
      if (Math.abs(ny - y) > 6) continue;
      usedY.add(ny);
      for (const it of rowsByY.get(ny) ?? []) {
        if (CHECKMARK_RE.test(it.str)) checkItems.push(it);
      }
    }

    const amenities: string[] = [];
    for (const mark of checkItems) {
      const idx = nearestColumnIndex(mark.x, columns);
      if (idx >= 0) amenities.push(columns[idx]!.label);
    }

    results.push({ name, amenities: uniqueLabels(amenities) });
  }

  return results;
}

export async function extractHelloDataAmenityMatricesFromPdf(
  bytes: Uint8Array,
): Promise<AmenityMatrixResult> {
  const byBuildingKey: Record<string, AmenityMatrixEntry> = {};
  const byBuildingName: Record<string, AmenityMatrixEntry> = {};

  const pdf = await getDocumentProxy(bytes.slice());
  const pageCount = pdf.numPages ?? 0;

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const raw of content.items as Array<{ str?: string; transform?: number[] }>) {
      const str = typeof raw.str === "string" ? raw.str : "";
      if (!str.trim()) continue;
      const transform = raw.transform;
      if (!transform || transform.length < 6) continue;
      items.push({
        str,
        x: transform[4]!,
        y: transform[5]!,
      });
    }

    const joined = items.map((i) => i.str).join(" ");
    if (!/Building Amenities|Unit Amenities/i.test(joined)) continue;

    for (const row of parseAmenityMatrixSectionFromItems(items, "Building Amenities")) {
      const entry = ensureEntry(byBuildingKey, byBuildingName, row.name);
      entry.communityAmenities = uniqueLabels([
        ...entry.communityAmenities,
        ...row.amenities,
      ]);
    }
    for (const row of parseAmenityMatrixSectionFromItems(items, "Unit Amenities")) {
      const entry = ensureEntry(byBuildingKey, byBuildingName, row.name);
      entry.unitAmenities = uniqueLabels([...entry.unitAmenities, ...row.amenities]);
    }
  }

  return { byBuildingKey, byBuildingName };
}

export function mergeAmenityMatrixIntoBuildings<
  T extends {
    name: string;
    communityAmenities: string[];
    unitAmenities: string[];
  },
>(buildings: T[], matrix: AmenityMatrixResult): T[] {
  return buildings.map((b) => {
    const key = normalizeBuildingNameKey(b.name);
    const fromMatrix =
      matrix.byBuildingKey[key] ??
      Object.entries(matrix.byBuildingKey).find(([k]) => {
        return (
          key.includes(k.slice(0, 12)) ||
          k.includes(key.slice(0, 12)) ||
          b.name.toLowerCase().includes(k.slice(0, 12))
        );
      })?.[1];

    if (!fromMatrix) return b;

    return {
      ...b,
      communityAmenities: uniqueLabels([
        ...b.communityAmenities,
        ...fromMatrix.communityAmenities,
      ]),
      unitAmenities: uniqueLabels([...b.unitAmenities, ...fromMatrix.unitAmenities]),
    };
  });
}
