#!/usr/bin/env node
/**
 * One-time: enable Maps Static API on the GCP project that owns the geocoding key.
 * Opens a local OAuth consent with cloud-platform scope (Drive OAuth client).
 *
 * Usage:
 *   node scripts/enable-maps-static-api.mjs
 *
 * Sign in as a GCP owner/editor for the PKL project. Does not print secrets.
 */
import fs from "node:fs";
import http from "node:http";
import { URL } from "node:url";
import { google } from "googleapis";
import open from "open";

for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
const projectNumber = String(clientId || "").split("-")[0];
if (!clientId || !clientSecret || !projectNumber) {
  console.error("Missing GOOGLE_DRIVE_CLIENT_ID / SECRET in .env");
  process.exit(1);
}

// Match the redirect already registered for Drive OAuth setup.
const REDIRECT = "http://localhost:53682/oauth2callback";
const SCOPES = ["https://www.googleapis.com/auth/cloud-platform"];
const oauth2 = new google.auth.OAuth2(clientId, clientSecret, REDIRECT);

const authUrl = oauth2.generateAuthUrl({
  access_type: "offline",
  prompt: "consent",
  scope: SCOPES,
});

const code = await new Promise((resolve, reject) => {
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url || "/", REDIRECT);
      if (u.pathname !== "/oauth2callback") {
        res.writeHead(404);
        res.end();
        return;
      }
      const c = u.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body><h2>Maps Static API enable — you can close this window.</h2></body></html>");
      server.close();
      if (!c) reject(new Error("No code"));
      else resolve(c);
    } catch (err) {
      reject(err);
    }
  });
  server.listen(53682, async () => {
    console.error("Open this URL if the browser does not open:");
    console.error(authUrl);
    try {
      await open(authUrl);
    } catch {
      /* ignore */
    }
  });
});

const { tokens } = await oauth2.getToken(code);
oauth2.setCredentials(tokens);

const svc = "static-maps-backend.googleapis.com";
const project = `projects/${projectNumber}`;
const res = await fetch(
  `https://serviceusage.googleapis.com/v1/${project}/services/${svc}:enable`,
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tokens.access_token}`,
      "Content-Type": "application/json",
    },
  },
);
const body = await res.text();
console.log(JSON.stringify({ status: res.status, projectNumber, service: svc, body: body.slice(0, 500) }));
if (!res.ok) process.exit(1);

// Probe Static Maps with existing geocoding key (no key printed).
const key =
  process.env.GOOGLE_MAPS_STATIC_API_KEY ||
  process.env.GOOGLE_GEOCODING_API_KEY ||
  process.env.GOOGLE_MAPS_API_KEY;
const probe = new URL("https://maps.googleapis.com/maps/api/staticmap");
probe.searchParams.set("center", "41.8175,-71.3705");
probe.searchParams.set("zoom", "13");
probe.searchParams.set("size", "200x200");
probe.searchParams.set("maptype", "hybrid");
probe.searchParams.set("key", key);
const probeRes = await fetch(probe);
const buf = Buffer.from(await probeRes.arrayBuffer());
const isPng = buf[0] === 0x89 && buf[1] === 0x50;
console.log(
  JSON.stringify({
    probeStatus: probeRes.status,
    isPng,
    bytes: buf.length,
    ok: isPng,
  }),
);
process.exit(isPng ? 0 : 1);
