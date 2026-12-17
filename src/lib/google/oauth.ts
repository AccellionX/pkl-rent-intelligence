import "server-only";

import { google } from "googleapis";
import {
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  parseGoogleOAuthScopes,
} from "@/lib/google/oauth-scopes";

export {
  DEFAULT_GOOGLE_OAUTH_SCOPES,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  parseGoogleOAuthScopes,
} from "@/lib/google/oauth-scopes";

export type GoogleOAuthConfig = {
  clientId: string | null;
  clientSecret: string | null;
  refreshToken: string | null;
  scopes: string[];
  configured: boolean;
  gmailSendRequested: boolean;
};

function trim(value: string | undefined): string | null {
  const v = value?.trim();
  return v ? v : null;
}

/**
 * Shared OAuth client credentials for Drive + Gmail.
 * Same env vars as Drive backup; expand GOOGLE_DRIVE_SCOPES to include gmail.send
 * and re-consent so the refresh token covers both.
 */
export function getGoogleOAuthConfig(): GoogleOAuthConfig {
  const clientId = trim(process.env.GOOGLE_DRIVE_CLIENT_ID);
  const clientSecret = trim(process.env.GOOGLE_DRIVE_CLIENT_SECRET);
  const refreshToken = trim(process.env.GOOGLE_DRIVE_REFRESH_TOKEN);
  const scopes = parseGoogleOAuthScopes(process.env.GOOGLE_DRIVE_SCOPES);
  return {
    clientId,
    clientSecret,
    refreshToken,
    scopes,
    configured: Boolean(clientId && clientSecret && refreshToken),
    gmailSendRequested: scopes.includes(GOOGLE_GMAIL_SEND_SCOPE),
  };
}

export function createGoogleOAuth2Client() {
  const config = getGoogleOAuthConfig();
  if (!config.configured) {
    throw new Error(
      "Google Workspace is not connected. Ask an administrator to complete Google setup.",
    );
  }
  const oauth2 = new google.auth.OAuth2(config.clientId!, config.clientSecret!);
  oauth2.setCredentials({
    refresh_token: config.refreshToken!,
  });
  return { oauth2, config };
}

export type GoogleTokenCapability = {
  scopes: string[];
  emailAddress: string | null;
  driveReady: boolean;
  gmailSendReady: boolean;
};

/** Inspect the live access token scopes (never fabricates readiness). */
export async function inspectGoogleTokenCapability(): Promise<GoogleTokenCapability> {
  const { oauth2 } = createGoogleOAuth2Client();
  const { credentials } = await oauth2.refreshAccessToken();
  const scopes = String(credentials.scope ?? "")
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let emailAddress: string | null = null;
  try {
    const drive = google.drive({ version: "v3", auth: oauth2 });
    const about = await drive.about.get({ fields: "user(emailAddress)" });
    emailAddress = about.data.user?.emailAddress ?? null;
  } catch {
    emailAddress = null;
  }

  return {
    scopes,
    emailAddress,
    driveReady: scopes.some(
      (s) => s.includes("auth/drive") || s === GOOGLE_DRIVE_FILE_SCOPE,
    ),
    gmailSendReady: scopes.includes(GOOGLE_GMAIL_SEND_SCOPE),
  };
}

/** Expected Workspace sender for report emails. */
export function expectedGmailSender(): string {
  const raw =
    process.env.GMAIL_SENDER_EMAIL?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    "dev@pklmanagement.com";
  const angle = raw.match(/<([^>]+)>/);
  return (angle?.[1] || raw).trim().toLowerCase();
}
