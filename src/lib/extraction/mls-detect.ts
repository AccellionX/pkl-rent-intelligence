import type { MlsDialect, MlsParseResult } from "./mls-types";
import { MLS_RI_PARSER_VERSION } from "./mls-types";
import { parseCtMlsPdfBuffer } from "./mls-ct-pdf";
import { parseRiMlsPdfBuffer } from "./mls-ri-pdf";
import { recoverPdfTextWithClaude } from "./pdf-claude-ocr";
import { assessExtractedPdfText } from "./pdf-text-quality";
import type { ExtractionWarning } from "./types";
import { extractText, getDocumentProxy } from "unpdf";

export function detectMlsDialectFromText(text: string): MlsDialect {
  if (/connectMLS/i.test(text) || /SmartMLS/i.test(text)) return "ct_connectmls";
  if (
    /NY State Alliance of MLS/i.test(text) ||
    /Brief Summary of Compared Listings/i.test(text) ||
    /State-Wide MLS|Rhode Island/i.test(text)
  ) {
    return "ri_statewide";
  }
  if (/Listing ID:\s*\d{8}/i.test(text) && /Norwich,\s*CT/i.test(text)) {
    return "ct_connectmls";
  }
  if (/MLS\s*#:\s*\d{7}/i.test(text) && /Photo Gallery/i.test(text)) {
    return "ri_statewide";
  }
  return "unknown";
}

export async function detectMlsDialectFromPdf(
  bytes: Uint8Array,
): Promise<MlsDialect> {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  const joined = Array.isArray(text) ? text.join("\n") : String(text);
  return detectMlsDialectFromText(joined);
}

async function parseWithDialect(
  opts: {
    filename: string;
    bytes: Uint8Array;
    dialectHint?: "mls_ri_pdf" | "mls_ct_pdf" | null;
    preextractedText?: string | null;
  },
  dialect: MlsDialect,
): Promise<MlsParseResult> {
  if (dialect === "ct_connectmls") {
    return parseCtMlsPdfBuffer(opts);
  }
  if (dialect === "ri_statewide") {
    return parseRiMlsPdfBuffer(opts);
  }

  // Fallback: try CT then RI and pick the richer parse
  const ct = await parseCtMlsPdfBuffer(opts);
  const ri = await parseRiMlsPdfBuffer(opts);
  if (ct.listings.length >= ri.listings.length && ct.listings.length > 0) {
    return {
      ...ct,
      warnings: [
        ...ct.warnings,
        {
          code: "dialect_uncertain",
          message: "MLS dialect was uncertain; used CT connectMLS parser heuristic",
        },
      ],
    };
  }
  return {
    ...ri,
    warnings: [
      ...ri.warnings,
      ...(ri.listings.length === 0
        ? []
        : [
            {
              code: "dialect_uncertain" as const,
              message: "MLS dialect was uncertain; used RI State-Wide MLS parser heuristic",
            },
          ]),
    ],
  };
}

export async function parseMlsPdfBuffer(opts: {
  filename: string;
  bytes: Uint8Array;
  dialectHint?: "mls_ri_pdf" | "mls_ct_pdf" | null;
}): Promise<MlsParseResult> {
  const pdf = await getDocumentProxy(opts.bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  let joined = Array.isArray(text) ? text.join("\n") : String(text ?? "");
  const quality = assessExtractedPdfText(joined);
  const recoveryWarnings: ExtractionWarning[] = [];
  let preextractedText: string | null = null;

  if (!quality.usable) {
    const recovered = await recoverPdfTextWithClaude({
      bytes: opts.bytes,
      filename: opts.filename,
      kind: "mls",
    });
    if (recovered.ok) {
      joined = recovered.text;
      preextractedText = recovered.text;
      recoveryWarnings.push({
        code: "ai_text_recovery",
        message: "Recovered readable text from an image-based MLS PDF automatically.",
      });
    } else {
      let dialect: MlsDialect = "unknown";
      if (opts.dialectHint === "mls_ri_pdf") dialect = "ri_statewide";
      else if (opts.dialectHint === "mls_ct_pdf") dialect = "ct_connectmls";
      return {
        dialect,
        parserVersion: MLS_RI_PARSER_VERSION,
        pageCount: pdf.numPages ?? 0,
        summary: {
          dialect,
          reportDate: null,
          preparedBy: null,
          activeCount: null,
          averageListRent: null,
          notes: [],
        },
        listings: [],
        warnings: [
          {
            code: "ai_text_recovery_failed",
            message:
              recovered.code === "missing_api_key"
                ? "Could not read this MLS PDF automatically right now. Please try again shortly."
                : "Could not read this MLS PDF automatically. Please try uploading again.",
          },
        ],
        dedupedMlsNumbers: [],
      };
    }
  }

  let dialect: MlsDialect = "unknown";
  if (opts.dialectHint === "mls_ri_pdf") dialect = "ri_statewide";
  else if (opts.dialectHint === "mls_ct_pdf") dialect = "ct_connectmls";
  else dialect = detectMlsDialectFromText(joined);

  const parsed = await parseWithDialect(
    {
      filename: opts.filename,
      bytes: opts.bytes,
      dialectHint: opts.dialectHint,
      preextractedText,
    },
    dialect,
  );

  return {
    ...parsed,
    warnings: [...recoveryWarnings, ...parsed.warnings],
  };
}

export default parseMlsPdfBuffer;
