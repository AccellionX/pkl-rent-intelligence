/**
 * Recover year built / unit count / stories from uploaded source card text.
 * Never invents values — only labeled facts already present in the block.
 */

export type BuildingFacts = {
  yearBuilt: number | null;
  totalUnits: number | null;
  stories: number | null;
};

const CURRENT_YEAR = new Date().getFullYear() + 1;

function saneYear(n: number | null): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  if (n < 1800 || n > CURRENT_YEAR) return null;
  return n;
}

function saneCount(n: number | null, max: number): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  if (n < 1 || n > max) return null;
  return Math.round(n);
}

/**
 * Parse HelloData / MLS-style labeled building facts from a raw text block.
 */
export function recoverBuildingFactsFromBlock(
  rawBlock: string | null | undefined,
): BuildingFacts {
  if (!rawBlock?.trim()) {
    return { yearBuilt: null, totalUnits: null, stories: null };
  }
  const text = rawBlock.replace(/[\uE000-\uF8FF]/g, " ").replace(/\u00A0/g, " ");

  const yearLabeled = text.match(
    /Year\s*Built\s*[:=]?\s*((?:18|19|20)\d{2})\b/i,
  );
  const unitsLabeled = text.match(/(?:#\s*)?Units\s*[:=]?\s*(\d{1,5})\b/i);
  const storiesLabeled = text.match(/Stories\s*[:=]?\s*(\d{1,3})\b/i);

  // Text-export jam: "2021 34 3" on one line near leased/exposure.
  const jammed = text.match(
    /(?:Leased|Exposure|Similarity)[^\n]{0,40}?\b((?:19|20)\d{2})\s+(\d{1,5})\s+(\d{1,3})\b/i,
  ) ?? text.match(/\b((?:19|20)\d{2})\s+(\d{1,5})\s+(\d{1,3})\b/);

  const yearBuilt = saneYear(
    yearLabeled ? Number(yearLabeled[1]) : jammed ? Number(jammed[1]) : null,
  );
  const totalUnits = saneCount(
    unitsLabeled ? Number(unitsLabeled[1]) : jammed ? Number(jammed[2]) : null,
    50_000,
  );
  const stories = saneCount(
    storiesLabeled ? Number(storiesLabeled[1]) : jammed ? Number(jammed[3]) : null,
    200,
  );

  return { yearBuilt, totalUnits, stories };
}

export function mergeBuildingFacts(
  primary: BuildingFacts,
  fallback: BuildingFacts,
): BuildingFacts {
  return {
    yearBuilt: primary.yearBuilt ?? fallback.yearBuilt,
    totalUnits: primary.totalUnits ?? fallback.totalUnits,
    stories: primary.stories ?? fallback.stories,
  };
}

/**
 * Normalize a street line so Rentometer + HelloData variants of the same
 * building share one pricing group key (e.g. "446 Waterman Ave" vs
 * "446-448 Waterman Avenue").
 */
export function buildingGroupKey(addressLine1: string | null | undefined): string {
  if (!addressLine1?.trim()) return "";
  return addressLine1
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/,/g, " ")
    .replace(/\b(\d+)\s*[-–—]\s*\d+\b/g, "$1")
    .replace(/\bapartments?\b/g, "")
    .replace(/\bstreets?\b/g, "st")
    .replace(/\bavenues?\b/g, "ave")
    .replace(/\broads?\b/g, "rd")
    .replace(/\bdrives?\b/g, "dr")
    .replace(/\bparkways?\b/g, "pkwy")
    .replace(/\blanes?\b/g, "ln")
    .replace(/\bcourts?\b/g, "ct")
    .replace(/\bboulevards?\b/g, "blvd")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
