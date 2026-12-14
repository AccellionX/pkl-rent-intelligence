/** Deterministic amenity hints from HelloData Rent Comps card text — never invent. */

const COMMUNITY_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bfitness\s*center\b|\bgym\b|\bhealth\s*club\b/i, label: "Fitness center" },
  { re: /\bswimming\s*pool\b|\bheated\s*pool\b|\bpool\b/i, label: "Pool" },
  { re: /\bclubhouse\b/i, label: "Clubhouse" },
  { re: /\belevator\b/i, label: "Elevator" },
  {
    re: /\bpet[s]?(?:[-\s]*)?(friendly|allowed)\b|\bdogs?\s*allowed\b|\bcats?\s*allowed\b/i,
    label: "Pets allowed",
  },
  { re: /\bparking\b|\bgarage\b|\bcovered\s*parking\b/i, label: "Parking" },
  { re: /\bbusiness\s*center\b/i, label: "Business center" },
  { re: /\bplayground\b/i, label: "Playground" },
  { re: /\bdog\s*park\b|\bpet\s*spa\b/i, label: "Pet amenities" },
  { re: /\brooftop\b/i, label: "Rooftop deck" },
  { re: /\bpackage\s*(lockers?|room)\b/i, label: "Package lockers" },
  { re: /\bconcierge\b/i, label: "Concierge" },
];

const UNIT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bin[-\s]?unit\s*(washer|laundry)|washer\s*\/?\s*dryer|\bw\s*\/\s*d\b/i, label: "In-unit washer/dryer" },
  { re: /\bon[-\s]?site\s*laundry|\blaundry\s*room\b|\bshared\s*laundry\b/i, label: "Shared / on-site laundry" },
  { re: /\blaundry\s*hook[-\s]?ups?\b/i, label: "Laundry hookups" },
  { re: /\bdishwasher\b/i, label: "Dishwasher" },
  { re: /\bcentral\s*air\b|\bair\s*conditioning\b|\ba\/c\b/i, label: "Central air" },
  { re: /\bhardwood\b|\bvinyl\s*plank\b/i, label: "Updated flooring" },
  { re: /\bgranite\b/i, label: "Granite counters" },
  { re: /\bstainless\b/i, label: "Stainless appliances" },
  { re: /\bbalcony\b|\bpatio\b|\bdeck\b/i, label: "Private outdoor space" },
  { re: /\bfireplace\b/i, label: "Fireplace" },
  { re: /\bwalk[-\s]?in\s*closet\b/i, label: "Walk-in closet" },
];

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

function amenityTokensFromText(block: string): string[] {
  const collected: string[] = [];
  const inline = block.match(/Amenities:\s*([^\n]+)/i);
  if (inline?.[1]) {
    collected.push(
      ...inline[1]
        .split(/[;•|,]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 2 && s.length < 80),
    );
  }
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const start = lines.findIndex((l) => /^amenities\b/i.test(l) && !/^amenities:/i.test(l));
  if (start >= 0) {
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (/^(studio|\d+\s*br)\b/i.test(line)) break;
      if (/^similarity\b|^year\s+built\b|^#\s*units\b|^management\b/i.test(line)) break;
      if (line.length < 3 || line.length > 80) continue;
      if (/\$\d|\/\s*\d{3}\s*\/\s*\$/i.test(line)) continue;
      collected.push(line.replace(/^[-•*]\s*/, ""));
    }
  }
  return collected;
}

/** Alias for MLS / other uploaded source text — same never-invent rules. */
export const parseSourceAmenitiesFromText = parseHelloDataAmenitiesFromBlock;

export function parseHelloDataAmenitiesFromBlock(rawBlock: string | null | undefined): {
  communityAmenities: string[];
  unitAmenities: string[];
} {
  if (!rawBlock?.trim()) {
    return { communityAmenities: [], unitAmenities: [] };
  }
  const text = rawBlock.replace(/[\uE000-\uF8FF]/g, " ");
  const community: string[] = [];
  const unit: string[] = [];

  for (const { re, label } of COMMUNITY_PATTERNS) {
    if (re.test(text)) community.push(label);
  }
  for (const { re, label } of UNIT_PATTERNS) {
    if (re.test(text)) unit.push(label);
  }

  for (const line of amenityTokensFromText(text)) {
    if (UNIT_PATTERNS.some(({ re }) => re.test(line))) {
      unit.push(line);
    } else {
      community.push(line);
    }
  }

  return {
    communityAmenities: uniqueLabels(community),
    unitAmenities: uniqueLabels(unit),
  };
}