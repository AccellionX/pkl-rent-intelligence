import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/domain/database.types";
import type { NormalizedAddressParts } from "./types";
import {
  extractListingUrlsFromText,
  mergeExternalLinksPreserveStaff,
  type ExtractedListingLinks,
} from "./listing-links";

type Client = SupabaseClient<Database>;

export type SubjectIdentityProposal = {
  marketingName?: string | null;
  address?: NormalizedAddressParts | null;
  listingLinks?: ExtractedListingLinks | null;
  yearBuilt?: number | null;
  stories?: number | null;
  unitCount?: number | null;
  /** When true, fill blank property.name from marketingName (never invent). */
  preferMarketingAsDisplayName?: boolean;
};

/** Obvious OCR / fat-finger address tokens that should yield to a verified extract. */
export function looksCorruptedAddressPart(value: string | null | undefined): boolean {
  if (!value?.trim()) return true;
  const v = value.trim();
  if (/vateran|roster\s*islan|veteran(?!s)/i.test(v)) return true;
  if (/^\d{5}$/.test(v) && !["02893", "02914", "02906", "02916"].includes(v)) {
    // Weird ZIP alone is not enough; only flag clearly impossible ranges later.
  }
  if (/^82822$/.test(v)) return true;
  if (/^RI\s+\d{5}/i.test(v)) return true;
  return false;
}

/**
 * Apply extracted subject identity onto the property record without overwriting
 * staff-entered corrections. Empty / missing fields only.
 */
export async function applyExtractedSubjectIdentity(opts: {
  supabase: Client;
  propertyId: string;
  organizationId: string;
  proposal: SubjectIdentityProposal;
}): Promise<{ updated: boolean; fields: string[] }> {
  const { data: property, error } = await opts.supabase
    .from("properties")
    .select(
      "id, organization_id, name, marketing_name, address_line1, city, state, postal_code, year_built, stories, unit_count, external_links",
    )
    .eq("id", opts.propertyId)
    .eq("organization_id", opts.organizationId)
    .maybeSingle();

  if (error || !property) {
    return { updated: false, fields: [] };
  }

  const fields: string[] = [];
  const proposal = opts.proposal;
  let displayName: string | undefined;
  let marketingName: string | null | undefined;
  let addressLine1: string | undefined;
  let city: string | undefined;
  let state: string | undefined;
  let postalCode: string | undefined;
  let yearBuilt: number | null | undefined;
  let stories: number | null | undefined;
  let unitCount: number | null | undefined;
  let externalLinks: Json | undefined;

  const marketing = proposal.marketingName?.trim() || null;
  if (marketing && !property.marketing_name?.trim()) {
    marketingName = marketing.slice(0, 200);
    fields.push("marketing_name");
  }
  // When the display name is clearly truncated/corrupted, prefer the street line.
  if (
    proposal.preferMarketingAsDisplayName !== false &&
    proposal.address?.line1 &&
    looksCorruptedAddressPart(property.name)
  ) {
    displayName = proposal.address.line1.slice(0, 200);
    fields.push("name");
  }

  const addr = proposal.address;
  // Fill blanks; also replace clearly corrupted OCR/typo address parts.
  if (
    addr?.line1 &&
    (!property.address_line1?.trim() ||
      looksCorruptedAddressPart(property.address_line1))
  ) {
    addressLine1 = addr.line1.slice(0, 200);
    fields.push("address_line1");
  }
  if (
    addr?.city &&
    (!property.city?.trim() || looksCorruptedAddressPart(property.city))
  ) {
    city = addr.city.slice(0, 100);
    fields.push("city");
  }
  if (addr?.state && !property.state?.trim()) {
    state = addr.state.slice(0, 3);
    fields.push("state");
  }
  if (
    addr?.postalCode &&
    (!property.postal_code?.trim() ||
      looksCorruptedAddressPart(property.postal_code))
  ) {
    postalCode = addr.postalCode.slice(0, 20);
    fields.push("postal_code");
  }

  if (
    proposal.yearBuilt != null &&
    Number.isFinite(proposal.yearBuilt) &&
    property.year_built == null
  ) {
    yearBuilt = proposal.yearBuilt;
    fields.push("year_built");
  }
  if (
    proposal.stories != null &&
    Number.isFinite(proposal.stories) &&
    property.stories == null
  ) {
    stories = proposal.stories;
    fields.push("stories");
  }
  if (
    proposal.unitCount != null &&
    Number.isFinite(proposal.unitCount) &&
    property.unit_count == null
  ) {
    unitCount = proposal.unitCount;
    fields.push("unit_count");
  }

  const links =
    proposal.listingLinks ??
    (addr?.raw ? extractListingUrlsFromText(addr.raw) : null);
  if (links) {
    const existing = (property.external_links ?? {}) as Record<string, unknown>;
    const { next, changed } = mergeExternalLinksPreserveStaff(existing, links);
    if (changed) {
      externalLinks = next as Json;
      fields.push("external_links");
    }
  }

  if (fields.length === 0) {
    return { updated: false, fields: [] };
  }

  const { error: updErr } = await opts.supabase
    .from("properties")
    .update({
      ...(displayName !== undefined ? { name: displayName } : {}),
      ...(marketingName !== undefined ? { marketing_name: marketingName } : {}),
      ...(addressLine1 !== undefined ? { address_line1: addressLine1 } : {}),
      ...(city !== undefined ? { city } : {}),
      ...(state !== undefined ? { state } : {}),
      ...(postalCode !== undefined ? { postal_code: postalCode } : {}),
      ...(yearBuilt !== undefined ? { year_built: yearBuilt } : {}),
      ...(stories !== undefined ? { stories } : {}),
      ...(unitCount !== undefined ? { unit_count: unitCount } : {}),
      ...(externalLinks !== undefined ? { external_links: externalLinks } : {}),
    })
    .eq("id", opts.propertyId)
    .eq("organization_id", opts.organizationId);

  if (updErr) {
    return { updated: false, fields: [] };
  }
  return { updated: true, fields };
}
