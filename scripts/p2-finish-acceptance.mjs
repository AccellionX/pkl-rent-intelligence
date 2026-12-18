#!/usr/bin/env node
/**
 * Finish p2 acceptance: accept HelloData comps, approve narrative, finalize,
 * Drive backup, email musharaf42@gmail.com only.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { google } from "googleapis";
import { extractText, getDocumentProxy } from "unpdf";
import JSZip from "jszip";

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
const PROPERTY_ID = "de3459fc-3051-4207-950b-d86a5090d298";
const UNIT_TYPE_ID = "39add23a-e0f1-41d4-9471-bb8d2ac70bf9";
const MAIL_TO = "musharaf42@gmail.com";
const OUT = path.join(process.cwd(), "tmp/p2-prod-browser-e2e");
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
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  }
  const res = await fetch(`${BASE}${pathname}`, { method, headers, body });
  if (raw) {
    return {
      status: res.status,
      ok: res.ok,
      bytes: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type"),
    };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}
function unwrap(d) {
  return d?.data ?? d ?? {};
}

async function pdfText(bytes) {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : String(text ?? "");
}

async function docxProbe(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string");
  const text = (xml || "")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");
  const media = Object.keys(zip.files).filter((f) => f.startsWith("word/media/") && !f.endsWith("/"));
  return { text, hasSvg: media.some((f) => /\.svg$/i.test(f)), media };
}

function driveClient() {
  const oauth2 = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  );
  oauth2.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN });
  return google.drive({ version: "v3", auth: oauth2 });
}

async function main() {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
  const { data: link } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: "admin@pkl.com",
  });
  const auth = userClient();
  await auth.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "email",
  });
  set("auth", "PASS");

  // Accept HelloData comps
  const { data: hdDocs } = await admin
    .from("source_documents")
    .select("id")
    .eq("property_id", PROPERTY_ID)
    .eq("source_type", "hellodata_pdf")
    .order("created_at", { ascending: false })
    .limit(1);
  const hdId = hdDocs?.[0]?.id;
  const { data: comps } = await admin
    .from("extracted_values")
    .select("id, field_key, review_status, normalized_value")
    .eq("source_document_id", hdId)
    .like("field_key", "hellodata.comp.%");

  let accepted = 0;
  for (const row of comps || []) {
    if (row.review_status === "accepted") {
      accepted += 1;
      continue;
    }
    const res = await api("POST", `/api/extractions/${row.id}/review`, {
      json: {
        decision: "accepted",
        reason: "p2 TEST acceptance — HelloData comparable",
        unitTypeId: UNIT_TYPE_ID,
        matchTier: "moderate",
      },
    });
    if (res.ok) accepted += 1;
    else console.error("accept fail", row.field_key, res.status, res.data);
  }
  // Accept a few Rentometer rows (stronger/nearby) — first 6 pending candidates
  const { data: rentoDoc } = await admin
    .from("source_documents")
    .select("id")
    .eq("property_id", PROPERTY_ID)
    .eq("source_type", "rentometer_csv")
    .order("created_at", { ascending: false })
    .limit(1);
  const { data: rentoRows } = await admin
    .from("extracted_values")
    .select("id, review_status")
    .eq("source_document_id", rentoDoc?.[0]?.id)
    .like("field_key", "candidate.row.%")
    .eq("review_status", "pending")
    .limit(6);
  let rentoAccepted = 0;
  for (const row of rentoRows || []) {
    const res = await api("POST", `/api/extractions/${row.id}/review`, {
      json: {
        decision: "accepted",
        reason: "p2 TEST acceptance — Rentometer candidate",
        unitTypeId: UNIT_TYPE_ID,
        matchTier: "context",
      },
    });
    if (res.ok) rentoAccepted += 1;
  }
  // MLS — accept first 3
  const { data: mlsDoc } = await admin
    .from("source_documents")
    .select("id")
    .eq("property_id", PROPERTY_ID)
    .eq("source_type", "mls_ri_pdf")
    .order("created_at", { ascending: false })
    .limit(1);
  const { data: mlsRows } = await admin
    .from("extracted_values")
    .select("id, field_key, review_status")
    .eq("source_document_id", mlsDoc?.[0]?.id)
    .eq("review_status", "pending")
    .limit(20);
  let mlsAccepted = 0;
  for (const row of (mlsRows || []).filter((r) => /comp|listing|candidate/i.test(r.field_key)).slice(0, 3)) {
    const res = await api("POST", `/api/extractions/${row.id}/review`, {
      json: {
        decision: "accepted",
        reason: "p2 TEST acceptance — MLS listing",
        unitTypeId: UNIT_TYPE_ID,
        matchTier: "moderate",
      },
    });
    if (res.ok) mlsAccepted += 1;
  }

  const { data: units } = await admin
    .from("comparable_unit_data")
    .select("id, status, source_type, community_amenities, unit_amenities, comparable_property_id")
    .eq("unit_type_id", UNIT_TYPE_ID);
  const approved = (units || []).filter((u) => u.status === "approved");
  const withAmen = approved.filter(
    (u) => (u.community_amenities || []).length + (u.unit_amenities || []).length > 0,
  );
  set("comps_approved", approved.length >= 1 ? "PASS" : "FAIL", {
    helloDataAccepted: accepted,
    rentometerAccepted: rentoAccepted,
    mlsAccepted,
    approvedUnits: approved.length,
    withAmenities: withAmen.length,
  });

  // Use latest in_progress/waiting report or create
  let { data: reports } = await admin
    .from("report_runs")
    .select("id, status, title")
    .eq("property_id", PROPERTY_ID)
    .in("status", ["in_progress", "waiting_on_review"])
    .order("created_at", { ascending: false })
    .limit(1);
  let reportId = reports?.[0]?.id;
  if (!reportId) {
    const created = await api("POST", `/api/properties/${PROPERTY_ID}/reports`, {
      json: {
        unitTypeId: UNIT_TYPE_ID,
        title: "Phase 2A p2 final acceptance TEST",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        preparedBy: "PKL Phase 2A Browser E2E",
        notes: "TEST recommendation $2000–$2070",
      },
      headers: { "Idempotency-Key": `p2-finish-create-${Date.now()}` },
    });
    reportId = unwrap(created.data)?.report?.id;
  }
  set("report", reportId ? "PASS" : "FAIL", { reportId });
  if (!reportId) {
    fs.writeFileSync(path.join(OUT, "finish-results.json"), JSON.stringify(results, null, 2));
    process.exit(1);
  }

  await api("PATCH", `/api/reports/${reportId}`, {
    json: {
      recommendedRentLow: 2000,
      recommendedRentHigh: 2070,
      preparedBy: "PKL Phase 2A Browser E2E",
    },
  });

  // Weekly TEST metrics
  const { data: week } = await admin
    .from("weekly_metrics")
    .select("id")
    .eq("property_id", PROPERTY_ID)
    .eq("week_start", "2026-12-01")
    .maybeSingle();
  if (!week) {
    await admin.from("weekly_metrics").insert({
      organization_id: "1fc677b2-5fc8-4062-af5f-b88def36b2cb",
      property_id: PROPERTY_ID,
      week_start: "2026-12-01",
      week_end: "2026-12-07",
      tours_scheduled: 4,
      tours_completed: 3,
      applications_received: 1,
      staff_notes:
        "TEST data: Test prospects generally responded positively to the unit finishes and in-unit laundry.",
      actions_planned: "TEST: Follow up with interested prospects.",
      feedback_summary:
        "TEST prospects generally responded positively to the unit finishes and in-unit laundry.",
    });
  }

  const narr = await api("POST", `/api/reports/${reportId}/narrative`, {
    json: { force: true },
    headers: { "Idempotency-Key": `p2-finish-narr-${Date.now()}` },
  });
  set("narrative_generate", narr.ok ? "PASS" : "FAIL", { http: narr.status });

  const approve = await api("POST", `/api/reports/${reportId}/narrative/approve`, {
    json: {},
  });
  const snap = unwrap(approve.data)?.snapshot;
  set("narrative_approve", approve.ok && snap?.id ? "PASS" : "FAIL", {
    http: approve.status,
    snapshotId: snap?.id,
    version: snap?.version,
    err: approve.ok ? undefined : approve.data,
  });

  const ack = [
    "missing_weekly",
    "defer_pending_comps",
    "placeholder_narrative",
    "distant_comps",
    "suspicious_sqft",
    "multi_source_rent_gap",
    "photos_unavailable",
  ];
  const fin = await api("POST", `/api/reports/${reportId}/pdf/finalize`, {
    json: { acknowledgedWarningKeys: ack },
    headers: { "Idempotency-Key": `p2-finish-fin-${Date.now()}` },
  });
  const finData = unwrap(fin.data);
  const { data: snapRow } = await admin
    .from("report_snapshots")
    .select("id, version, generated_file_path")
    .eq("report_run_id", reportId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  set(
    "finalize",
    snapRow?.generated_file_path || finData?.storage?.path ? "PASS" : "FAIL",
    {
      http: fin.status,
      snapshotId: snapRow?.id || finData?.snapshotId,
      version: snapRow?.version || finData?.version,
      path: snapRow?.generated_file_path || finData?.storage?.path,
      err: fin.ok ? undefined : fin.data,
    },
  );

  // PDF
  const dl = await api("GET", `/api/reports/${reportId}/pdf/download`);
  const signed = unwrap(dl.data)?.signedUrl;
  let pdfTxt = "";
  let pdfBytes = null;
  if (signed) {
    const pr = await fetch(signed);
    pdfBytes = new Uint8Array(await pr.arrayBuffer());
    fs.writeFileSync(path.join(OUT, `finish-final-v${snapRow?.version || 1}.pdf`), pdfBytes);
    pdfTxt = await pdfText(pdfBytes);
    fs.writeFileSync(path.join(OUT, "finish-final.pdf.txt"), pdfTxt.slice(0, 100000));
  }
  set("pdf_map", /Comparable property map/i.test(pdfTxt) ? "PASS" : "FAIL");
  set(
    "pdf_amenities",
    /Fitness center|Dishwasher|Swimming pool|Elevator|Washer/i.test(pdfTxt) ? "PASS" : "FAIL",
  );
  set("pdf_pricing", /2000/.test(pdfTxt) && /2070/.test(pdfTxt) ? "PASS" : "FAIL");
  set("pdf_identity", /Veterans|p2/i.test(pdfTxt) ? "PASS" : "FAIL");

  const docx = await api("GET", `/api/reports/${reportId}/docx`, { raw: true });
  let docxInfo = { text: "", hasSvg: false };
  if (docx.ok && docx.bytes.byteLength > 1000) {
    fs.writeFileSync(path.join(OUT, `finish-final-v${snapRow?.version || 1}.docx`), docx.bytes);
    docxInfo = await docxProbe(docx.bytes);
  }
  set("docx", docx.ok && docx.bytes.byteLength > 1000 ? "PASS" : "FAIL", {
    bytes: docx.bytes?.byteLength,
  });
  set(
    "docx_map_amenities",
    /Comparable map/i.test(docxInfo.text) &&
      docxInfo.hasSvg &&
      /Fitness center|Dishwasher|Swimming pool|Elevator/i.test(docxInfo.text)
      ? "PASS"
      : "FAIL",
    { hasSvg: docxInfo.hasSvg },
  );

  await api("POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "waiting_on_review" },
  });
  const sent = await api("POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "sent" },
  });
  let { data: reportDrive } = await admin
    .from("report_runs")
    .select("status, drive_file_id")
    .eq("id", reportId)
    .single();
  if (!reportDrive?.drive_file_id) {
    await api("POST", `/api/reports/${reportId}/drive`, {
      json: {},
      headers: { "Idempotency-Key": `p2-finish-drive-${Date.now()}` },
    });
    ({ data: reportDrive } = await admin
      .from("report_runs")
      .select("status, drive_file_id")
      .eq("id", reportId)
      .single());
  }
  if (reportDrive?.drive_file_id) {
    const drive = driveClient();
    const file = await drive.files.get({
      fileId: reportDrive.drive_file_id,
      fields: "id,name,mimeType,size,trashed",
      supportsAllDrives: true,
    });
    set("drive", file.data?.id && !file.data.trashed ? "PASS" : "FAIL", {
      driveFileId: reportDrive.drive_file_id,
      name: file.data?.name,
      size: file.data?.size,
    });
  } else {
    set("drive", "FAIL", { sent: unwrap(sent.data) });
  }

  const qualityFail = ["finalize", "pdf_map", "pdf_pricing", "docx"].some(
    (k) => results[k]?.status === "FAIL",
  );
  if (qualityFail) {
    set("email", "BLOCKED", { reason: "quality blockers" });
  } else {
    const email = await api("POST", `/api/reports/${reportId}/email`, {
      json: {
        to: [MAIL_TO],
        subject: "PKL Rent Intelligence — Phase 2A Final Test Report",
        message:
          "Hi Musharaf,\n\nAttached is the finalized Phase 2A test report for the 30 Veterans - p2 property.\n\nThis report uses test data and is intended to verify the full workflow, including pricing analysis, comparable maps, amenities, PDF generation, Word export, and Google Drive integration.\n\nThanks,\nPKL Rent Intelligence",
      },
      headers: { "Idempotency-Key": `p2-finish-email-${Date.now()}` },
    });
    const ed = unwrap(email.data);
    set(
      "email",
      email.ok && ed.status === "sent" && ed.delivered ? "PASS" : "FAIL",
      {
        http: email.status,
        deliveryStatus: ed.status,
        delivered: ed.delivered,
        message: ed.message,
        recipient: MAIL_TO,
      },
    );
  }

  const { data: sends } = await admin
    .from("report_email_sends")
    .select(
      "status, provider, provider_message_id, recipients, attachment_path, attachment_version",
    )
    .eq("report_run_id", reportId)
    .order("created_at", { ascending: false })
    .limit(1);
  const latest = sends?.[0];
  const recipients = Array.isArray(latest?.recipients) ? latest.recipients : [];
  set(
    "email_audit",
    latest?.status === "sent" &&
      latest?.provider === "gmail" &&
      latest?.provider_message_id &&
      recipients.length === 1 &&
      String(recipients[0]).toLowerCase() === MAIL_TO.toLowerCase()
      ? "PASS"
      : "FAIL",
    {
      deliveryStatus: latest?.status,
      provider: latest?.provider,
      providerMessageId: latest?.provider_message_id,
      recipients,
      attachmentVersion: latest?.attachment_version,
      attachmentPath: latest?.attachment_path,
    },
  );

  const summary = {
    reportId,
    snapshotId: snapRow?.id,
    version: snapRow?.version,
    results,
  };
  fs.writeFileSync(path.join(OUT, "finish-results.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  process.exit(Object.values(results).some((r) => r.status === "FAIL") ? 2 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
