import { requireAuth } from "@/lib/auth/session";
import { jsonError, jsonOk } from "@/lib/api/response";
import { getGmailSendStatus } from "@/lib/google/gmail-send";
import { getGoogleOAuthConfig, expectedGmailSender } from "@/lib/google/oauth";
import { isLiveMode } from "@/lib/supabase/env";
import { validationError } from "@/lib/api/errors";

/**
 * Staff-facing Google Drive + Gmail readiness (no secrets).
 * Used to show whether Email Report needs a Workspace reconnect.
 */
export async function GET() {
  try {
    if (!isLiveMode()) {
      throw validationError("This action isn't available right now. Please try again later.");
    }
    await requireAuth();
    const oauth = getGoogleOAuthConfig();
    const status = await getGmailSendStatus();

    return jsonOk({
      configured: oauth.configured,
      expectedSender: expectedGmailSender(),
      senderEmail: status.senderEmail,
      driveReady: status.driveReady,
      gmailSendReady: status.gmailSendReady,
      reconnectRequired: status.reconnectRequired,
      gmailSendRequested: oauth.gmailSendRequested,
      requiredScope: status.requiredScope,
      // Scope names only — never tokens
      grantedScopes: status.scopes,
      reconnectHint:
        "Run scripts/google-drive-oauth-setup.mjs while signed in as the Workspace mailbox, then update GOOGLE_DRIVE_REFRESH_TOKEN (and GOOGLE_DRIVE_SCOPES) in local + Railway env.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
