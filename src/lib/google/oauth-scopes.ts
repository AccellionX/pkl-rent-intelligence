/** Drive file access used by report backup. */
export const GOOGLE_DRIVE_FILE_SCOPE =
  "https://www.googleapis.com/auth/drive.file";

/** Send mail as the connected Workspace user (dev@pklmanagement.com). */
export const GOOGLE_GMAIL_SEND_SCOPE =
  "https://www.googleapis.com/auth/gmail.send";

export const DEFAULT_GOOGLE_OAUTH_SCOPES = [
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
] as const;

export function parseGoogleOAuthScopes(raw?: string | null): string[] {
  const fromEnv = (raw ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!fromEnv.length) return [...DEFAULT_GOOGLE_OAUTH_SCOPES];
  const unique = [...new Set(fromEnv)];
  // Always keep Drive when Gmail is added so reconnect does not drop backup.
  if (!unique.includes(GOOGLE_DRIVE_FILE_SCOPE)) {
    unique.unshift(GOOGLE_DRIVE_FILE_SCOPE);
  }
  return unique;
}
