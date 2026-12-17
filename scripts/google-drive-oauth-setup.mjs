#!/usr/bin/env node
/**
 * One-time local helper to obtain a Google OAuth refresh token for PKL.
 * Requests Drive file access + Gmail send for the same Workspace account
 * (dev@pklmanagement.com) so Drive backup and report email share one token.
 *
 * Prerequisites:
 * 1. Google Cloud project with Drive API and Gmail API enabled
 * 2. OAuth Desktop (or Web) client credentials (Client ID + Secret)
 * 3. Authorized redirect URI: http://localhost:53682/oauth2callback
 * 4. Sign in as dev@pklmanagement.com (do not use a personal Gmail)
 *
 * Usage:
 *   GOOGLE_DRIVE_CLIENT_ID=... GOOGLE_DRIVE_CLIENT_SECRET=... \
 *     node scripts/google-drive-oauth-setup.mjs
 *
 * Paste the resulting refresh token into local + Railway env as
 * GOOGLE_DRIVE_REFRESH_TOKEN. Never commit tokens. Never expose to the browser.
 */

import http from "node:http";
import { URL } from "node:url";

const CLIENT_ID = process.env.GOOGLE_DRIVE_CLIENT_ID?.trim();
const CLIENT_SECRET = process.env.GOOGLE_DRIVE_CLIENT_SECRET?.trim();
const PORT = Number(process.env.GOOGLE_OAUTH_SETUP_PORT || 53682);
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;

const DEFAULT_SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/gmail.send",
].join(" ");

const SCOPE = encodeURIComponent(
  process.env.GOOGLE_DRIVE_SCOPES?.trim() || DEFAULT_SCOPES,
);

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error(
    "Set GOOGLE_DRIVE_CLIENT_ID and GOOGLE_DRIVE_CLIENT_SECRET before running.",
  );
  process.exit(1);
}

const authUrl =
  `https://accounts.google.com/o/oauth2/v2/auth` +
  `?client_id=${encodeURIComponent(CLIENT_ID)}` +
  `&redirect_uri=${encodeURIComponent(REDIRECT)}` +
  `&response_type=code` +
  `&scope=${SCOPE}` +
  `&access_type=offline` +
  `&prompt=consent` +
  `&include_granted_scopes=true`;

console.log("\nSign in as: dev@pklmanagement.com");
console.log("Open this URL in a browser:\n");
console.log(authUrl);
console.log("\nWaiting for OAuth callback on", REDIRECT, "…\n");

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    if (url.pathname !== "/oauth2callback") {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const code = url.searchParams.get("code");
    const err = url.searchParams.get("error");
    if (err || !code) {
      res.writeHead(400);
      res.end(`OAuth failed: ${err ?? "missing code"}`);
      console.error("\nOAuth denied or incomplete:", err ?? "missing code");
      if (err === "access_denied") {
        console.error(
          "If Workspace blocked gmail.send, an administrator must approve that scope for this app.",
        );
      }
      server.close();
      process.exit(1);
    }

    const body = new URLSearchParams({
      code,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: REDIRECT,
      grant_type: "authorization_code",
    });

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = await tokenRes.json();
    if (!tokenRes.ok || !json.refresh_token) {
      res.writeHead(500);
      res.end("Token exchange failed — see terminal.");
      console.error("Token exchange failed:", {
        status: tokenRes.status,
        error: json.error,
        description: json.error_description,
        // access_token alone without refresh_token usually means re-consent needed with prompt=consent
        hasAccessToken: Boolean(json.access_token),
      });
      server.close();
      process.exit(1);
    }

    const grantedScopes = String(json.scope ?? "")
      .split(/\s+/)
      .filter(Boolean);
    const hasDrive = grantedScopes.some((s) => s.includes("auth/drive"));
    const hasGmail = grantedScopes.includes(
      "https://www.googleapis.com/auth/gmail.send",
    );

    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end(
      "Google authorization complete for Drive + Gmail. You can close this tab.",
    );

    console.log("\nAdd these to local .env and Railway (never commit):\n");
    console.log(`GOOGLE_DRIVE_CLIENT_ID=${CLIENT_ID}`);
    console.log(`GOOGLE_DRIVE_CLIENT_SECRET=${CLIENT_SECRET}`);
    console.log(`GOOGLE_DRIVE_REFRESH_TOKEN=${json.refresh_token}`);
    console.log(
      `GOOGLE_DRIVE_SCOPES=https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send`,
    );
    console.log(`GMAIL_SENDER_EMAIL=dev@pklmanagement.com`);
    console.log("\nGranted scopes:", grantedScopes.join(" ") || "(none listed)");
    console.log("Drive scope present:", hasDrive);
    console.log("Gmail send scope present:", hasGmail);
    if (!hasGmail) {
      console.error(
        "\nWARNING: gmail.send was not granted. Enable Gmail API and re-run, or obtain Workspace admin approval for the scope.",
      );
    }
    console.log(
      "\nOptional: GOOGLE_DRIVE_ROOT_FOLDER_ID=<reports root folder id>\n",
    );
    server.close();
    process.exit(hasGmail && hasDrive ? 0 : 2);
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end("Error");
    server.close();
    process.exit(1);
  }
});

server.listen(PORT);
