/**
 * Bump when the printable layout changes so approved snapshots are re-locked
 * and final PDFs are not silently replayed from an older renderer.
 */
export const PDF_LAYOUT_VERSION = "855-gold-v14-numbered-roadmap";

/**
 * Exact tokens from the 855 Providence gold HTML/PDF
 * (`855-providence-2br-pricing-report.html`).
 */
export const PDF_BRAND = {
  navy: { r: 0x15, g: 0x22, b: 0x4b }, // #15224B
  navy2: { r: 0x2a, g: 0x3a, b: 0x6e }, // #2A3A6E
  gold: { r: 0x5c, g: 0x45, b: 0x12 }, // recommendation ink #5C4512
  ink: { r: 0x1b, g: 0x1d, b: 0x22 }, // #1B1D22
  muted: { r: 0x6f, g: 0x73, b: 0x7a }, // #6F737A
  muted2: { r: 0xa3, g: 0xa7, b: 0xae }, // #A3A7AE
  line: { r: 0xdd, g: 0xe0, b: 0xe5 }, // #DDE0E5
  surface: { r: 0xf2, g: 0xf4, b: 0xf7 }, // #F2F4F7 band
  highlight: { r: 0xf5, g: 0xef, b: 0xe0 }, // #F5EFE0
  highlightInk: { r: 0x5c, g: 0x45, b: 0x12 }, // #5C4512
  good: { r: 0x2e, g: 0x6e, b: 0x52 }, // strongest #2E6E52
  moderate: { r: 0x7a, g: 0x5a, b: 0x1a }, // #7A5A1A
  context: { r: 0x6f, g: 0x73, b: 0x7a }, // #6F737A
  white: { r: 255, g: 255, b: 255 },
  danger: { r: 180, g: 40, b: 40 },
  company: "PKL Management LLC",
  product: "PKL Rent Intelligence",
  pageFormat: "letter" as const,
  /** Reference 855 PDF is US Letter (612×792 pt). */
  pageSizePt: { width: 612, height: 792 },
  /** Gold HTML wrap uses ~0.7–0.8" margins visually. */
  marginPt: 42,
};

/**
 * Documentation of the 855 gold hierarchy (renderers implement this imperatively):
 * 1) Cover + subject photos + property facts + amenities + available units
 * 2) Recommendation + narrative + chart + KPIs
 * 3) Comparables table + methodology
 * 4+) Comp cards by tier, then excluded / weekly / tours / sources
 */
export const PDF_SECTION_ORDER = [
  "cover_subject_photos_units",
  "recommendation_narrative_chart",
  "comps_table_methodology",
  "comp_cards_strongest",
  "comp_cards_moderate",
  "comp_cards_context",
  "excluded_and_weekly",
  "tours_actions_sources",
] as const;
