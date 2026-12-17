/**
 * Email a stored final PDF. Delivery is reported only after the provider accepts it.
 * When outbound email is not configured, the attempt is logged as failed and
 * returned as blocked — never as sent.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { validationError } from "@/lib/api/errors";
import type { CanonicalReportPayload } from "@/lib/reports/types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const reportEmailRequestSchema = z.object({
  to: z
    .array(
      z
        .string()
        .trim()
        .min(3, "Enter a valid email address.")
        .max(254, "Enter a valid email address.")
        .refine((value) => EMAIL_RE.test(value), "Enter a valid email address."),
    )
    .min(1, "Enter at least one email address.")
    .max(15, "Send to 15 addresses or fewer."),
  subject: z.string().trim().min(1, "Enter a subject.").max(200, "Subject is too long."),
  message: z.string().trim().min(1, "Enter a message.").max(8000, "Message is too long."),
});

export type ReportEmailRequest = z.infer<typeof reportEmailRequestSchema>;

export type ReportEmailSendResult = {
  status: "sent" | "failed" | "blocked";
  delivered: boolean;
  message: string;
  sendId: string | null;
  providerMessageId: string | null;
};

export const EMAIL_NOT_CONFIGURED_MESSAGE =
  "Email delivery is not set up for this workspace. Download the PDF and send it from your own mailbox.";

export const EMAIL_SEND_FAILED_MESSAGE =
  "The report email could not be sent. Download the PDF and send it from your own mailbox.";

export const EMAIL_LOG_FAILED_MESSAGE =
  "This report could not be emailed right now. Download the PDF and send it from your own mailbox.";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

type SnapshotRow = {
  id: string;
  version: number;
  payload: unknown;
  generated_file_bucket: string | null;
  generated_file_path: string | null;
};

type EmailLog = {
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => {
      select: (columns: string) => {
        single: () => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
      };
    };
    update: (row: Record<string, unknown>) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => Promise<{ error: { message: string } | null }>;
      };
    };
  };
};

function emailLog(supabase: SupabaseClient): EmailLog {
  return supabase as unknown as EmailLog;
}

function attachmentFilename(payload: CanonicalReportPayload | null, version: number): string {
  const name = payload?.property?.name?.trim() || "Pricing report";
  const unit = payload?.unitType?.label?.trim();
  const period = payload?.report?.periodEnd?.trim();
  const base = [name, unit, period]
    .filter(Boolean)
    .join(" — ")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${base || `Pricing-report-v${version}`}.pdf`;
}

function emailConfigured(): { from: string; apiKey: string } | null {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = process.env.EMAIL_FROM?.trim() ?? "";
  if (!apiKey || !from) return null;
  return { apiKey, from };
}

async function updateSend(
  supabase: SupabaseClient,
  organizationId: string,
  sendId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await emailLog(supabase)
    .from("report_email_sends")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", sendId)
    .eq("organization_id", organizationId);
  if (error) {
    console.error("[email] could not update send log");
  }
}

export async function sendReportPdfEmail(opts: {
  supabase: SupabaseClient;
  organizationId: string;
  reportRunId: string;
  sentBy: string;
  to: string[];
  subject: string;
  message: string;
}): Promise<ReportEmailSendResult> {
  const input = reportEmailRequestSchema.parse({
    to: opts.to,
    subject: opts.subject,
    message: opts.message,
  });

  const { data: report, error: reportError } = await opts.supabase
    .from("report_runs")
    .select("id, organization_id, status")
    .eq("id", opts.reportRunId)
    .maybeSingle();
  if (reportError) throw validationError("Could not load this report. Please try again.");
  if (!report || report.organization_id !== opts.organizationId) {
    throw validationError("Could not load this report. Please try again.");
  }

  const { data: snapshots, error: snapError } = await opts.supabase
    .from("report_snapshots")
    .select("id, version, payload, generated_file_bucket, generated_file_path")
    .eq("report_run_id", opts.reportRunId)
    .order("version", { ascending: false })
    .limit(1);
  if (snapError) throw validationError("Could not load the stored report. Please try again.");
  const snapshot = (snapshots?.[0] ?? null) as SnapshotRow | null;
  if (!snapshot?.generated_file_path) {
    throw validationError("Store the final PDF before emailing this report.");
  }
  const bucket = snapshot.generated_file_bucket || "generated-reports";
  if (bucket !== "generated-reports") {
    throw validationError("The stored PDF could not be attached. Finalize the report again, then retry.");
  }

  const downloaded = await opts.supabase.storage.from(bucket).download(snapshot.generated_file_path);
  if (downloaded.error || !downloaded.data) {
    throw validationError("The stored PDF could not be loaded. Finalize the report again, then retry.");
  }
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw validationError("The stored PDF is empty. Finalize the report again, then retry.");
  }

  const payload = (snapshot.payload ?? null) as CanonicalReportPayload | null;
  const filename = attachmentFilename(payload, snapshot.version);

  const inserted = await emailLog(opts.supabase)
    .from("report_email_sends")
    .insert({
      organization_id: opts.organizationId,
      report_run_id: opts.reportRunId,
      report_snapshot_id: snapshot.id,
      sent_by: opts.sentBy,
      recipients: input.to,
      subject: input.subject,
      message_body: input.message,
      status: "pending",
      provider: null,
      attachment_path: snapshot.generated_file_path,
      attachment_version: snapshot.version,
    })
    .select("id")
    .single();

  if (inserted.error || !inserted.data?.id) {
    console.error("[email] could not record send attempt");
    return {
      status: "failed",
      delivered: false,
      message: EMAIL_LOG_FAILED_MESSAGE,
      sendId: null,
      providerMessageId: null,
    };
  }

  const sendId = inserted.data.id;

  const fail = async (message: string, provider: string | null): Promise<ReportEmailSendResult> => {
    await updateSend(opts.supabase, opts.organizationId, sendId, {
      status: "failed",
      provider,
      error_message: message.slice(0, 2000),
      provider_message_id: null,
      sent_at: null,
    });
    return {
      status: provider === "unconfigured" ? "blocked" : "failed",
      delivered: false,
      message,
      sendId,
      providerMessageId: null,
    };
  };

  const config = emailConfigured();
  if (!config) return fail(EMAIL_NOT_CONFIGURED_MESSAGE, "unconfigured");

  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    return fail(
      "This report is too large to email. Download the PDF and send it from your own mailbox.",
      "resend",
    );
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: input.to,
        subject: input.subject,
        text: input.message,
        attachments: [
          {
            filename,
            content: Buffer.from(bytes).toString("base64"),
          },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      console.error("[email] provider declined the message", response.status);
      return fail(EMAIL_SEND_FAILED_MESSAGE, "resend");
    }

    const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
    const providerMessageId = typeof body?.id === "string" ? body.id.slice(0, 200) : "";
    if (!providerMessageId) {
      console.error("[email] provider response did not confirm acceptance");
      return fail(EMAIL_SEND_FAILED_MESSAGE, "resend");
    }

    await updateSend(opts.supabase, opts.organizationId, sendId, {
      status: "sent",
      provider: "resend",
      provider_message_id: providerMessageId,
      error_message: null,
      sent_at: new Date().toISOString(),
    });

    return {
      status: "sent",
      delivered: true,
      message: "Report emailed.",
      sendId,
      providerMessageId,
    };
  } catch (error) {
    console.error(
      "[email] send failed",
      error instanceof Error ? error.name : "error",
    );
    return fail(EMAIL_SEND_FAILED_MESSAGE, "resend");
  }
}
