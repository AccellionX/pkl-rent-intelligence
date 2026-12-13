import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/domain/database.types";

function sanitizeDriveNamePart(value: string, max = 80): string {
  return value
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max) || "Report";
}

export const DEFAULT_PDF_FILENAME_TEMPLATE =
  "{property} — {unitType} — {periodEnd} — v{version} — {reportId}.pdf";

export type PdfFilenameContext = {
  propertyName: string;
  unitTypeLabel: string;
  periodStart: string;
  periodEnd: string;
  version: number;
  reportId?: string | null;
  mode?: "draft" | "final";
};

const TOKEN_RE = /\{([a-zA-Z]+)\}/g;

export function renderPdfFilename(
  template: string | null | undefined,
  ctx: PdfFilenameContext,
): string {
  const tpl = template?.trim() || DEFAULT_PDF_FILENAME_TEMPLATE;
  const reportShort = ctx.reportId
    ? sanitizeDriveNamePart(ctx.reportId.replace(/-/g, "").slice(0, 8), 8)
    : "";
  const replacements: Record<string, string> = {
    property: sanitizeDriveNamePart(ctx.propertyName, 60),
    unitType: sanitizeDriveNamePart(ctx.unitTypeLabel, 40),
    periodStart: sanitizeDriveNamePart(ctx.periodStart, 16),
    periodEnd: sanitizeDriveNamePart(ctx.periodEnd, 16),
    version: String(ctx.version),
    reportId: reportShort,
    mode: ctx.mode ?? "final",
  };
  let out = tpl.replace(TOKEN_RE, (_full, key: string) => replacements[key] ?? "");
  out = out
    .replace(/\s+—\s+—/g, " — ")
    .replace(/\s+—\s+\.pdf$/i, ".pdf")
  .replace(/\s{2,}/g, " ")
    .trim();
  out = sanitizeDriveNamePart(out, 180);
  if (!out.toLowerCase().endsWith(".pdf")) {
    out = `${out}.pdf`;
  }
  return out;
}

export async function resolveReportPdfFilename(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  ctx: PdfFilenameContext,
): Promise<string> {
  const { data } = await supabase
    .from("organizations")
    .select("pdf_filename_template")
    .eq("id", organizationId)
    .maybeSingle();
  return renderPdfFilename(data?.pdf_filename_template, ctx);
}