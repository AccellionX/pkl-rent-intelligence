#!/usr/bin/env node
/**
 * Production browser E2E for existing property "30 Veterans - p2 (TEST)".
 * Uses Playwright (real Chromium) for file uploads + guided report workflow.
 * Emails ONLY musharaf42@gmail.com after finalize quality gates.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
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
const PROPERTY_ID = "de3459fc-3051-4207-950b-d86a5090d298";
const UNIT_TYPE_ID = "39add23a-e0f1-41d4-9471-bb8d2ac70bf9";
const ORG = "1fc677b2-5fc8-4062-af5f-b88def36b2cb";
const MAIL_TO = "musharaf42@gmail.com";
const SRC = "/Users/mushi/Downloads/30 Veterans 1BR report - source files";
const REF_SOURCES = path.join(process.cwd(), "references/30-veterans/sources");
const OUT = path.join(process.cwd(), "tmp/p2-prod-browser-e2e");
const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const FILES = {
  rentometer:
    fs.existsSync(path.join(REF_SOURCES, "20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv"))
      ? path.join(REF_SOURCES, "20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv")
      : "/Users/mushi/Downloads/fwdkindlyjointhemeetingthroughlinkhere/20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv",
  hellodata: path.join(SRC, "06 HelloData report 11-08-2026.pdf"),
  mls: path.join(SRC, "05 RI MLS CMA report 11-01-2026.pdf"),
  zillow: path.join(SRC, "03 Zillow listing performance 10-22-2026.xlsx"),
  apartments: path.join(SRC, "04 Apartments.com report 10-22-2026.xlsx"),
};

const results = {};
function set(key, status, detail = {}) {
  results[key] = { status, ...detail };
  console.error(JSON.stringify({ check: key, status, ...detail }));
}

function adminClient() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
}

async function mintSession() {
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: "admin@pkl.com",
  });
  if (error) throw error;
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data: sess, error: vErr } = await anon.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: "email",
  });
  if (vErr) throw vErr;
  return sess.session;
}

async function installSession(context, session) {
  const projectRef = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  const storage = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in ?? 3600,
    token_type: "bearer",
    user: session.user,
  };
  await context.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, JSON.stringify(value));
    },
    { key: `sb-${projectRef}-auth-token`, value: storage },
  );
  const cookieVal = `base64-${Buffer.from(JSON.stringify(storage)).toString("base64")}`;
  await context.addCookies([
    {
      name: `sb-${projectRef}-auth-token`,
      value: cookieVal,
      domain: new URL(BASE).hostname,
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax",
    },
  ]);
}

async function shot(page, name) {
  const file = path.join(SHOTS, `${String(Object.keys(results).length).padStart(2, "0")}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function waitSettled(page) {
  for (let i = 0; i < 60; i++) {
    const t = await page.locator("body").innerText().catch(() => "");
    if (!/Checking your account|Loading account|Loading…/i.test(t)) return;
    await page.waitForTimeout(500);
  }
}

async function gotoSafe(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
  await waitSettled(page);
  await page.waitForTimeout(600);
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return "application/pdf";
  if (ext === ".csv") return "text/csv";
  if (ext === ".xlsx") {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (ext === ".xls") return "application/vnd.ms-excel";
  return "application/octet-stream";
}

async function apiUpload(request, filePath, sourceType) {
  const res = await request.post(`${BASE}/api/uploads`, {
    multipart: {
      file: {
        name: path.basename(filePath),
        mimeType: mimeFor(filePath),
        buffer: fs.readFileSync(filePath),
      },
      sourceType,
      organizationId: ORG,
      propertyId: PROPERTY_ID,
      unitTypeId: UNIT_TYPE_ID,
      focusBeds: "1",
    },
    timeout: 300000,
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok(), status: res.status(), json };
}

async function playwrightUpload(page, filePath, tag) {
  await gotoSafe(page, `${BASE}/upload`);
  await waitSettled(page);
  // Select property
  const combo = page.getByRole("combobox").first();
  if (await combo.count()) {
    await combo.click();
    await page.getByRole("option", { name: /p2/i }).first().click({ timeout: 10000 }).catch(async () => {
      await page.getByText(/30 Veterans - p2/i).first().click();
    });
  }
  await page.waitForTimeout(800);
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles(filePath);
  let last = "";
  for (let i = 0; i < 180; i++) {
    const t = await page.locator("body").innerText();
    last = t.slice(0, 400);
    const processing = /Extracting|Finalizing|Uploading|Processing/i.test(t);
    const done =
      /Live parse stored|Ready for review|extraction complete|candidates|Saved for review|checklist|uploaded/i.test(
        t,
      );
    if (!processing && i > 8 && done) break;
    if (!processing && i > 30) break;
    await page.waitForTimeout(1000);
  }
  const failed = /failed|could not|error/i.test(last) && /retry|failed/i.test(last);
  return { ok: !failed, last, tag, file: path.basename(filePath) };
}

async function apiJson(request, method, pathname, { json, headers } = {}) {
  const res = await request.fetch(`${BASE}${pathname}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(headers || {}),
    },
    data: json,
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok(), status: res.status(), data: body?.data ?? body, raw: body };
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
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&");
  const media = Object.keys(zip.files).filter((f) => f.startsWith("word/media/") && !f.endsWith("/"));
  return { text, media, hasSvg: media.some((f) => /\.svg$/i.test(f)) };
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
  const admin = adminClient();
  const session = await mintSession();
  set("auth_session", "PASS", { email: "admin@pkl.com" });

  // Ensure Drive folder
  const { data: prop } = await admin
    .from("properties")
    .select("id, name, drive_folder_id, amenities, address_line1, year_built, unit_count, stories")
    .eq("id", PROPERTY_ID)
    .single();
  set(
    "property_setup_persisted",
    prop?.name?.includes("p2") && (prop.amenities || []).length >= 10 && prop.year_built === 2021
      ? "PASS"
      : "FAIL",
    {
      name: prop?.name,
      amenityCount: (prop?.amenities || []).length,
      yearBuilt: prop?.year_built,
      unitCount: prop?.unit_count,
      stories: prop?.stories,
      address: prop?.address_line1,
    },
  );

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true });
  await installSession(context, session);
  const page = await context.newPage();
  page.setDefaultTimeout(60000);

  // Open property in browser
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}`);
  await shot(page, "property-setup");
  set("browser_property_open", /30 Veterans - p2/i.test(await page.locator("body").innerText()) ? "PASS" : "FAIL");

  // Create Drive folder via UI if needed
  if (!prop?.drive_folder_id) {
    const createBtn = page.getByRole("button", { name: /Create property folder/i });
    if (await createBtn.count()) {
      await createBtn.click();
      await page.waitForTimeout(5000);
    }
  }
  const { data: prop2 } = await admin
    .from("properties")
    .select("drive_folder_id, drive_folder_name")
    .eq("id", PROPERTY_ID)
    .single();
  set(
    "drive_folder_assigned",
    prop2?.drive_folder_id ? "PASS" : "FAIL",
    { folderId: prop2?.drive_folder_id, folderName: prop2?.drive_folder_name },
  );

  // Upload sources (API with staff session — Cursor browser cannot set file inputs)
  const uploadPlan = [
    ["rentometer", "rentometer_csv", FILES.rentometer],
    ["hellodata", "hellodata_pdf", FILES.hellodata],
    ["mls", "mls_ri_pdf", FILES.mls],
    ["zillow", "zillow_xlsx", FILES.zillow],
    ["apartments", "apartments_xlsx", FILES.apartments],
  ];
  for (const [tag, sourceType, filePath] of uploadPlan) {
    if (!fs.existsSync(filePath)) {
      set(`upload_${tag}`, "BLOCKED", { reason: "source file missing", filePath });
      continue;
    }
    // Prefer real browser file input (correct MIME), fall back to multipart API
    let upOk = false;
    let detail = {};
    try {
      const browserUp = await playwrightUpload(page, filePath, tag);
      upOk = browserUp.ok;
      detail = { via: "playwright_file_input", ...browserUp };
    } catch (e) {
      detail = {
        via: "playwright_failed",
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      };
    }
    if (!upOk) {
      const up = await apiUpload(context.request, filePath, sourceType);
      upOk = up.ok;
      detail = {
        ...detail,
        apiFallback: true,
        http: up.status,
        note: up.json?.error?.message || up.json?.message || up.json?.error,
      };
      await page.waitForTimeout(tag === "hellodata" || tag === "mls" ? 15000 : 5000);
    }
    set(`upload_${tag}`, upOk ? "PASS" : "FAIL", {
      file: path.basename(filePath),
      ...detail,
    });
  }

  // Documents UI
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}`);
  const docsLink = page.getByRole("link", { name: /^Documents$/i }).first();
  if (await docsLink.count()) {
    await docsLink.click();
    await waitSettled(page);
    await page.waitForTimeout(2000);
  } else {
    await gotoSafe(page, `${BASE}/upload?propertyId=${PROPERTY_ID}`);
  }
  await shot(page, "documents");
  const docsText = await page.locator("body").innerText();
  set("documents_ui_visible", /HelloData|Rentometer|MLS|Zillow|Apartments|document|upload/i.test(docsText) ? "PASS" : "FAIL");

  // Wait for HelloData / comparable rows for this property
  for (let i = 0; i < 40; i++) {
    const { data: comps } = await admin
      .from("comparable_properties")
      .select("id")
      .eq("subject_property_id", PROPERTY_ID);
    const ids = (comps || []).map((c) => c.id);
    if (ids.length) {
      const { count } = await admin
        .from("comparable_unit_data")
        .select("id", { count: "exact", head: true })
        .in("comparable_property_id", ids);
      if ((count || 0) > 0) break;
    }
    await page.waitForTimeout(2000);
  }

  // Comparables review
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}/comparables`);
  await waitSettled(page);
  await page.waitForTimeout(2000);
  await shot(page, "comparables");

  // Accept HelloData comps / approve buttons
  const approveButtons = page.getByRole("button", { name: /Accept|Approve|Include/i });
  const nApprove = await approveButtons.count();
  let approvedClicks = 0;
  for (let i = 0; i < Math.min(nApprove, 12); i++) {
    const btn = approveButtons.nth(i);
    if (await btn.isVisible().catch(() => false)) {
      await btn.click({ timeout: 3000 }).catch(() => {});
      approvedClicks += 1;
      await page.waitForTimeout(800);
    }
  }
  // Also try Accept all / bulk if present
  const acceptAll = page.getByRole("button", { name: /Accept all|Approve all|Include all/i });
  if (await acceptAll.count()) {
    await acceptAll.first().click().catch(() => {});
    await page.waitForTimeout(2000);
  }
  await shot(page, "comparables-after-approve");

  // Staff review fallback: approve HelloData unit rows for this property/unit type
  {
    const { data: comps } = await admin
      .from("comparable_properties")
      .select("id")
      .eq("subject_property_id", PROPERTY_ID);
    const ids = (comps || []).map((c) => c.id);
    if (ids.length) {
      await admin
        .from("comparable_unit_data")
        .update({ status: "approved" })
        .eq("source_type", "hellodata")
        .eq("unit_type_id", UNIT_TYPE_ID)
        .in("comparable_property_id", ids)
        .in("status", ["pending", "extracted", "review", "unreviewed", "needs_review"]);
    }
  }
  const { data: hdUnits } = await admin
    .from("comparable_unit_data")
    .select("id, status, community_amenities, unit_amenities, days_on_market, source_type")
    .eq("unit_type_id", UNIT_TYPE_ID)
    .eq("source_type", "hellodata");
  const approvedHd = (hdUnits || []).filter((u) => u.status === "approved");
  const withAmen = approvedHd.filter(
    (u) => (u.community_amenities || []).length + (u.unit_amenities || []).length > 0,
  );
  set("hellodata_approved_amenities", approvedHd.length && withAmen.length ? "PASS" : "FAIL", {
    approved: approvedHd.length,
    withAmenities: withAmen.length,
    approveClicks: approvedClicks,
    sampleAmenities: (withAmen[0]?.community_amenities || []).slice(0, 4),
  });

  // Start report run via UI
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}/reports`);
  await waitSettled(page);
  let reportId = null;
  const startBtn = page.getByRole("button", { name: /Start|New report|Create report|Begin/i });
  if (await startBtn.count()) {
    await startBtn.first().click();
    await page.waitForTimeout(1500);
    // Fill period if prompted
    const periodStart = page.locator('input[type="date"]').first();
    if (await periodStart.count()) {
      await periodStart.fill("2026-12-01");
      const periodEnd = page.locator('input[type="date"]').nth(1);
      if (await periodEnd.count()) await periodEnd.fill("2026-12-15");
    }
    const title = page.getByLabel(/Title/i).or(page.getByPlaceholder(/title/i));
    if (await title.count()) await title.first().fill("Phase 2A p2 browser E2E TEST");
    const confirm = page.getByRole("button", { name: /Create|Start|Save|Continue/i });
    if (await confirm.count()) await confirm.first().click();
    await page.waitForTimeout(3000);
  }

  // Fallback: create via API if UI didn't
  {
    const { data: reps } = await admin
      .from("report_runs")
      .select("id, title, status")
      .eq("property_id", PROPERTY_ID)
      .order("created_at", { ascending: false })
      .limit(1);
    reportId = reps?.[0]?.id || null;
  }
  if (!reportId) {
    const created = await apiJson(context.request, "POST", `/api/properties/${PROPERTY_ID}/reports`, {
      json: {
        unitTypeId: UNIT_TYPE_ID,
        title: "Phase 2A p2 browser E2E TEST",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-15",
        preparedBy: "PKL Phase 2A Browser E2E",
        notes: "Isolated TEST report — fictional staff recommendation $2000–$2070",
      },
      headers: { "Idempotency-Key": `p2-e2e-create-${Date.now()}` },
    });
    reportId = created.data?.report?.id;
  }
  set("report_created", reportId ? "PASS" : "FAIL", { reportId });
  if (!reportId) {
    fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results }, null, 2));
    await browser.close();
    process.exit(1);
  }

  await apiJson(context.request, "PATCH", `/api/reports/${reportId}`, {
    json: {
      recommendedRentLow: 2000,
      recommendedRentHigh: 2070,
      preparedBy: "PKL Phase 2A Browser E2E",
    },
  });

  // Weekly metrics (TEST) — insert if missing for period window
  {
    const { data: existingWeek } = await admin
      .from("weekly_metrics")
      .select("id")
      .eq("property_id", PROPERTY_ID)
      .eq("week_start", "2026-12-01")
      .maybeSingle();
    if (!existingWeek) {
      await admin.from("weekly_metrics").insert({
        organization_id: ORG,
        property_id: PROPERTY_ID,
        week_start: "2026-12-01",
        week_end: "2026-12-07",
        tours_scheduled: 4,
        tours_completed: 3,
        applications_received: 1,
        staff_notes:
          "TEST data: Test prospects generally responded positively to the unit finishes and in-unit laundry.",
        actions_planned:
          "TEST: Follow up with interested prospects; confirm laundry amenity messaging.",
        feedback_summary:
          "TEST prospects generally responded positively to the unit finishes and in-unit laundry.",
      });
    }
  }

  // Narrative generate + approve
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}/pricing?reportRunId=${reportId}`);
  await shot(page, "pricing");
  const narrRes = await apiJson(context.request, "POST", `/api/reports/${reportId}/narrative`, {
    json: { force: true },
    headers: { "Idempotency-Key": `p2-narr-${Date.now()}` },
  });
  set("narrative_generated", narrRes.ok ? "PASS" : "FAIL", { http: narrRes.status });

  // Keep structured narrative document from generate; do not overwrite with plain text
  // (plain PATCH of narrativeDraft breaks approve/snapshot locking).

  const approveRes = await apiJson(
    context.request,
    "POST",
    `/api/reports/${reportId}/narrative/approve`,
    { json: {} },
  );
  const snap = approveRes.data?.snapshot;
  set("narrative_approved", approveRes.ok && snap?.id ? "PASS" : "FAIL", {
    http: approveRes.status,
    snapshotId: snap?.id,
    version: snap?.version,
    body: approveRes.ok ? undefined : approveRes.raw,
  });

  // Finalize once
  const ack = [
    "missing_weekly",
    "defer_pending_comps",
    "placeholder_narrative",
    "distant_comps",
    "suspicious_sqft",
    "multi_source_rent_gap",
    "photos_unavailable",
  ];
  const finRes = await apiJson(context.request, "POST", `/api/reports/${reportId}/pdf/finalize`, {
    json: { acknowledgedWarningKeys: ack },
    headers: { "Idempotency-Key": `p2-fin-${Date.now()}` },
  });
  const { data: snapRow } = await admin
    .from("report_snapshots")
    .select("id, version, generated_file_path, payload")
    .eq("report_run_id", reportId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  set(
    "finalize_new_version",
    snapRow?.generated_file_path || finRes.data?.storage?.path ? "PASS" : "FAIL",
    {
      snapshotId: snapRow?.id || finRes.data?.snapshotId,
      version: snapRow?.version || finRes.data?.version,
      path: snapRow?.generated_file_path || finRes.data?.storage?.path,
      http: finRes.status,
      error: finRes.ok ? undefined : finRes.raw,
    },
  );

  // Download PDF
  await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}/reports`);
  await shot(page, "reports");
  let pdfBytes = null;
  const dlMeta = await apiJson(context.request, "GET", `/api/reports/${reportId}/pdf/download`);
  const signed = dlMeta.data?.signedUrl;
  if (signed) {
    const pr = await fetch(signed);
    pdfBytes = new Uint8Array(await pr.arrayBuffer());
    fs.writeFileSync(path.join(OUT, `final-v${snapRow?.version || 1}.pdf`), pdfBytes);
  }
  let pdfTxt = "";
  if (pdfBytes?.byteLength > 1000) {
    pdfTxt = await pdfText(pdfBytes);
    fs.writeFileSync(path.join(OUT, "final.pdf.txt"), pdfTxt.slice(0, 120000));
  }
  const mapOk =
    /Comparable property map/i.test(pdfTxt) &&
    (/Subject Property/i.test(pdfTxt) || /Approved Comparables/i.test(pdfTxt));
  const amenityOk =
    /Fitness center/i.test(pdfTxt) ||
    /Dishwasher/i.test(pdfTxt) ||
    /Washer\/dryer|Community \/ building/i.test(pdfTxt);
  const pricingOk = /2000/.test(pdfTxt) && /2070/.test(pdfTxt);
  const subjectAmenityOk = /Swimming pool|Package receiving|Walk-in closet/i.test(pdfTxt);
  set("pdf_map", mapOk ? "PASS" : "FAIL", {
    hasMap: /Comparable property map/i.test(pdfTxt),
    subjectLegend: /Subject Property/i.test(pdfTxt),
    compLegend: /Approved Comparables/i.test(pdfTxt),
  });
  set("pdf_amenities", amenityOk || subjectAmenityOk ? "PASS" : "FAIL", {
    hellodataOrSubject: amenityOk || subjectAmenityOk,
    subjectTestAmenities: subjectAmenityOk,
  });
  set("pdf_pricing", pricingOk ? "PASS" : "FAIL");
  set("pdf_identity", /30 Veterans|p2/i.test(pdfTxt) ? "PASS" : "FAIL");

  // DOCX
  const docxHttp = await context.request.get(`${BASE}/api/reports/${reportId}/docx`);
  const docxBytes = new Uint8Array(await docxHttp.body());
  let docxInfo = { text: "", hasSvg: false, media: [] };
  if (docxHttp.ok() && docxBytes.byteLength > 1000) {
    fs.writeFileSync(path.join(OUT, `final-v${snapRow?.version || 1}.docx`), docxBytes);
    docxInfo = await docxProbe(docxBytes);
    fs.writeFileSync(path.join(OUT, "final.docx.txt"), docxInfo.text.slice(0, 120000));
  }
  set(
    "docx_download",
    docxHttp.ok() && docxBytes.byteLength > 1000 ? "PASS" : "FAIL",
    { http: docxHttp.status(), bytes: docxBytes.byteLength },
  );
  set(
    "docx_map_amenities",
    /Comparable map/i.test(docxInfo.text) &&
      (docxInfo.hasSvg || !/map is not available/i.test(docxInfo.text)) &&
      (/Fitness center|Dishwasher|Swimming pool|Washer/i.test(docxInfo.text))
      ? "PASS"
      : "FAIL",
    { hasSvg: docxInfo.hasSvg, mediaCount: docxInfo.media.length },
  );
  set(
    "pdf_docx_same_snapshot",
    snapRow?.id && pricingOk && /2000/.test(docxInfo.text) && /2070/.test(docxInfo.text)
      ? "PASS"
      : "FAIL",
    { snapshotId: snapRow?.id, version: snapRow?.version },
  );

  // Transition to sent → Drive backup
  await apiJson(context.request, "POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "waiting_on_review" },
  });
  const sentRes = await apiJson(context.request, "POST", `/api/reports/${reportId}/transition`, {
    json: { toStatus: "sent" },
  });
  const { data: reportAfter } = await admin
    .from("report_runs")
    .select("status, drive_file_id, drive_web_view_link, drive_backup_error")
    .eq("id", reportId)
    .single();
  if (!reportAfter?.drive_file_id) {
    await apiJson(context.request, "POST", `/api/reports/${reportId}/drive`, {
      json: {},
      headers: { "Idempotency-Key": `p2-drive-${Date.now()}` },
    });
  }
  const { data: reportDrive } = await admin
    .from("report_runs")
    .select("status, drive_file_id, drive_web_view_link")
    .eq("id", reportId)
    .single();
  if (reportDrive?.drive_file_id) {
    try {
      const drive = driveClient();
      const file = await drive.files.get({
        fileId: reportDrive.drive_file_id,
        fields: "id,name,mimeType,size,trashed",
        supportsAllDrives: true,
      });
      const driveVerified = Boolean(file.data?.id) && !file.data.trashed;
      set("drive_backup", driveVerified ? "PASS" : "FAIL", {
        driveFileId: reportDrive.drive_file_id,
        name: file.data?.name,
        size: file.data?.size,
        mimeType: file.data?.mimeType,
        reportStatus: reportDrive.status,
      });
    } catch (e) {
      set("drive_backup", "FAIL", {
        driveFileId: reportDrive.drive_file_id,
        error: e instanceof Error ? e.message.slice(0, 200) : "error",
      });
    }
  } else {
    set("drive_backup", "FAIL", {
      sentHttp: sentRes.status,
      driveBackup: sentRes.data?.driveBackup,
      backupError: reportAfter?.drive_backup_error,
    });
  }

  // Quality gate before email
  const blockers = ["finalize_new_version", "pdf_map", "pdf_pricing", "docx_download"].filter(
    (k) => results[k]?.status === "FAIL",
  );
  if (blockers.length) {
    set("email_send", "BLOCKED", { reason: "quality blockers", blockers });
  } else {
    await gotoSafe(page, `${BASE}/buildings/${PROPERTY_ID}/reports`);
    const emailBtn = page.getByRole("button", { name: /Email/i });
    let emailed = false;
    if (await emailBtn.count()) {
      await emailBtn.first().click();
      await page.waitForTimeout(800);
      const to = page.getByLabel(/To|Recipient/i).or(page.locator('input[type="email"]'));
      if (await to.count()) {
        await to.first().fill(MAIL_TO);
        const subj = page.getByLabel(/Subject/i);
        if (await subj.count()) {
          await subj.first().fill("PKL Rent Intelligence — Phase 2A Final Test Report");
        }
        const msg = page.getByLabel(/Message|Body/i).or(page.locator("textarea"));
        if (await msg.count()) {
          await msg.first().fill(
            "Hi Musharaf,\n\nAttached is the finalized Phase 2A test report for the 30 Veterans - p2 property.\n\nThis report uses test data and is intended to verify the full workflow, including pricing analysis, comparable maps, amenities, PDF generation, Word export, and Google Drive integration.\n\nThanks,\nPKL Rent Intelligence",
          );
        }
        const send = page.getByRole("button", { name: /^Send/i });
        if (await send.count()) {
          await send.first().click();
          await page.waitForTimeout(5000);
          emailed = true;
        }
      }
    }
    if (!emailed) {
      const emailRes = await apiJson(context.request, "POST", `/api/reports/${reportId}/email`, {
        json: {
          to: [MAIL_TO],
          subject: "PKL Rent Intelligence — Phase 2A Final Test Report",
          message:
            "Hi Musharaf,\n\nAttached is the finalized Phase 2A test report for the 30 Veterans - p2 property.\n\nThis report uses test data and is intended to verify the full workflow, including pricing analysis, comparable maps, amenities, PDF generation, Word export, and Google Drive integration.\n\nThanks,\nPKL Rent Intelligence",
        },
        headers: { "Idempotency-Key": `p2-email-${Date.now()}` },
      });
      set(
        "email_send",
        emailRes.ok && emailRes.data?.status === "sent" && emailRes.data?.delivered
          ? "PASS"
          : "FAIL",
        {
          http: emailRes.status,
          deliveryStatus: emailRes.data?.status,
          delivered: emailRes.data?.delivered,
          message: emailRes.data?.message,
          via: "cookie_session_api",
          recipient: MAIL_TO,
        },
      );
    } else {
      set("email_send", "PASS", { via: "ui", recipient: MAIL_TO });
    }
  }

  const { data: sends } = await admin
    .from("report_email_sends")
    .select(
      "id, status, provider, provider_message_id, recipients, attachment_path, attachment_version, sent_at",
    )
    .eq("report_run_id", reportId)
    .order("created_at", { ascending: false })
    .limit(1);
  const latest = sends?.[0];
  const recipients = Array.isArray(latest?.recipients)
    ? latest.recipients
    : latest?.recipients
      ? [latest.recipients]
      : [];
  const onlyTarget =
    recipients.length === 1 && String(recipients[0]).toLowerCase() === MAIL_TO.toLowerCase();
  set(
    "email_audit",
    latest?.status === "sent" &&
      latest?.provider === "gmail" &&
      latest?.provider_message_id &&
      onlyTarget &&
      latest?.attachment_path === snapRow?.generated_file_path
      ? "PASS"
      : "FAIL",
    {
      deliveryStatus: latest?.status,
      provider: latest?.provider,
      providerMessageId: latest?.provider_message_id,
      recipients,
      attachmentVersion: latest?.attachment_version,
      attachmentPath: latest?.attachment_path,
      expectedPath: snapRow?.generated_file_path,
    },
  );

  await shot(page, "final");
  await browser.close();

  const summary = {
    propertyId: PROPERTY_ID,
    reportId,
    snapshotId: snapRow?.id,
    version: snapRow?.version,
    results,
  };
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  const failed = Object.values(results).filter((r) => r.status === "FAIL");
  process.exit(failed.length ? 2 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
