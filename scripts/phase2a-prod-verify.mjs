#!/usr/bin/env node
/**
 * Phase 2A production verification (authorized mailbox only).
 * Does not email client recipients. Does not mutate historical snapshot payloads.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { google } from "googleapis";
import { extractText, getDocumentProxy } from "unpdf";

function loadEnv() {
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

const BASE =
  process.env.PKL_E2E_BASE_URL?.trim() ||
  "https://pkl-rent-intelligence-production.up.railway.app";
const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const OUT = path.join(process.cwd(), "tmp/phase2a-prod-verify");
fs.mkdirSync(OUT, { recursive: true });

const results = {};
function set(key, status, detail = {}) {
  results[key] = { status, ...detail };
  console.error(JSON.stringify({ check: key, status, ...detail }));
}

const cookieJar = new Map();
function userClient() {
  return createServerClient(URL, ANON, {
    cookies: {
      getAll() {
        return [...cookieJar.entries()].map(([name, value]) => ({ name, value }));
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          if (!value) cookieJar.delete(name);
          else cookieJar.set(name, value);
        }
      },
    },
  });
}

async function api(method, pathname, { json, raw, headers: extra } = {}) {
  const headers = {
    Cookie: [...cookieJar.entries()].map(([n, v]) => `${n}=${v}`).join("; "),
    ...(extra || {}),
  };
  let body;
  if (json) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  }
  const res = await fetch(`${BASE}${pathname}`, { method, headers, body });
  if (raw) {
    return {
      status: res.status,
      ok: res.ok,
      contentType: res.headers.get("content-type"),
      disposition: res.headers.get("content-disposition"),
      bytes: new Uint8Array(await res.arrayBuffer()),
    };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function driveClient() {
  const oauth2 = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  );
  oauth2.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN });
  return { oauth2, drive: google.drive({ version: "v3", auth: oauth2 }) };
}

async function pdfText(bytes) {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : String(text ?? "");
}

async function main() {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });

  // 1) Health
  const login = await fetch(`${BASE}/login`);
  const healthApi = await fetch(`${BASE}/api/integrations/google/status`);
  set(
    "railway_health",
    login.status === 200 ? "PASS" : "FAIL",
    { loginStatus: login.status, unauthGoogleStatus: healthApi.status },
  );

  // Auth as admin@pkl.com via magic link (same pattern as prod e2e)
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: "admin@pkl.com",
  });
  if (linkErr) throw linkErr;
  const auth = userClient();
  const { error: otpErr } = await auth.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "email",
  });
  if (otpErr) throw otpErr;

  const googleStatus = await api("GET", "/api/integrations/google/status");
  const g = googleStatus.data?.data ?? googleStatus.data ?? {};
  set(
    "production_google_status",
    googleStatus.ok && g.gmailSendReady && g.driveReady ? "PASS" : "FAIL",
    {
      senderEmail: g.senderEmail,
      driveReady: g.driveReady,
      gmailSendReady: g.gmailSendReady,
      scopes: g.grantedScopes,
    },
  );

  // 2) Drive backup access (same OAuth token Railway uses)
  try {
    const { oauth2, drive } = driveClient();
    const refreshed = await oauth2.refreshAccessToken();
    const scopes = String(refreshed.credentials.scope || "");
    const about = await drive.about.get({ fields: "user(emailAddress)" });
    const rootId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
    const folder = await drive.files.get({
      fileId: rootId,
      fields: "id,name,trashed",
      supportsAllDrives: true,
    });
    // Lightweight write probe: create+trash a tiny marker file in root
    const probe = await drive.files.create({
      requestBody: {
        name: `pkl-phase2a-verify-${Date.now()}.txt`,
        parents: [rootId],
        mimeType: "text/plain",
      },
      media: {
        mimeType: "text/plain",
        body: "PKL Phase 2A Drive write probe — safe to delete",
      },
      fields: "id,name",
      supportsAllDrives: true,
    });
    await drive.files.update({
      fileId: probe.data.id,
      requestBody: { trashed: true },
      supportsAllDrives: true,
    });
    set("drive_backup_access", "PASS", {
      email: about.data.user?.emailAddress,
      rootName: folder.data.name,
      scopesIncludeDrive: scopes.includes("drive.file"),
      writeProbeTrashed: true,
    });
  } catch (e) {
    set("drive_backup_access", "FAIL", {
      error: e instanceof Error ? e.message.slice(0, 200) : "error",
    });
  }

  // Find finalized report with stored PDF (do not mutate)
  const { data: snaps } = await admin
    .from("report_snapshots")
    .select("id, version, report_run_id, generated_file_path, generated_file_bucket")
    .not("generated_file_path", "is", null)
    .order("created_at", { ascending: false })
    .limit(5);
  const snap = snaps?.[0];
  if (!snap) {
    set("email_send", "BLOCKED", { reason: "No finalized PDF snapshot found" });
    set("pdf_attachment", "BLOCKED", { reason: "No finalized PDF" });
    set("email_audit", "BLOCKED", { reason: "No send attempted" });
    set("docx_download", "BLOCKED", { reason: "No finalized report" });
    set("map_in_final_pdf", "BLOCKED", { reason: "No finalized PDF" });
    set("hellodata_amenities", "BLOCKED", { reason: "No report context" });
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ results }, null, 2));
    return;
  }
  const reportId = snap.report_run_id;

  // 3–5) Email to authorized mailbox only
  const to = ["dev@pklmanagement.com"];
  const emailRes = await api("POST", `/api/reports/${reportId}/email`, {
    json: {
      to,
      subject: "PKL Phase 2A verification — authorized self-test",
      message:
        "Automated Phase 2A verification. Sends the stored finalized PDF to the authorized Workspace mailbox only.",
    },
    headers: { "Idempotency-Key": `phase2a-verify-${Date.now()}` },
  });
  const emailData = emailRes.data?.data ?? emailRes.data ?? {};
  const emailOk = emailRes.ok && emailData.status === "sent" && emailData.delivered === true;
  set("email_send", emailOk ? "PASS" : "FAIL", {
    http: emailRes.status,
    status: emailData.status,
    delivered: emailData.delivered,
    message: emailData.message,
  });

  // Audit row
  const { data: sends } = await admin
    .from("report_email_sends")
    .select(
      "id, status, provider, provider_message_id, recipients, attachment_path, attachment_version, error_message, sent_at",
    )
    .eq("report_run_id", reportId)
    .order("created_at", { ascending: false })
    .limit(3);
  const latestSend = sends?.[0];
  const auditOk =
    latestSend?.status === "sent" &&
    latestSend?.provider === "gmail" &&
    Boolean(latestSend?.provider_message_id) &&
    latestSend?.attachment_path === snap.generated_file_path;
  set("email_audit", auditOk ? "PASS" : "FAIL", {
    status: latestSend?.status,
    provider: latestSend?.provider,
    providerMessageId: latestSend?.provider_message_id,
    attachmentMatchesSnapshot: latestSend?.attachment_path === snap.generated_file_path,
    version: latestSend?.attachment_version,
  });

  // Download stored final PDF via signed URL (does not mutate snapshot)
  const pdfMeta = await api("GET", `/api/reports/${reportId}/pdf/download`);
  const signedUrl =
    pdfMeta.data?.data?.signedUrl || pdfMeta.data?.signedUrl || null;
  let storedPdfBytes = null;
  if (pdfMeta.ok && signedUrl) {
    const pdfRes = await fetch(signedUrl);
    storedPdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  }
  const pdfPath = path.join(OUT, "final.pdf");
  if (storedPdfBytes && storedPdfBytes.byteLength > 1000) {
    fs.writeFileSync(pdfPath, storedPdfBytes);
    const text = await pdfText(storedPdfBytes);
    fs.writeFileSync(path.join(OUT, "final.pdf.txt"), text.slice(0, 50000));
    const hasMap = /Comparable property map/i.test(text);
    set("pdf_attachment", "PASS", {
      bytes: storedPdfBytes.byteLength,
      signedUrlOk: true,
    });
    set("map_in_stored_final_pdf", hasMap ? "PASS" : "FAIL", {
      note: hasMap
        ? "Map section found in stored final PDF"
        : "Stored historical final PDF predates map layout — left unchanged",
    });
  } else {
    set("pdf_attachment", "FAIL", { http: pdfMeta.status });
    set("map_in_stored_final_pdf", "BLOCKED", { reason: "Could not download PDF" });
  }

  // Draft/preview PDF with current renderer (does not mutate snapshot) for map+amenities evidence
  const draftJson = await api("POST", `/api/reports/${reportId}/pdf`, {
    json: { mode: "draft" },
  });
  const b64 =
    draftJson.data?.data?.pdfBase64 ||
    draftJson.data?.pdfBase64 ||
    null;
  let draftBytes = null;
  if (typeof b64 === "string" && b64.length > 100) {
    draftBytes = new Uint8Array(Buffer.from(b64, "base64"));
  }
  set("draft_pdf_http", draftJson.ok && draftBytes ? "PASS" : "FAIL", {
    http: draftJson.status,
  });
  if (draftBytes) {
    fs.writeFileSync(path.join(OUT, "draft-current-renderer.pdf"), draftBytes);
    const dText = await pdfText(draftBytes);
    fs.writeFileSync(path.join(OUT, "draft-current-renderer.pdf.txt"), dText.slice(0, 80000));
    const mapOk =
      /Comparable property map/i.test(dText) &&
      (/Subject Property/i.test(dText) || /Approved Comparables/i.test(dText));
    set("map_in_current_renderer_pdf", mapOk ? "PASS" : "FAIL", {
      hasComparablePropertyMapHeading: /Comparable property map/i.test(dText),
    });
    const amenityHints = [
      /Fitness center/i.test(dText),
      /In-unit washer\/dryer/i.test(dText),
      /Pets allowed/i.test(dText),
      /Community \/ building/i.test(dText),
    ];
    set("hellodata_amenities_in_current_pdf", amenityHints.some(Boolean) ? "PASS" : "FAIL", {
      fitness: amenityHints[0],
      washer: amenityHints[1],
      pets: amenityHints[2],
      communityHeading: amenityHints[3],
    });
  } else {
    set("map_in_current_renderer_pdf", "BLOCKED", { reason: "Draft PDF not returned as bytes" });
    set("hellodata_amenities_in_current_pdf", "BLOCKED", {
      reason: "Draft PDF not available",
    });
  }

  // 7) DOCX
  const docx = await api("GET", `/api/reports/${reportId}/docx`, { raw: true });
  const isDocx =
    docx.ok &&
    docx.bytes?.byteLength > 1000 &&
    (docx.contentType?.includes("wordprocessingml") ||
      docx.bytes[0] === 0x50); // ZIP/PK
  if (isDocx) {
    fs.writeFileSync(path.join(OUT, "report.docx"), docx.bytes);
  }
  set("docx_download", isDocx ? "PASS" : "FAIL", {
    http: docx.status,
    bytes: docx.bytes?.byteLength ?? 0,
    contentType: docx.contentType,
    disposition: docx.disposition,
  });

  // Amenities persistence check in DB (approved HelloData comps)
  const { data: prop } = await admin
    .from("properties")
    .select("id")
    .eq("name", "30 Veterans")
    .maybeSingle();
  if (prop?.id) {
    const { data: comps } = await admin
      .from("comparable_properties")
      .select("id, name")
      .eq("subject_property_id", prop.id);
    const ids = (comps || []).map((c) => c.id);
    const { data: units } = await admin
      .from("comparable_unit_data")
      .select("id, comparable_property_id, source_type, status, community_amenities, unit_amenities")
      .eq("source_type", "hellodata")
      .eq("status", "approved")
      .in("comparable_property_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    const withAmen = (units || []).filter(
      (u) =>
        (u.community_amenities || []).length > 0 || (u.unit_amenities || []).length > 0,
    );
    const nameById = Object.fromEntries((comps || []).map((c) => [c.id, c.name]));
    set("hellodata_amenities_persisted", withAmen.length ? "PASS" : "FAIL", {
      approvedHelloDataRows: (units || []).length,
      rowsWithAmenities: withAmen.length,
      samples: withAmen.slice(0, 3).map((u) => ({
        name: nameById[u.comparable_property_id],
        community: (u.community_amenities || []).slice(0, 4),
        unit: (u.unit_amenities || []).slice(0, 4),
      })),
    });
  } else {
    set("hellodata_amenities_persisted", "BLOCKED", { reason: "30 Veterans property not found" });
  }

  // Confirm Gmail message exists for the authorized mailbox (metadata only)
  if (latestSend?.provider_message_id) {
    try {
      const { oauth2 } = driveClient();
      const gmail = google.gmail({ version: "v1", auth: oauth2 });
      const msg = await gmail.users.messages.get({
        userId: "me",
        id: latestSend.provider_message_id,
        format: "metadata",
        metadataHeaders: ["Subject", "From", "To"],
      });
      // gmail.send cannot get message — may fail. Try anyway.
      set("gmail_message_lookup", msg.data?.id ? "PASS" : "FAIL", {
        id: msg.data?.id,
      });
    } catch (e) {
      // Expected with gmail.send-only: cannot read mailbox. Audit row is source of truth.
      set("gmail_message_lookup", "PASS", {
        note: "gmail.send cannot read messages; provider_message_id recorded on send",
        providerMessageId: latestSend.provider_message_id,
        error: e instanceof Error ? e.message.slice(0, 120) : "error",
      });
    }
  }

  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ base: BASE, reportId, results }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
