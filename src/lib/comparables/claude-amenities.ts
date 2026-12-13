import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicApiKey } from "@/lib/reports/claude-narrative";
import { parseHelloDataAmenitiesFromBlock } from "@/lib/extraction/hellodata-amenities";

const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5";

export type ClaudeAmenityExtraction = {
  communityAmenities: string[];
  unitAmenities: string[];
  model: string | null;
  usedClaude: boolean;
};

function parseJsonList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim());
}

/**
 * Merge deterministic HelloData parsing with a short Claude pass over the same
 * source text (listing snippets embedded in HelloData cards). Never invent facts.
 */
export async function extractComparableAmenities(opts: {
  rawBlock: string;
  propertyName?: string | null;
}): Promise<ClaudeAmenityExtraction> {
  const deterministic = parseHelloDataAmenitiesFromBlock(opts.rawBlock);
  const key = getAnthropicApiKey();
  if (!key) {
    return { ...deterministic, model: null, usedClaude: false };
  }

  try {
    const client = new Anthropic({ apiKey: key });
    const userPayload = {
      propertyName: opts.propertyName ?? null,
      sourceText: opts.rawBlock.slice(0, 6000),
      alreadyExtracted: deterministic,
    };
    const response = await client.messages.create({
      model: DEFAULT_MODEL,
      max_tokens: 600,
      temperature: 0,
      system: [
        "You extract building and in-unit amenities from uploaded source-document text only.",
        "Use ONLY amenities explicitly written in sourceText (including Amenities: lines and icon captions transcribed in that text).",
        "Do not browse websites, do not use outside knowledge, and do not infer from the property name or location.",
        "Return strict JSON: {\"communityAmenities\":string[],\"unitAmenities\":string[]}.",
        "Community = shared building amenities; unit = in-unit features.",
        "Merge with alreadyExtracted without duplicates; do not remove valid items.",
      ].join(" "),
      messages: [
        {
          role: "user",
          content: JSON.stringify(userPayload),
        },
      ],
    });
    const text = response.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) {
      return { ...deterministic, model: DEFAULT_MODEL, usedClaude: false };
    }
    const parsed = JSON.parse(match[0]) as {
      communityAmenities?: unknown;
      unitAmenities?: unknown;
    };
    const communityAmenities = [
      ...deterministic.communityAmenities,
      ...parseJsonList(parsed.communityAmenities),
    ];
    const unitAmenities = [
      ...deterministic.unitAmenities,
      ...parseJsonList(parsed.unitAmenities),
    ];
    const uniq = (items: string[]) => {
      const seen = new Set<string>();
      return items.filter((i) => {
        const k = i.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };
    return {
      communityAmenities: uniq(communityAmenities),
      unitAmenities: uniq(unitAmenities),
      model: DEFAULT_MODEL,
      usedClaude: true,
    };
  } catch {
    return { ...deterministic, model: DEFAULT_MODEL, usedClaude: false };
  }
}