/**
 * Owner-facing comparable commentary vs internal review notes.
 *
 * Internal review reasons stay on comparable_unit_data.notes / review_decisions.
 * Only explicitly designated owner_facing_notes may appear in PDF/DOCX.
 * Ambiguous legacy notes are withheld from new owner-facing exports.
 */

const INTERNAL_NOTE_PART_RE = [
  /^\[\d{4}-\d{2}-\d{2}/,
  /^DOM\s/i,
  /Created from reviewed/i,
  /Staff comparable review/i,
  /Accepted during comparable review/i,
  /^Bulk accepted$/i,
  /^Bulk excluded$/i,
  /Excluded during comparable review/i,
  /Excluded during review/i,
  /Updated comparable review/i,
  /Staff updated listing days on market/i,
  /Accepted unit-type market average/i,
  /Excluded unit-type market average/i,
  /review-only until approved/i,
  /^No .+ available$/i,
  /do not match unit type/i,
];

/** True when a note fragment is clearly an internal review/audit stamp. */
export function isInternalReviewNotePart(part: string): boolean {
  const trimmed = part.trim();
  if (!trimmed) return true;
  return INTERNAL_NOTE_PART_RE.some((re) => re.test(trimmed));
}

/**
 * Legacy stripper: remove known internal stamps from a combined notes string.
 * Remaining text is still treated as ambiguous unless explicitly published.
 */
export function stripInternalReviewStamps(notes: string | null | undefined): string | null {
  if (!notes?.trim()) return null;
  const cleaned = notes
    .split(" · ")
    .map((p) => p.trim())
    .filter((p) => p && !isInternalReviewNotePart(p))
    .join(" · ")
    .trim();
  return cleaned || null;
}

/**
 * Resolve commentary for owner-facing PDF/DOCX assembly.
 * Prefer explicit owner_facing_notes. Never auto-promote ambiguous legacy notes.
 */
export function resolveOwnerFacingComparableNotes(opts: {
  ownerFacingNotes?: string | null;
  /** Legacy / internal notes — used only when allowLegacyPromotion is true (tests/tools). */
  internalNotes?: string | null;
  /** Unsafe: promote stripped legacy text. Default false for production exports. */
  allowLegacyPromotion?: boolean;
}): string | null {
  const explicit = opts.ownerFacingNotes?.trim();
  if (explicit) return explicit;

  if (!opts.allowLegacyPromotion) return null;

  return stripInternalReviewStamps(opts.internalNotes);
}

/** Pull a public listing URL staff already stored in comparable notes. */
export function listingUrlFromComparableNotes(
  notes: string | null | undefined,
): string | null {
  if (!notes) return null;
  const m = notes.match(/\bWebsite:\s*(https?:\/\/\S+)/i);
  return m?.[1] ?? null;
}
