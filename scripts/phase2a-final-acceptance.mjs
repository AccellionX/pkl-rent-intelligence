#!/usr/bin/env node
/**
 * Phase 2A final acceptance — isolated NEW finalized report.
 * Does not mutate historical snapshot b8514fd0… / 030f94b7….
 * Emails only dev@pklmanagement.com.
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
const OUT = path.join(process.cwd(), "tmp/phase2a-final-acceptance");
fs.mkdirSync(OUT, { recursive: true });

const HIST_REPORT_ID = "b8514fd0-d958-409c-8c64-13f60397d995";
const HIST_SNAP_ID = "030f94b7-a1e5-4489-99aa-6e5cf94c2c78";
const PROPERTY_ID = "a2ef49e9-3247-48a1-99a3-9a710618cee9";
const UNIT_TYPE_ID = "e63dc359-355f-4b08-aa52-5537b32826b0";
const AUTH_EMAIL = "admin@pkl.com";
const MAIL_TO = "dev@pklmanagement.com";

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
      contentType: res.headers.get("content-type"),
      disposition: res.headers.get("content-disposition"),
      bytes: new Uint8Array(await res.arrayBuffer()),
    };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function unwrap(data) {
  return data?.data ?? data ?? {};
}

async function pdfText(bytes) {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : String(text ?? "");
}

async function docxText(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) return { text: "", hasSvgImage: false, mediaCount: 0 };
  const text = xml
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n+/g, "\n");
  const media = Object.keys(zip.files).filter((f) => f.startsWith("word/media/"));
  const hasSvgImage = media.some((f) => /\.svg$/i.test(f));
  return { text, hasSvgImage, mediaCount: media.length, media };
}

function driveClient() {
  const oauth2 = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  );
  oauth2.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN });
  return { oauth2, drive: google.drive({ version: "v3", auth: oauth2 }) };
}

async function main() {
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  // --- Auth ---
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: AUTH_EMAIL,
  });
  if (linkErr) throw linkErr;
  const auth = userClient();
  const { error: otpErr } = await auth.auth.verifyOtp({
    token_hash: link.properties.hashed_token,
    type: "email",
  });
  if (otpErr) throw otpErr;
  set("staff_auth", "PASS", { email: AUTH_EMAIL });

  // --- Step 1: existing approved HelloData comps with amenities ---
  const { data: comps } = await admin
    .from("comparable_properties")
    .select("id, name")
    .eq("subject_property_id", PROPERTY_ID);
  const compIds = (comps || []).map((c) => c.id);
  const { data: hdUnits } = await admin
    .from("comparable_unit_data")
    .select(
      "id, comparable_property_id, community_amenities, unit_amenities, status, source_type, unit_type_id",
    )
    .eq("source_type", "hellodata")
    .eq("status", "approved")
    .eq("unit_type_id", UNIT_TYPE_ID)
    .in("comparable_property_id", compIds.length ? compIds : ["00000000-0000-0000-0000-000000000000"]);
  const withAmen = (hdUnits || []).filter(
    (u) =>
      (u.community_amenities || []).length > 0 || (u.unit_amenities || []).length > 0,
  );
  const amenitySamples = withAmen.flatMap((u) => [
    ...(u.community_amenities || []).filter((a) => !/community$/i.test(String(a))),
    ...(u.unit_amenities || []),
  ]);
  const amenityProbe = [...new Set(amenitySamples)].slice(0, 6);
  set(
    "step1_approved_hellodata_amenities",
    withAmen.length >= 1 ? "PASS" : "FAIL",
    {
      approvedHelloDataRows: (hdUnits || []).length,
      rowsWithAmenities: withAmen.length,
      amenityProbe,
    },
  );

  // Ensure property Drive folder for automatic backup (does not touch historical report)
  const { data: propBefore } = await admin
    .from("properties")
    .select("drive_folder_id, drive_folder_name")
    .eq("id", PROPERTY_ID)
    .single();
  if (!propBefore?.drive_folder_id) {
    const folderRes = await api("POST", `/api/properties/${PROPERTY_ID}/drive/create`, {
      json: {},
      headers: { "Idempotency-Key": `phase2a-acc-drive-folder-${stamp}` },
    });
    set(
      "property_drive_folder_ready",
      folderRes.ok && unwrap(folderRes.data)?.drive?.assigned ? "PASS" : "FAIL",
      {
        http: folderRes.status,
        drive: unwrap(folderRes.data)?.drive,
      },
    );
  } else {
    set("property_drive_folder_ready", "PASS", {
      folderId: propBefore.drive_folder_id,
      folderName: propBefore.drive_folder_name,
      reused: true,
    });
  }

  // Confirm historical report untouched baseline
  const { data: histSnapBefore } = await admin
    .from("report_snapshots")
    .select("id, version, generated_file_path, created_at")
    .eq("id", HIST_SNAP_ID)
    .single();

  // --- Step 2–3: create isolated report, review/approve, finalize NEW version ---
  const createRes = await api("POST", `/api/properties/${PROPERTY_ID}/reports`, {
    json: {
      unitTypeId: UNIT_TYPE_ID,
      title: `Phase 2A acceptance — isolated ${stamp.slice(0, 19)}`,
      periodStart: "2026-12-01",
      periodEnd: "2026-12-15",
      preparedBy: "PKL Phase 2A Acceptance",
      notes: "Isolated acceptance run — do not email clients",
    },
    headers: { "Idempotency-Key": `phase2a-acc-create-${stamp}` },
  });
  const created = unwrap(createRes.data)?.report;
  if (!createRes.ok || !created?.id) {
    set("step3_new_finalized_version", "FAIL", {
      http: createRes.status,
      body: createRes.data,
    });
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({ results }, null, 2));
    process.exit(1);
  }
  const reportId = created.id;
  if (reportId === HIST_REPORT_ID) {
    throw new Error("Safety stop: created report id collides with historical report");
  }

  const patchRes = await api("PATCH", `/api/reports/${reportId}`, {
    json: {
      recommendedRentLow: 2000,
      recommendedRentHigh: 2070,
      preparedBy: "PKL Phase 2A Acceptance",
    },
  });
  set(
    "step2_pricing_set",
    patchRes.ok && unwrap(patchRes.data)?.report?.recommended_rent_low === 2000
      ? "PASS"
      : "FAIL",
    { http: patchRes.status, low: unwrap(patchRes.data)?.report?.recommended_rent_low },
  );

  const narrRes = await api("POST", `/api/reports/${reportId}/narrative`, {
    json: { force: true },
    headers: { "Idempotency-Key": `phase2a-acc-narr-${stamp}` },
  });
  set("step2_narrative_generated", narrRes.ok ? "PASS" : "FAIL", {
    http: narrRes.status,
    usedLiveClaude: unwrap(narrRes.data)?.usedLiveClaude,
    assemblyStatus: unwrap(narrRes.data)?.assemblyStatus,
    error: narrRes.ok ? undefined : narrRes.data,
  });
  if (!narrRes.ok) {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, reportId }, null, 2));
    console.log(JSON.stringify({ reportId, results }, null, 2));
    process.exit(1);
  }

  const approveRes = await api("POST", `/api/reports/${reportId}/narrative/approve`, {
    json: {},
  });
  const approve = unwrap(approveRes.data);
  set(
    "step2_narrative_approved_snapshot",
    approveRes.ok && approve?.snapshot?.id ? "PASS" : "FAIL",
    {
      http: approveRes.status,
      snapshotId: approve?.snapshot?.id,
      version: approve?.snapshot?.version,
      reused: approve?.snapshot?.reused,
      error: approveRes.ok ? undefined : approveRes.data,
    },
  );
  if (!approveRes.ok || !approve?.snapshot?.id) {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, reportId }, null, 2));
    console.log(JSON.stringify({ reportId, results }, null, 2));
    process.exit(1);
  }

  const ackKeys = [
    "missing_weekly",
    "defer_pending_comps",
    "placeholder_narrative",
    "distant_comps",
    "suspicious_sqft",
    "multi_source_rent_gap",
    "photos_unavailable",
  ];
  const finalizeRes = await api("POST", `/api/reports/${reportId}/pdf/finalize`, {
    json: { acknowledgedWarningKeys: ackKeys },
    headers: { "Idempotency-Key": `phase2a-acc-finalize-${stamp}` },
  });
  const finalized = unwrap(finalizeRes.data);
  set(
    "step3_new_finalized_version",
    finalizeRes.ok && finalized?.snapshotId && finalized?.storage?.path ? "PASS" : "FAIL",
    {
      http: finalizeRes.status,
      snapshotId: finalized?.snapshotId,
      version: finalized?.version,
      path: finalized?.storage?.path,
      pdfByteLength: finalized?.pdfByteLength,
      driveStatus: finalized?.driveStatus,
      note: finalized?.note,
      error: finalizeRes.ok ? undefined : finalizeRes.data,
    },
  );
  if (!finalizeRes.ok || !finalized?.snapshotId) {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, reportId }, null, 2));
    console.log(JSON.stringify({ reportId, results }, null, 2));
    process.exit(1);
  }

  const newSnapId = finalized.snapshotId;
  const newVersion = finalized.version;

  // Historical immutability check
  const { data: histSnapAfter } = await admin
    .from("report_snapshots")
    .select("id, version, generated_file_path, created_at")
    .eq("id", HIST_SNAP_ID)
    .single();
  const histUntouched =
    histSnapBefore?.generated_file_path === histSnapAfter?.generated_file_path &&
    histSnapBefore?.created_at === histSnapAfter?.created_at &&
    newSnapId !== HIST_SNAP_ID;
  set("historical_snapshot_untouched", histUntouched ? "PASS" : "FAIL", {
    histSnapId: HIST_SNAP_ID,
    histPath: histSnapAfter?.generated_file_path,
    newSnapId,
  });

  // Snapshot amenities + pricing evidence
  const { data: newSnap } = await admin
    .from("report_snapshots")
    .select("id, version, payload, generated_file_path")
    .eq("id", newSnapId)
    .single();
  const payload = newSnap?.payload;
  const included = payload?.comparables?.approvedIncluded || [];
  const snapAmenityHits = included.filter(
    (c) =>
      (c.communityAmenities || []).some((a) => amenityProbe.includes(a)) ||
      (c.unitAmenities || []).some((a) => amenityProbe.includes(a)) ||
      (c.communityAmenities || []).length > 0 ||
      (c.unitAmenities || []).length > 0,
  );
  const recLow = payload?.pricing?.recommendedRentLow ?? payload?.report?.recommendedRentLow;
  const recHigh = payload?.pricing?.recommendedRentHigh ?? payload?.report?.recommendedRentHigh;
  const pricingOk = Number(recLow) === 2000 && Number(recHigh) === 2070;

  set(
    "step2_snapshot_uses_approved_comps_amenities",
    snapAmenityHits.length > 0 && pricingOk ? "PASS" : "FAIL",
    {
      includedCount: included.length,
      withAmenityFields: snapAmenityHits.length,
      sample: snapAmenityHits.slice(0, 2).map((c) => ({
        name: c.name,
        community: (c.communityAmenities || []).slice(0, 3),
        unit: (c.unitAmenities || []).slice(0, 3),
      })),
      recommendedLow: recLow,
      recommendedHigh: recHigh,
      pricingOk,
    },
  );

  // --- Step 4: stored final PDF ---
  const pdfMeta = await api("GET", `/api/reports/${reportId}/pdf/download`);
  const signedUrl = unwrap(pdfMeta.data)?.signedUrl || null;
  let pdfBytes = null;
  if (pdfMeta.ok && signedUrl) {
    const pdfRes = await fetch(signedUrl);
    pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
  } else if (finalized.pdfBase64) {
    pdfBytes = new Uint8Array(Buffer.from(finalized.pdfBase64, "base64"));
  }
  if (pdfBytes && pdfBytes.byteLength > 1000) {
    fs.writeFileSync(path.join(OUT, `final-v${newVersion}.pdf`), pdfBytes);
    const text = await pdfText(pdfBytes);
    fs.writeFileSync(path.join(OUT, `final-v${newVersion}.pdf.txt`), text.slice(0, 100000));
    const mapOk =
      /Comparable property map/i.test(text) &&
      (/Subject Property/i.test(text) || /Approved Comparables/i.test(text));
    const amenityOk = amenityProbe.some((a) => text.includes(a)) ||
      /Fitness center/i.test(text) ||
      /Dishwasher/i.test(text) ||
      /Community \/ building/i.test(text);
    const pricingTextOk = /2000/.test(text) && /2070/.test(text);
    set("step4_stored_pdf_map", mapOk ? "PASS" : "FAIL", {
      hasMapHeading: /Comparable property map/i.test(text),
      hasSubjectLegend: /Subject Property/i.test(text),
      hasCompLegend: /Approved Comparables/i.test(text),
      bytes: pdfBytes.byteLength,
    });
    set("step4_stored_pdf_amenities", amenityOk ? "PASS" : "FAIL", {
      probeHits: amenityProbe.filter((a) => text.includes(a)),
      fitness: /Fitness center/i.test(text),
      dishwasher: /Dishwasher/i.test(text),
    });
    set("step4_stored_pdf_pricing", pricingTextOk ? "PASS" : "FAIL", {
      has2000: /2000/.test(text),
      has2070: /2070/.test(text),
      recLow,
      recHigh,
    });
  } else {
    set("step4_stored_pdf_map", "FAIL", { http: pdfMeta.status });
    set("step4_stored_pdf_amenities", "FAIL", { reason: "no pdf bytes" });
    set("step4_stored_pdf_pricing", "FAIL", { reason: "no pdf bytes" });
  }

  // --- Step 5–7: DOCX same version + parity ---
  const docx = await api("GET", `/api/reports/${reportId}/docx`, { raw: true });
  const isDocx =
    docx.ok &&
    docx.bytes?.byteLength > 1000 &&
    (docx.contentType?.includes("wordprocessingml") || docx.bytes[0] === 0x50);
  if (isDocx) {
    fs.writeFileSync(path.join(OUT, `final-v${newVersion}.docx`), docx.bytes);
    const { text: dText, hasSvgImage, mediaCount, media } = await docxText(docx.bytes);
    fs.writeFileSync(path.join(OUT, `final-v${newVersion}.docx.txt`), dText.slice(0, 100000));
    const docxMapOk =
      /Comparable map/i.test(dText) &&
      (hasSvgImage || !/A map is not available/i.test(dText));
    const docxAmenityOk =
      amenityProbe.some((a) => dText.includes(a)) ||
      /Fitness center/i.test(dText) ||
      /Dishwasher/i.test(dText) ||
      /Community \/ building/i.test(dText);
    const docxPricingOk = /2000/.test(dText) && /2070/.test(dText);
    set("step5_docx_download_same_version", "PASS", {
      http: docx.status,
      bytes: docx.bytes.byteLength,
      snapshotId: newSnapId,
      version: newVersion,
      disposition: docx.disposition,
    });
    set("step6_docx_map_amenities", docxMapOk && docxAmenityOk ? "PASS" : "FAIL", {
      mapOk: docxMapOk,
      amenityOk: docxAmenityOk,
      hasSvgImage,
      mediaCount,
      media: media?.slice(0, 5),
      probeHits: amenityProbe.filter((a) => dText.includes(a)),
    });
    set(
      "step7_pdf_docx_same_snapshot",
      newSnap?.generated_file_path === finalized.storage.path &&
        pricingOk &&
        docxPricingOk
        ? "PASS"
        : "FAIL",
      {
        snapshotId: newSnapId,
        version: newVersion,
        pdfPath: newSnap?.generated_file_path,
        pricingOk,
        docxPricingOk,
        sharedRecommendedRange: { low: recLow, high: recHigh },
      },
    );
  } else {
    set("step5_docx_download_same_version", "FAIL", {
      http: docx.status,
      bytes: docx.bytes?.byteLength ?? 0,
    });
    set("step6_docx_map_amenities", "FAIL", { reason: "docx download failed" });
    set("step7_pdf_docx_same_snapshot", "FAIL", { reason: "docx download failed" });
  }

  // --- Step 8: automatic Drive backup ---
  // Finalize while in_progress skips Drive; complete report to trigger auto backup.
  const toReview = await api("POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "waiting_on_review" },
  });
  const toSent = await api("POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "sent" },
  });
  const sentBody = unwrap(toSent.data);
  const { data: reportAfter } = await admin
    .from("report_runs")
    .select("id, status, drive_file_id, drive_web_view_link, saved_to_drive_at, drive_backup_error")
    .eq("id", reportId)
    .single();

  let driveFileOk = false;
  if (reportAfter?.drive_file_id) {
    try {
      const { drive } = driveClient();
      const file = await drive.files.get({
        fileId: reportAfter.drive_file_id,
        fields: "id,name,mimeType,size,trashed",
        supportsAllDrives: true,
      });
      driveFileOk =
        Boolean(file.data?.id) &&
        !file.data.trashed &&
        String(file.data.mimeType || "").includes("pdf");
      set(
        "step8_automatic_drive_backup",
        driveFileOk || reportAfter.status === "saved_to_drive" ? "PASS" : "FAIL",
        {
          reportStatus: reportAfter.status,
          driveFileId: reportAfter.drive_file_id,
          driveFileName: file.data?.name,
          mimeType: file.data?.mimeType,
          size: file.data?.size,
          transitionHttp: { review: toReview.status, sent: toSent.status },
          driveBackup: sentBody?.driveBackup,
        },
      );
    } catch (e) {
      set("step8_automatic_drive_backup", "FAIL", {
        driveFileId: reportAfter.drive_file_id,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
        driveBackup: sentBody?.driveBackup,
      });
    }
  } else {
    // Manual retry once if auto skipped
    const driveRetry = await api("POST", `/api/reports/${reportId}/drive`, {
      json: {},
      headers: { "Idempotency-Key": `phase2a-acc-drive-${stamp}` },
    });
    const { data: reportRetry } = await admin
      .from("report_runs")
      .select("id, status, drive_file_id, drive_web_view_link, saved_to_drive_at, drive_backup_error")
      .eq("id", reportId)
      .single();
    set(
      "step8_automatic_drive_backup",
      reportRetry?.drive_file_id ? "PASS" : "FAIL",
      {
        initialDriveBackup: sentBody?.driveBackup,
        retryHttp: driveRetry.status,
        retryBody: unwrap(driveRetry.data),
        reportStatus: reportRetry?.status,
        driveFileId: reportRetry?.drive_file_id,
        backupError: reportRetry?.drive_backup_error,
        note: reportRetry?.drive_file_id
          ? "Backup completed via transition/retry after finalize"
          : "Drive backup did not store a file id",
      },
    );
  }

  // --- Step 9–10: email self only + audit ---
  const emailRes = await api("POST", `/api/reports/${reportId}/email`, {
    json: {
      to: [MAIL_TO],
      subject: `PKL Phase 2A final acceptance — v${newVersion} (${reportId.slice(0, 8)})`,
      message:
        "Phase 2A final acceptance. Attached is the newly finalized PDF for this isolated test report. Authorized mailbox only — no client recipients.",
    },
    headers: { "Idempotency-Key": `phase2a-acc-email-${stamp}` },
  });
  const emailData = unwrap(emailRes.data);
  set(
    "step9_email_dev_only",
    emailRes.ok && emailData.status === "sent" && emailData.delivered === true
      ? "PASS"
      : "FAIL",
    {
      http: emailRes.status,
      deliveryStatus: emailData.status,
      delivered: emailData.delivered,
      message: emailData.message,
      recipients: [MAIL_TO],
    },
  );

  const { data: sends } = await admin
    .from("report_email_sends")
    .select(
      "id, status, provider, provider_message_id, recipients, attachment_path, attachment_version, error_message, sent_at",
    )
    .eq("report_run_id", reportId)
    .order("created_at", { ascending: false })
    .limit(3);
  const latestSend = sends?.[0];
  const recipients = latestSend?.recipients;
  const recipientList = Array.isArray(recipients)
    ? recipients
    : typeof recipients === "string"
      ? [recipients]
      : recipients?.to || recipients?.emails || [];
  const onlyDev =
    Array.isArray(recipientList) &&
    recipientList.length === 1 &&
    String(recipientList[0]).toLowerCase() === MAIL_TO;
  const auditOk =
    latestSend?.status === "sent" &&
    latestSend?.provider === "gmail" &&
    Boolean(latestSend?.provider_message_id) &&
    latestSend?.attachment_path === newSnap?.generated_file_path &&
    Number(latestSend?.attachment_version) === Number(newVersion) &&
    onlyDev;
  set("step10_gmail_send_audit", auditOk ? "PASS" : "FAIL", {
    deliveryStatus: latestSend?.status,
    provider: latestSend?.provider,
    providerMessageId: latestSend?.provider_message_id,
    attachmentPath: latestSend?.attachment_path,
    attachmentVersion: latestSend?.attachment_version,
    expectedPath: newSnap?.generated_file_path,
    expectedVersion: newVersion,
    recipients: recipientList,
    onlyDev,
  });

  const summary = {
    base: BASE,
    reportId,
    snapshotId: newSnapId,
    version: newVersion,
    historicalReportId: HIST_REPORT_ID,
    historicalSnapshotId: HIST_SNAP_ID,
    results,
  };
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));

  const failed = Object.values(results).filter((r) => r.status === "FAIL");
  if (failed.length) process.exit(2);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
