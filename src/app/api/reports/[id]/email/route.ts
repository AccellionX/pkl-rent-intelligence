import { requireOrgMembership } from "@/lib/auth/authorize";
import { requireAuth } from "@/lib/auth/session";
import { runIdempotent } from "@/lib/api/idempotency";
import { parseJsonBody } from "@/lib/api/parse";
import { jsonError, jsonOk } from "@/lib/api/response";
import { notFoundError, validationError } from "@/lib/api/errors";
import {
  reportEmailRequestSchema,
  sendReportPdfEmail,
} from "@/lib/email/send-report-pdf";
import { isLiveMode } from "@/lib/supabase/env";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Email the stored final PDF. Idempotent per Idempotency-Key.
 * A blocked or failed result is not a delivery confirmation.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    const { id } = await context.params;
    const { supabase, user } = await requireAuth();

    const { data: report, error } = await supabase
      .from("report_runs")
      .select("id, organization_id")
      .eq("id", id)
      .maybeSingle();
    if (error) throw validationError("Could not load this report. Please try again.");
    if (!report) throw notFoundError("Report not found");
    await requireOrgMembership(supabase, user, report.organization_id);

    const body = await parseJsonBody(request.clone(), reportEmailRequestSchema);

    const result = await runIdempotent<{
      status: "sent" | "failed" | "blocked";
      delivered: boolean;
      message: string;
    }>({
      request,
      organizationId: report.organization_id,
      userId: user.id,
      route: `POST /api/reports/${id}/email`,
      supabase,
      defaultStatus: 200,
      execute: async () => {
        const data = await sendReportPdfEmail({
          supabase,
          organizationId: report.organization_id,
          reportRunId: id,
          sentBy: user.id,
          to: body.to,
          subject: body.subject,
          message: body.message,
        });
        return {
          data: {
            status: data.status,
            delivered: data.delivered,
            message: data.message,
          },
          status: 200,
        };
      },
    });

    return jsonOk(result.data, { status: result.status });
  } catch (error) {
    return jsonError(error);
  }
}
