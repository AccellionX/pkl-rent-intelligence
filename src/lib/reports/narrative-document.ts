import { narrativeDocumentSchema } from "./narrative-schema";
import type { NarrativeDocument, NarrativeSections } from "./types";

const MARKER = "---pkl-narrative-v1---";

export function emptySections(): NarrativeSections {
  return {
    pricingExplanation: "",
    compComparison: "",
    marketContext: "",
    weeklyPerformance: "",
    suggestedActions: "",
  };
}

export function sectionsToPlainText(sections: NarrativeSections): string {
  return narrativeSectionBlocks(sections)
    .map((b) => b.paragraphs.join("\n\n"))
    .filter(Boolean)
    .join("\n\n");
}

export const NARRATIVE_SECTION_LABELS: Array<{
  key: keyof NarrativeSections;
  title: string;
}> = [
  { key: "pricingExplanation", title: "Pricing rationale" },
  { key: "compComparison", title: "Comparable positioning" },
  { key: "marketContext", title: "Market context" },
  { key: "weeklyPerformance", title: "Weekly performance" },
  { key: "suggestedActions", title: "Recommended actions" },
];

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Collapse OCR / CID-font "s p a c e d" letter runs into normal words.
 * Example: "Z i l l o w" → "Zillow", "2 0 2 6" → "2026".
 */
export function collapseSpacedOutLetters(text: string): string {
  return text.replace(/\b(?:[\p{L}\p{N}]\s+){2,}[\p{L}\p{N}]\b/gu, (m) =>
    m.replace(/\s+/g, ""),
  );
}

/** Normalize characters that render poorly in Helvetica/jsPDF. */
export function normalizeNarrativeText(text: string): string {
  return collapseSpacedOutLetters(
    text
      .replace(/\u2019/g, "'")
      .replace(/\u2018/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013|\u2014/g, "-")
      // Arrows often corrupt to "!'" in Helvetica / copy-paste; use ASCII.
      .replace(/\u2192|\u2794|\u00BB/g, " to ")
      .replace(/\s*!'+\s*/g, " to ")
      .replace(/\u00A0/g, " ")
      .replace(/\t/g, " ")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[ \t]{2,}/g, " "),
  );
}

export function narrativeSectionBlocks(
  sections: NarrativeSections,
): Array<{ title: string; paragraphs: string[] }> {
  return NARRATIVE_SECTION_LABELS.map(({ key, title }) => {
    const raw = sections[key]?.trim();
    if (!raw) return null;
    const paragraphs = splitParagraphs(normalizeNarrativeText(raw));
    return paragraphs.length ? { title, paragraphs } : null;
  }).filter((b): b is { title: string; paragraphs: string[] } => Boolean(b));
}

export function serializeNarrativeDocument(doc: NarrativeDocument): string {
  return `${MARKER}\n${JSON.stringify(doc)}`;
}

export function parseNarrativeDocument(
  raw: string | null | undefined,
): NarrativeDocument | null {
  if (!raw) return null;
  const idx = raw.indexOf(MARKER);
  if (idx < 0) {
    // Legacy plain-text draft — wrap as a single-section editable document.
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const sections = {
      ...emptySections(),
      pricingExplanation: trimmed,
    };
    return {
      schemaVersion: 1,
      status: "edited",
      sections,
      originalSections: sections,
      inputFingerprint: "legacy",
      model: null,
      generatedAt: new Date(0).toISOString(),
      approvedAt: null,
      approvedBy: null,
      editedBy: null,
      userEdited: true,
      agentWeeklyCommentsRef: null,
      warnings: ["Legacy plain-text narrative wrapped for editing"],
    };
  }
  const jsonPart = raw.slice(idx + MARKER.length).trim();
  try {
    const parsed = narrativeDocumentSchema.parse(JSON.parse(jsonPart));
    return parsed;
  } catch {
    return null;
  }
}

export function mergePreservingUserEdits(
  previous: NarrativeDocument | null,
  nextSections: NarrativeSections,
  preserveUserEdits: boolean,
): NarrativeSections {
  if (!preserveUserEdits || !previous?.userEdited) return nextSections;
  const out = { ...nextSections };
  const keys = Object.keys(nextSections) as (keyof NarrativeSections)[];
  for (const key of keys) {
    const prior = previous.sections[key]?.trim();
    const original = previous.originalSections[key]?.trim();
    // Keep user text when it diverged from the original AI draft.
    if (prior && prior !== original) {
      out[key] = previous.sections[key];
    }
  }
  return out;
}
