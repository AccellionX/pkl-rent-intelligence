import type { SupabaseClient } from "@supabase/supabase-js";
import { requireOrgMembership } from "@/lib/auth/authorize";
import { requireAuth } from "@/lib/auth/session";
import { jsonError } from "@/lib/api/response";
import { notFoundError, validationError } from "@/lib/api/errors";
import { renderCanonicalReportDocx } from "@/lib/docx/render-report-docx";
import { collectReportPhotosForPdf } from "@/lib/photos/collect-for-pdf";
import { loadReportPhotosForPdf } from "@/lib/photos/load-for-pdf";
import { assertNoClientProspectPii } from "@/lib/privacy/client-report-payload";
import { assembleReportPayload } from "@/lib/reports/assemble";
import type { CanonicalReportPayload } from "@/lib/reports/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/domain/database.types";
import { isLiveMode } from "@/lib/supabase/env";

type RouteContext = { params: Promise<{ id: string }> };
type Client = SupabaseClient<Database>;

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function attachmentDisposition(filename: string): string {
  const cleaned = filename.replace(/[\r\n"]/g, "").slice(0, 180) || "Pricing-report.docx";
  const ascii = cleaned.replace(/[^\x20-\x7E]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(cleaned)}`;
}

async function renderDocxResponse(opts: {
  supabase: Client;
  payload: CanonicalReportPayload;
}): Promise<Response> {
  const { supabase, payload } = opts;
  try {
    assertNoClientProspectPii(payload);
  } catch {
    throw validationError(
      "This report includes contact details that cannot be included in a client file.",
    );
  }

  let photoDataUrls: Record<string, string> = {};
  try {
    const photos = collectReportPhotosForPdf(payload);
    if (photos.length) {
      let photoClient: Client = supabase;
      try {
        photoClient = createSupabaseAdminClient();
      } catch {
        photoClient = supabase;
      }
      const loaded = await loadReportPhotosForPdf(photoClient, photos);
      photoDataUrls = loaded.urls;
    }
  } catch (photoError) {
    console.error(
      "[docx] photographs unavailable",
      photoError instanceof Error ? photoError.name : "error",
    );
  }

  try {
    const {
      applyResolvedMapToPayload,
      resolveComparableMapForPayload,
    } = await import("@/lib/maps/resolve-report-map");
    let mapClient: Client = supabase;
    try {
      mapClient = createSupabaseAdminClient();
    } catch {
      mapClient = supabase;
    }
    const map = await resolveComparableMapForPayload({
      supabase: mapClient,
      payload,
    });
    applyResolvedMapToPayload(payload, map);
  } catch (mapError) {
    console.error(
      "[docx] comparable map skipped",
      mapError instanceof Error ? mapError.name : "error",
    );
  }

  let rendered: { bytes: Uint8Array; filenameHint: string };
  try {
    rendered = await renderCanonicalReportDocx({
      payload,
      photoDataUrls,
      mapSvg: payload.comparableMap?.svg ?? null,
      mapUnmapped: (payload.comparableMap?.unmapped ?? []).map((item) => ({
        label: item.label,
        reason: item.reason,
      })),
    });
  } catch (renderError) {
    console.error(
      "[docx] render failed",
      renderError instanceof Error ? renderError.name : "error",
    );
    throw validationError("Could not create the Word report. Download the PDF instead.");
  }

  return new Response(Buffer.from(rendered.bytes), {
    status: 200,
    headers: {
      "Content-Type": DOCX_MIME,
      "Content-Disposition": attachmentDisposition(rendered.filenameHint),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Draft Word file from live assembly (does not read or mutate snapshots).
 * Mirrors draft PDF so staff can preview owner-facing commentary before finalize.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    const { id } = await context.params;
    const { supabase, user } = await requireAuth();
    const body = await request.json().catch(() => ({}));
    const mode = body?.mode === "final" ? "final" : "draft";
    if (mode !== "draft") {
      throw validationError("Use Download Word for finalized reports, or mode=draft for a live preview.");
    }

    const { data: report, error } = await supabase
      .from("report_runs")
      .select("id, organization_id, status")
      .eq("id", id)
      .maybeSingle();
    if (error) throw validationError("Could not load this report. Please try again.");
    if (!report) throw notFoundError("Report not found");
    await requireOrgMembership(supabase, user, report.organization_id);

    const payload = await assembleReportPayload(supabase, id);
    return await renderDocxResponse({ supabase, payload });
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * Word file rendered from the latest approved snapshot payload.
 * Allowed once a final PDF is stored, or the report is already sent / saved.
 * Does not modify the snapshot.
 *
 * Pass ?mode=draft to render from live assembly instead (preview only).
 */
export async function GET(request: Request, context: RouteContext) {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    const { id } = await context.params;
    const { supabase, user } = await requireAuth();
    const draft = new URL(request.url).searchParams.get("mode") === "draft";

    const { data: report, error } = await supabase
      .from("report_runs")
      .select("id, organization_id, status")
      .eq("id", id)
      .maybeSingle();
    if (error) throw validationError("Could not load this report. Please try again.");
    if (!report) throw notFoundError("Report not found");
    await requireOrgMembership(supabase, user, report.organization_id);

    if (draft) {
      const payload = await assembleReportPayload(supabase, id);
      return await renderDocxResponse({ supabase, payload });
    }

    const { data: snapshots, error: snapErr } = await supabase
      .from("report_snapshots")
      .select("id, version, payload, generated_file_path")
      .eq("report_run_id", id)
      .order("version", { ascending: false })
      .limit(1);
    if (snapErr) throw validationError("Could not load the approved report. Please try again.");
    const snapshot = snapshots?.[0];
    if (!snapshot) throw validationError("Approve the report before downloading Word.");

    const finalizedStatus = report.status === "sent" || report.status === "saved_to_drive";
    if (!snapshot.generated_file_path && !finalizedStatus) {
      throw validationError("Finalize the report before downloading the Word file.");
    }

    const payload = snapshot.payload as unknown as CanonicalReportPayload;
    if (!payload || payload.schemaVersion !== 1 || !payload.property || !payload.report) {
      throw validationError("Approved report data is not available for download.");
    }

    return await renderDocxResponse({ supabase, payload });
  } catch (error) {
    return jsonError(error);
  }
}
