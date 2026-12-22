/**
 * Owner-facing comparable tier headings and stable report order.
 * Stored match_tier values stay strongest | moderate | context.
 */

export type MatchTier = "strongest" | "moderate" | "context";

export const COMPARABLE_TIER_ORDER: MatchTier[] = ["strongest", "moderate", "context"];

export const COMPARABLE_TIER_HEADINGS: Record<MatchTier, string> = {
  strongest: "Strongest Comparable Properties",
  moderate: "Moderate Comparable Properties",
  context: "Context Comparable Properties",
};

export function comparableTierHeading(tier: MatchTier): string {
  return COMPARABLE_TIER_HEADINGS[tier];
}

export function normalizeMatchTier(tier: string | null | undefined): MatchTier {
  if (tier === "strongest" || tier === "moderate" || tier === "context") return tier;
  return "context";
}

export function groupComparablesByTier<T extends { matchTier?: string | null }>(
  comps: T[],
): Record<MatchTier, T[]> {
  const groups: Record<MatchTier, T[]> = {
    strongest: [],
    moderate: [],
    context: [],
  };
  for (const comp of comps) {
    groups[normalizeMatchTier(comp.matchTier)].push(comp);
  }
  return groups;
}

/** Strongest, then Moderate, then Context. Empty tiers omitted. Intra-tier order preserved. */
export function sortComparablesByTier<T extends { matchTier?: string | null }>(comps: T[]): T[] {
  const groups = groupComparablesByTier(comps);
  return COMPARABLE_TIER_ORDER.flatMap((tier) => groups[tier]);
}
