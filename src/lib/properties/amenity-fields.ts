/**
 * Subject property amenity editing helpers.
 * Prefer explicit community vs in-unit lists; never auto-guess legacy CSV.
 */

export type SubjectAmenityFields = {
  community: string[];
  inUnit: string[];
  /** Legacy uncategorized values — staff must move these manually. */
  uncategorized: string[];
};

function parseCommaList(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function unique(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function parseAmenityText(text: string): string[] {
  return unique(parseCommaList(text));
}

export function formatAmenityText(list: string[]): string {
  return list.join(", ");
}

/**
 * Load editor fields from stored amenities + optional categorized external_links.
 * If categorized lists exist, use them. Otherwise keep the flat list as uncategorized
 * (do not auto-classify).
 */
export function loadSubjectAmenityFields(
  amenities: string[] | null | undefined,
  externalLinks: Record<string, unknown> | null | undefined,
): SubjectAmenityFields {
  const links = externalLinks ?? {};
  const communityRaw = links.communityAmenities;
  const inUnitRaw = links.unitAmenities;
  const hasCategorized =
    Array.isArray(communityRaw) || Array.isArray(inUnitRaw);

  if (hasCategorized) {
    const community = unique(
      Array.isArray(communityRaw)
        ? communityRaw.filter((v): v is string => typeof v === "string").map((s) => s.trim()).filter(Boolean)
        : [],
    );
    const inUnit = unique(
      Array.isArray(inUnitRaw)
        ? inUnitRaw.filter((v): v is string => typeof v === "string").map((s) => s.trim()).filter(Boolean)
        : [],
    );
    const categorized = new Set(
      [...community, ...inUnit].map((s) => s.toLowerCase()),
    );
    const uncategorized = unique(amenities ?? []).filter(
      (a) => !categorized.has(a.toLowerCase()),
    );
    return { community, inUnit, uncategorized };
  }

  return {
    community: [],
    inUnit: [],
    uncategorized: unique(amenities ?? []),
  };
}

/** Build persistence payload: combined amenities + categorized external_links keys. */
export function buildSubjectAmenityPersist(fields: {
  communityText: string;
  inUnitText: string;
  uncategorizedText: string;
}): {
  amenities: string[];
  communityAmenities: string[];
  unitAmenities: string[];
} {
  const community = parseAmenityText(fields.communityText);
  const inUnit = parseAmenityText(fields.inUnitText);
  const uncategorized = parseAmenityText(fields.uncategorizedText);
  return {
    amenities: unique([...community, ...inUnit, ...uncategorized]),
    communityAmenities: community,
    unitAmenities: inUnit,
  };
}
