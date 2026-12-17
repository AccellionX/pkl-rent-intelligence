import { describe, expect, it } from "vitest";
import { buildGmailRawMessage } from "@/lib/google/gmail-mime";
import {
  DEFAULT_GOOGLE_OAUTH_SCOPES,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
  parseGoogleOAuthScopes,
} from "@/lib/google/oauth-scopes";

describe("parseGoogleOAuthScopes", () => {
  it("defaults to Drive + Gmail send", () => {
    expect(parseGoogleOAuthScopes("")).toEqual([...DEFAULT_GOOGLE_OAUTH_SCOPES]);
  });

  it("keeps Drive when only Gmail is listed", () => {
    expect(parseGoogleOAuthScopes(GOOGLE_GMAIL_SEND_SCOPE)).toEqual([
      GOOGLE_DRIVE_FILE_SCOPE,
      GOOGLE_GMAIL_SEND_SCOPE,
    ]);
  });

  it("accepts space-separated Drive + Gmail", () => {
    expect(
      parseGoogleOAuthScopes(
        `${GOOGLE_DRIVE_FILE_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`,
      ),
    ).toEqual([GOOGLE_DRIVE_FILE_SCOPE, GOOGLE_GMAIL_SEND_SCOPE]);
  });
});

describe("buildGmailRawMessage", () => {
  it("builds a base64url MIME payload with PDF attachment", () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const raw = buildGmailRawMessage({
      from: "dev@pklmanagement.com",
      to: ["staff@example.com", "owner@example.com"],
      subject: "30 Veterans pricing report",
      textBody: "Please find the approved report attached.",
      filename: "30 Veterans — 1BR.pdf",
      pdfBytes: pdf,
    });
    expect(raw).not.toMatch(/[+/=]/);
    const decoded = Buffer.from(
      raw.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    ).toString("utf8");
    expect(decoded).toContain("From: dev@pklmanagement.com");
    expect(decoded).toContain("To: staff@example.com, owner@example.com");
    expect(decoded).toContain("Subject: 30 Veterans pricing report");
    expect(decoded).toContain("Content-Type: application/pdf");
    expect(decoded).toContain("Please find the approved report attached.");
    expect(decoded).toContain("Content-Transfer-Encoding: base64");
  });
});
