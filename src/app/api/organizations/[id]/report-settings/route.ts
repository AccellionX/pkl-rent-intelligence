import { z } from "zod";
import { requireOrgMembership } from "@/lib/auth/authorize";
import { requireAuth } from "@/lib/auth/session";
import { parseJsonBody } from "@/lib/api/parse";
import { jsonError, jsonOk } from "@/lib/api/response";
import { notFoundError, validationError } from "@/lib/api/errors";
import { DEFAULT_PDF_FILENAME_TEMPLATE } from "@/lib/pdf/filename-template";
import { isLiveMode } from "@/lib/supabase/env";

type RouteContext = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  pdfFilenameTemplate: z.string().max(180).nullable().optional(),
});

export async function GET(_request: Request, context: RouteContext) {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    const { id } = await context.params;
    const { supabase, user } = await requireAuth();
    await requireOrgMembership(supabase, user, id);

    const { data: org, error } = await supabase
      .from("organizations")
      .select("pdf_filename_template")
      .eq("id", id)
      .maybeSingle();
    if (error) throw validationError("Failed to load settings", error.message);
    if (!org) throw notFoundError("Organization not found");

    return jsonOk({
      pdfFilenameTemplate: org.pdf_filename_template ?? null,
      defaultPdfFilenameTemplate: DEFAULT_PDF_FILENAME_TEMPLATE,
      tokens: [
        "{property}",
        "{unitType}",
        "{periodStart}",
        "{periodEnd}",
        "{version}",
        "{reportId}",
        "{mode}",
      ],
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    const { id } = await context.params;
    const { supabase, user } = await requireAuth();
    await requireOrgMembership(supabase, user, id);
    const body = await parseJsonBody(request, bodySchema);

    const template =
      body.pdfFilenameTemplate === undefined
        ? undefined
        : body.pdfFilenameTemplate?.trim() || null;

    const { data: updated, error } = await supabase
      .from("organizations")
      .update(
        template === undefined ? {} : { pdf_filename_template: template },
      )
      .eq("id", id)
      .select("pdf_filename_template")
      .maybeSingle();
    if (error) throw validationError("Failed to save settings", error.message);
    if (!updated) throw notFoundError("Organization not found");

    return jsonOk({
      pdfFilenameTemplate: updated.pdf_filename_template,
    });
  } catch (error) {
    return jsonError(error);
  }
}