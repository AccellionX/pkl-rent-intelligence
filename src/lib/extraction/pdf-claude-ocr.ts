import Anthropic from "@anthropic-ai/sdk";
import { getAnthropicApiKey } from "@/lib/reports/claude-narrative";

const DEFAULT_MODEL = process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5";
/** Keep request payloads practical for Railway + Anthropic limits. */
const MAX_PDF_BYTES = 18 * 1024 * 1024;

export type PdfClaudeOcrResult =
  | {
      ok: true;
      text: string;
      model: string;
      inputTokens: number | null;
      outputTokens: number | null;
    }
  | {
      ok: false;
      error: string;
      code: "missing_api_key" | "pdf_too_large" | "api_failure" | "empty_text";
    };

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function extractTextContent(content: Anthropic.ContentBlock[]): string {
  const parts: string[] = [];
  for (const block of content) {
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    }
  }
  return parts.join("\n").trim();
}

function formatInstructions(kind: "hellodata" | "mls" | "rentometer" | "generic"): string {
  if (kind === "mls") {
    return [
      "Emit PLAIN TEXT only. Do not use markdown tables, bold, or headings.",
      "Start with a line: Brief Summary of Compared Listings",
      "Then Status: Active",
      "Then one listing per line using this exact shape:",
      "MLS# <id> | <MM/DD/YYYY> | <address> | <type> | <sqft> | <beds> | <baths or blank> | $<rent> | <DOM>",
      "Example: MLS# 1429098 | 11/24/2026 | 1050 South Broadway Street | Apartment | 750 | 1 |  | $1800 | 9",
      "Include Photo Gallery detail pages when present with lines:",
      "Photo Gallery",
      "List Price: $<rent>",
      "<address> MLS #: <id>",
      "Preserve every MLS number, rent, address, beds, baths, sqft, and DOM. Do not invent values.",
    ].join("\n");
  }
  if (kind === "hellodata") {
    return [
      "Emit PLAIN TEXT only. Do not use markdown tables, bold, bullets, or numbered lists.",
      "Include cover lines:",
      "Executive Summary",
      "<subject property name>",
      "<subject street address>",
      "Report Date: <MM/DD/YYYY>",
      "Then include the date range if shown (MM/DD/YYYY - MM/DD/YYYY).",
      "Before comparable cards emit exactly:",
      "Rent Comps",
      "Benchmark your property against nearby comps.",
      "For the subject card use the property name alone on one line (no distance).",
      "For each comparable card use:",
      "<Building Name> (<miles> mi)",
      "<street address>",
      "<City, ST ZIP>",
      "<management company if shown>",
      "Similarity <n>%",
      "Leased <n>%",
      "Exposure <n>%",
      "Year Built <yyyy>",
      "# Units <n>",
      "Stories <n>",
      "Property Website: <host or URL when shown>",
      "Then unit-type lines exactly like:",
      "Studio",
      "1 BR $2119 822 $2.58",
      "2 BR $2592 875 $2.96",
      "Use a bare label (Studio / 1 BR / 2 BR) when that row is blank.",
      "If a Unit Type Metrics / Days on Market section exists, emit:",
      "Unit Type Metrics",
      "1 BRs Trailing 1 Month",
      "# Listings <n>",
      "Days on Market <n>",
      "Avg Sqft <n> ft²",
      "Asking Rent / PSF $<rent> / $<psf>",
      "Effective Rent / PSF $<rent> / $<psf>",
      "Repeat for Studio / 2 BRs / 3 BRs when present.",
      "If a Rents by Unit Type table exists, emit the header then one plain line per building with ALL numeric columns in order:",
      "Rents by Unit Type",
      "# Leased # Active Days on Mkt Min SF Avg SF Max SF Min Rent Avg Rent Max Rent Avg PSF NER NER PSF Concession % Trend",
      "<Building Name> <leased> <active> <daysOnMkt> <minSf> <avgSf> <maxSf> $<minRent> $<avgRent> $<maxRent> $<avgPsf> …",
      "Preserve each building's Days on Mkt exactly. Do not replace it with Unit Type Metrics market averages.",
      "If a Report Map section exists, keep building name, full address, Year Built, Number of Units, Distance, Similarity.",
      "IMPORTANT: For every building card, if amenity icons OR text labels are visible (pool, gym/fitness, washer/dryer, laundry, parking, pets, elevator, clubhouse, balcony, package room), emit exactly one line after the Stories line:",
      "Amenities: Pool; Fitness center; In-unit washer/dryer",
      "Only list amenities visibly shown on that card. Never invent amenities from the property name. If none are visible, omit the Amenities line.",
      "Do not invent values. Leave blank rows blank.",
    ].join("\n");
  }
  if (kind === "rentometer") {
    return [
      "Emit PLAIN TEXT only. No markdown.",
      "Preserve addresses, beds, baths, rents, sqft, and any summary statistics in reading order.",
      "Keep table rows as one listing per line with clear separators.",
      "Do not invent values.",
    ].join("\n");
  }
  return [
    "Emit PLAIN TEXT only. No markdown tables or bold.",
    "Transcribe all readable rental-market text in reading order.",
    "Preserve addresses, rents, sqft, beds/baths, dates, and table rows.",
    "Do not invent values.",
  ].join("\n");
}

