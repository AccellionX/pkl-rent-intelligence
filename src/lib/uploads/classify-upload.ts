import * as XLSX from "xlsx";
import { extractText, getDocumentProxy } from "unpdf";
import type { UploadableSourceType } from "@/lib/extraction/source-types";
import { detectMlsDialectFromText } from "@/lib/extraction/mls-detect";
import type { DocumentSlotId } from "@/lib/uploads/document-slots";

export type ClassifiedUpload = {
  slotId: DocumentSlotId;
  sourceType: UploadableSourceType;
  confidence: "high" | "medium" | "low";
  reason: string;
};

function extensionOf(filename: string): string | null {
  const base = filename.split(/[/\\]/).pop() ?? "";
  const parts = base.toLowerCase().split(".");
  if (parts.length < 2) return null;
  return parts.at(-1) ?? null;
}

function basename(filename: string): string {
  return (filename.split(/[/\\]/).pop() ?? filename).toLowerCase();
}

/** Fast path from typical client export filenames. */
export function classifyUploadByFilename(filename: string): ClassifiedUpload | null {
  const name = basename(filename);
  const ext = extensionOf(filename);

  if (/rentometer/i.test(name)) {
    if (ext === "pdf") {
      return {
        slotId: "rentometer",
        sourceType: "rentometer_pdf",
        confidence: "high",
        reason: "filename_rentometer_pdf",
      };
    }
    if (ext === "xlsx" || ext === "xls") {
      return {
        slotId: "rentometer",
        sourceType: "rentometer_xlsx",
        confidence: "high",
        reason: "filename_rentometer_xlsx",
      };
    }
    return {
      slotId: "rentometer",
      sourceType: "rentometer_csv",
      confidence: "high",
      reason: "filename_rentometer_csv",
    };
  }

  if (/hellodata|hello[_\s-]?data/i.test(name)) {
    return {
      slotId: "hellodata",
      sourceType: "hellodata_pdf",
      confidence: "high",
      reason: "filename_hellodata",
    };
  }

  // Client HelloData exports are often named like the subject only:
  // "855 Providence St.-12-13-2026.pdf" — not "HelloData".
  if (
    ext === "pdf" &&
    !/rentometer|mls|cma|connectmls/i.test(name) &&
    /\d{1,2}[-_/]\d{1,2}[-_/]\d{2,4}/.test(name) &&
    /(st\.?|street|ave|avenue|rd|road|blvd|parkway|pkwy|dr|drive|ln|lane)\b/i.test(
      name,
    )
  ) {
    return {
      slotId: "hellodata",
      sourceType: "hellodata_pdf",
      confidence: "medium",
      reason: "filename_address_dated_pdf_hellodata",
    };
  }

  if (/zillow|listing[_\s-]?performance|rental[_\s-]?manager/i.test(name)) {
    return {
      slotId: "zillow",
      sourceType: "zillow_xlsx",
      confidence: "high",
      reason: "filename_zillow",
    };
  }

  if (/apartment/i.test(name)) {
    return {
      slotId: "apartments",
      sourceType: "apartments_xlsx",
      confidence: "high",
      reason: "filename_apartments",
    };
  }

  if (/connectmls|ct[_\s-]?mls|smartmls/i.test(name)) {
    return {
      slotId: "mls",
      sourceType: "mls_ct_pdf",
      confidence: "high",
      reason: "filename_mls_ct",
    };
  }

  if (/ri[_\s-]?mls|state[_\s-]?wide|statewide/i.test(name)) {
    return {
      slotId: "mls",
      sourceType: "mls_ri_pdf",
      confidence: "high",
      reason: "filename_mls_ri",
    };
  }

  if (/\bmls\b|cma/i.test(name) && (ext === "pdf" || !ext)) {
    return {
      slotId: "mls",
      sourceType: "mls_ri_pdf",
      confidence: "low",
      reason: "filename_mls_ambiguous",
    };
  }

  if (ext === "csv") {
    return {
      slotId: "rentometer",
      sourceType: "rentometer_csv",
      confidence: "medium",
      reason: "extension_csv_default_rentometer",
    };
  }

  return null;
}

function classifyWorkbook(bytes: Uint8Array): ClassifiedUpload | null {
  try {
    const wb = XLSX.read(bytes, { type: "buffer", cellDates: false, raw: false });
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        defval: null,
        raw: false,
      }) as unknown[][];
      const sample = rows
        .slice(0, 40)
        .map((r) => (r ?? []).map((c) => String(c ?? "").toLowerCase()).join("|"))
        .join("\n");

      if (
        sample.includes("property") &&
        sample.includes("impressions") &&
        sample.includes("listing views")
      ) {
        return {
          slotId: "zillow",
          sourceType: "zillow_xlsx",
          confidence: "high",
          reason: "workbook_zillow_headers",
        };
      }
      if (
        /date range:/i.test(sample) ||
        sample.includes("caller phone") ||
        sample.includes("renter email") ||
        sample.includes("ring-to number")
      ) {
        return {
          slotId: "apartments",
          sourceType: "apartments_xlsx",
          confidence: "high",
          reason: "workbook_apartments_headers",
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function classifyPdf(bytes: Uint8Array): Promise<ClassifiedUpload | null> {
  try {
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf, { mergePages: true });
    const joined = Array.isArray(text) ? text.join("\n") : String(text);

    if (
      /HelloData/i.test(joined) ||
      (/Executive Summary/i.test(joined) && /Rent Comps/i.test(joined)) ||
      (/Created by:/i.test(joined) && /Comp Avg/i.test(joined))
    ) {
      return {
        slotId: "hellodata",
        sourceType: "hellodata_pdf",
        confidence: "high",
        reason: "pdf_hellodata_marker",
      };
    }
    if (/Rentometer/i.test(joined)) {
      return {
        slotId: "rentometer",
        sourceType: "rentometer_pdf",
        confidence: "high",
        reason: "pdf_rentometer_marker",
      };
    }

    const dialect = detectMlsDialectFromText(joined);
    if (dialect === "ct_connectmls") {
      return {
        slotId: "mls",
        sourceType: "mls_ct_pdf",
        confidence: "high",
        reason: "pdf_mls_ct",
      };
    }
    if (dialect === "ri_statewide") {
      return {
        slotId: "mls",
        sourceType: "mls_ri_pdf",
        confidence: "high",
        reason: "pdf_mls_ri",
      };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Classify a dropped export into the weekly upload pack.
 * Prefer filename when clear; fall back to workbook/PDF content sniffing.
 */
export async function classifyUploadFile(file: {
  name: string;
  type?: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}): Promise<ClassifiedUpload | null> {
  const byName = classifyUploadByFilename(file.name);
  // High-confidence filenames win. Medium (e.g. dated address PDFs) still
  // gets a content sniff so HelloData vs Rentometer can be corrected.
  if (byName && byName.confidence === "high") return byName;

  const ext = extensionOf(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (ext === "xlsx" || ext === "xls") {
    return classifyWorkbook(bytes) ?? byName;
  }
  if (ext === "pdf") {
    const fromPdf = await classifyPdf(bytes);
    if (fromPdf) return fromPdf;
    return byName;
  }
  if (ext === "csv") {
    return (
      byName ?? {
        slotId: "rentometer",
        sourceType: "rentometer_csv",
        confidence: "medium",
        reason: "extension_csv_default_rentometer",
      }
    );
  }

  return byName;
}
