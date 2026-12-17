import "server-only";

import { google } from "googleapis";
import { buildGmailRawMessage } from "@/lib/google/gmail-mime";
import {
  createGoogleOAuth2Client,
  expectedGmailSender,
  GOOGLE_GMAIL_SEND_SCOPE,
  inspectGoogleTokenCapability,
} from "@/lib/google/oauth";

export { buildGmailRawMessage } from "@/lib/google/gmail-mime";

export type GmailSendResult =
  | { ok: true; providerMessageId: string; from: string }
  | {
      ok: false;
      code: "unconfigured" | "reconnect_required" | "api_disabled" | "send_failed";
      message: string;
    };

export const GMAIL_RECONNECT_MESSAGE =
  "Google email access needs to be reconnected for this workspace. Ask an administrator to authorize Gmail send for the connected account, then try again.";

export const GMAIL_API_DISABLED_MESSAGE =
  "Gmail is not enabled for the Google project used by this workspace. Ask an administrator to enable Gmail API, then reconnect.";

export async function sendPdfViaGmail(opts: {
  to: string[];
  subject: string;
  textBody: string;
  filename: string;
  pdfBytes: Uint8Array;
}): Promise<GmailSendResult> {
  let oauth;
  try {
    oauth = createGoogleOAuth2Client();
  } catch {
    return {
      ok: false,
      code: "unconfigured",
      message:
        "Email delivery is not set up for this workspace. Download the PDF and send it from your own mailbox.",
    };
  }

  let capability;
  try {
    capability = await inspectGoogleTokenCapability();
  } catch (error) {
    console.error(
      "[gmail] token inspect failed",
      error instanceof Error ? error.name : "error",
    );
    return {
      ok: false,
      code: "reconnect_required",
      message: GMAIL_RECONNECT_MESSAGE,
    };
  }

  if (!capability.gmailSendReady) {
    return {
      ok: false,
      code: "reconnect_required",
      message: GMAIL_RECONNECT_MESSAGE,
    };
  }

  const configuredSender = expectedGmailSender().toLowerCase();
  const tokenEmail = (capability.emailAddress ?? "").toLowerCase();
  if (tokenEmail && configuredSender && tokenEmail !== configuredSender) {
    console.error("[gmail] sender mismatch", {
      tokenEmailPresent: Boolean(tokenEmail),
      expected: configuredSender,
    });
    return {
      ok: false,
      code: "reconnect_required",
      message: GMAIL_RECONNECT_MESSAGE,
    };
  }

  const from = capability.emailAddress || expectedGmailSender();
  const raw = buildGmailRawMessage({
    from,
    to: opts.to,
    subject: opts.subject,
    textBody: opts.textBody,
    filename: opts.filename,
    pdfBytes: opts.pdfBytes,
  });

  const gmail = google.gmail({ version: "v1", auth: oauth.oauth2 });
  try {
    const res = await gmail.users.messages.send({
      userId: "me",
      requestBody: { raw },
    });
    const id = res.data.id?.trim();
    if (!id) {
      return {
        ok: false,
        code: "send_failed",
        message:
          "The report email could not be sent. Download the PDF and send it from your own mailbox.",
      };
    }
    return { ok: true, providerMessageId: id.slice(0, 200), from };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : error && typeof error === "object" && "message" in error
          ? String((error as { message?: unknown }).message ?? "")
          : "";
    const status =
      error && typeof error === "object" && "code" in error
        ? Number((error as { code?: number }).code)
        : null;

    console.error("[gmail] send failed", status, message.slice(0, 200));

    if (
      /has not been used|disabled|API has not been enabled|accessNotConfigured/i.test(
        message,
      )
    ) {
      return { ok: false, code: "api_disabled", message: GMAIL_API_DISABLED_MESSAGE };
    }
    if (
      status === 403 ||
      /insufficient.*(scope|permission)|insufficientPermissions/i.test(message)
    ) {
      return {
        ok: false,
        code: "reconnect_required",
        message: GMAIL_RECONNECT_MESSAGE,
      };
    }
    return {
      ok: false,
      code: "send_failed",
      message:
        "The report email could not be sent. Download the PDF and send it from your own mailbox.",
    };
  }
}

/** Staff-facing Google email readiness (no secrets). */
export async function getGmailSendStatus(): Promise<{
  configured: boolean;
  gmailSendReady: boolean;
  driveReady: boolean;
  senderEmail: string | null;
  scopes: string[];
  requiredScope: string;
  reconnectRequired: boolean;
}> {
  const requiredScope = GOOGLE_GMAIL_SEND_SCOPE;
  try {
    const capability = await inspectGoogleTokenCapability();
    return {
      configured: true,
      gmailSendReady: capability.gmailSendReady,
      driveReady: capability.driveReady,
      senderEmail: capability.emailAddress,
      scopes: capability.scopes,
      requiredScope,
      reconnectRequired: !capability.gmailSendReady,
    };
  } catch {
    return {
      configured: false,
      gmailSendReady: false,
      driveReady: false,
      senderEmail: null,
      scopes: [],
      requiredScope,
      reconnectRequired: true,
    };
  }
}