/**
 * Recover readable text from scanned / image-only PDFs via Claude document vision.
 * Used when unpdf text extraction is unusable so staff do not re-export files.
 */
export async function recoverPdfTextWithClaude(opts: {
  bytes: Uint8Array;
  filename?: string;
  kind: "hellodata" | "mls" | "rentometer" | "generic";
}): Promise<PdfClaudeOcrResult> {
  const apiKey = getAnthropicApiKey();
  if (!apiKey) {
    return {
      ok: false,
      code: "missing_api_key",
      error: "AI document reading is currently unavailable.",
    };
  }

  if (opts.bytes.byteLength === 0) {
    return {
      ok: false,
      code: "api_failure",
      error: "PDF bytes were empty before automatic reading.",
    };
  }

  if (opts.bytes.byteLength > MAX_PDF_BYTES) {
    return {
      ok: false,
      code: "pdf_too_large",
      error: "This PDF is too large for automatic reading. Try a shorter export.",
    };
  }

  const client = new Anthropic({ apiKey });
  const kindHint =
    opts.kind === "hellodata"
      ? "This is a HelloData rent comps / market report PDF."
      : opts.kind === "mls"
        ? "This is an MLS comparable market analysis (CMA) PDF."
        : opts.kind === "rentometer"
          ? "This is a Rentometer rental comps PDF."
          : "This is a rental market source PDF.";

  const messages: Anthropic.MessageCreateParams["messages"] = [
    {
      role: "user",
      content: [
        {
          type: "document",
          source: {
            type: "base64",
            media_type: "application/pdf",
            data: uint8ToBase64(opts.bytes),
          },
        },
        {
          type: "text",
          text: [
            kindHint,
            "Transcribe ALL readable text from every page in reading order.",
            formatInstructions(opts.kind),
            opts.filename ? `Filename hint: ${opts.filename}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    },
  ];

  const maxAttempts = 3;
  let lastError = "AI document reading failed";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // Large PDFs can exceed the non-streaming 10-minute estimate; stream and finalize.
      const stream = client.messages.stream({
        model: DEFAULT_MODEL,
        max_tokens: 32000,
        messages,
      });
      const response = await stream.finalMessage();

      const text = extractTextContent(response.content);
      if (!text || text.length < 40) {
        return {
          ok: false,
          code: "empty_text",
          error: "Automatic reading returned no usable text from this PDF.",
        };
      }

      return {
        ok: true,
        text,
        model: DEFAULT_MODEL,
        inputTokens: response.usage?.input_tokens ?? null,
        outputTokens: response.usage?.output_tokens ?? null,
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "AI document reading failed";
      const retryable = /rate_limit|overloaded|timeout|temporar|529|430|streaming is required/i.test(
        lastError,
      );
      if (!retryable || attempt === maxAttempts) break;
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }

  return {
    ok: false,
    code: "api_failure",
    error: lastError,
  };
}
