#!/usr/bin/env node
/**
 * Production E2E: create "30 veterans - latest test", upload Veterans pack + photos,
 * walk guided flow through narrative approve / preview as far as possible.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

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
const ORG = "1fc677b2-5fc8-4062-af5f-b88def36b2cb";
const PROPERTY_NAME = "30 veterans - latest test";
const SRC = "/Users/mushi/Downloads/30 Veterans 1BR report - source files";
const PHOTO_DIR = path.join(SRC, "photo captures");
const RENTOMETER_CSV =
  "/Users/mushi/Downloads/fwdkindlyjointhemeetingthroughlinkhere/20261203-Rentometer-30_Veterans_Memorial_Pkwy_East_Providence_RI_02914_USA-1-bed-KL.csv";

const OUT = path.join(process.cwd(), "tmp/veterans-latest-e2e");
const SHOTS = path.join(OUT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const FILES = {
  hellodata: path.join(SRC, "06 HelloData report 11-08-2026.pdf"),
  mls: path.join(SRC, "05 RI MLS CMA report 11-01-2026.pdf"),
  zillow: path.join(SRC, "03 Zillow listing performance 10-22-2026.xlsx"),
  apartments: path.join(SRC, "04 Apartments.com report 10-22-2026.xlsx"),
  rentometer: RENTOMETER_CSV,
};

const log = [];
function step(name, detail = {}) {
  const entry = { at: new Date().toISOString(), name, ...detail };
  log.push(entry);
  console.error(JSON.stringify({ step: name, ok: detail.ok !== false, note: detail.note ?? null }));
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

async function shot(page, name) {
  const file = path.join(SHOTS, `${String(log.length).padStart(2, "0")}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  return file;
}

async function gotoSafe(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForTimeout(800);
}

async function waitSettled(page) {
  for (let i = 0; i < 60; i++) {
    const t = await page.locator("body").innerText().catch(() => "");
    if (!/Checking your account|Loading account|Loading…/i.test(t)) return;
    await page.waitForTimeout(500);
  }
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

async function createProperty(page) {
  page.on("dialog", async (d) => {
    // Duplicate-address confirm for 30 Veterans Memorial Parkway
    await d.accept().catch(() => {});
  });
  await gotoSafe(page, `${BASE}/buildings`);
  await waitSettled(page);
  await page.getByRole("button", { name: /New property/i }).click();
  await page.getByRole("heading", { name: /Create property/i }).waitFor({ timeout: 20000 });
  // Prefer Label-associated inputs to avoid Marketing name collisions
  for (const [label, value] of [
    ["Name", PROPERTY_NAME],
    ["Address", "30 Veterans Memorial Parkway"],
    ["City", "East Providence"],
    ["State", "RI"],
    ["Postal code", "02914"],
  ]) {
    await page.locator("label", { hasText: new RegExp(`^${label}$`, "i") }).locator("xpath=..").locator("input").fill(value);
  }
  await page.getByRole("button", { name: /Save property/i }).click();
  // Wait for create success / list refresh
  for (let i = 0; i < 30; i++) {
    const t = await page.locator("body").innerText();
    if (new RegExp(PROPERTY_NAME, "i").test(t) && !/Create property/i.test(t)) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2000);
  const admin = adminClient();
  const { data } = await admin
    .from("properties")
    .select("id, name, address_line1, city, state, postal_code")
    .eq("organization_id", ORG)
    .eq("name", PROPERTY_NAME)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  step("create_property", {
    ok: Boolean(data?.id),
    propertyId: data?.id,
    name: PROPERTY_NAME,
    shot: await shot(page, "property"),
  });
  return data;
}

async function setupUnits(page, propertyId) {
  await gotoSafe(page, `${BASE}/buildings/${propertyId}`);
  await waitSettled(page);
  const label = page.getByPlaceholder(/Label|Unit type/i).first();
  if (await label.count()) await label.fill("1BR");
  const beds = page.getByPlaceholder(/Beds/i).first();
  if (await beds.count()) await beds.fill("1");
  const baths = page.getByPlaceholder(/Baths/i).first();
  if (await baths.count()) await baths.fill("1");
  const addType = page.getByRole("button", { name: /Add unit type/i });
  if (await addType.count()) {
    await addType.click();
    await page.waitForTimeout(2500);
  }
  const unitNumber = page.locator("label", { hasText: /Unit number/i }).locator("xpath=..").locator("input");
  if (await unitNumber.count()) await unitNumber.first().fill("101");
  const sqft = page.getByPlaceholder(/Sqft|sq ft/i);
  if (await sqft.count()) await sqft.first().fill("750");
  const rent = page.getByPlaceholder(/Asking|rent/i);
  if (await rent.count()) await rent.first().fill("1900");
  const addUnit = page.getByRole("button", { name: /^Add unit$/i });
  if (await addUnit.count()) {
    await addUnit.click();
    await page.waitForTimeout(2000);
  }
  const body = await page.locator("body").innerText();
  step("units", {
    ok: /1BR|1 Bedroom|Beds/i.test(body),
    shot: await shot(page, "units"),
  });
}

async function selectPropertyOnUpload(page) {
  // Property combobox / select patterns used on upload page
  const combo = page.getByRole("combobox").filter({ hasText: /property|select|choose/i }).first();
  if (await combo.count()) {
    await combo.click();
    await page.getByRole("option", { name: PROPERTY_NAME }).click({ timeout: 10000 }).catch(async () => {
      await page.getByText(PROPERTY_NAME, { exact: true }).click();
    });
    return;
  }
  const label = page.locator("div.mb-2.text-sm.font-medium", { hasText: /Property/i });
  if (await label.count()) {
    await label.locator("xpath=..").locator("button[role=combobox]").click();
    await page.getByRole("option", { name: PROPERTY_NAME }).click();
    return;
  }
  // Native select fallback
  const select = page.locator("select").filter({ has: page.locator("option") }).first();
  if (await select.count()) {
    const opts = await select.locator("option").allTextContents();
    const match = opts.find((o) => o.includes(PROPERTY_NAME));
    if (match) await select.selectOption({ label: match });
  }
}

async function uploadFile(page, filePath, tag) {
  await gotoSafe(page, `${BASE}/upload`);
  await waitSettled(page);
  await selectPropertyOnUpload(page);
  await page.waitForTimeout(1000);
  const input = page.locator('input[type="file"]').first();
  await input.setInputFiles(filePath);
  let last = "";
  for (let i = 0; i < 180; i++) {
    const t = await page.locator("body").innerText();
    last = t.slice(0, 500);
    const processing = /Extracting|Finalizing|Uploading|Processing/i.test(t);
    const done =
      /Live parse stored|uploaded|Ready for review|extraction complete|Review|candidates|Saved for review|checklist/i.test(
        t,
      );
    if (!processing && i > 8 && done) break;
    if (!processing && i > 25) break;
    await page.waitForTimeout(1000);
  }
  const body = await page.locator("body").innerText();
  const failed = /failed|error|could not/i.test(body) && /retry|failed/i.test(body);
  step(`upload_${tag}`, {
    ok: !failed,
    file: path.basename(filePath),
    note: failed ? "possible upload/parse failure visible" : null,
    shot: await shot(page, `upload-${tag}`),
  });
}

async function uploadPhotos(page, propertyId) {
  await gotoSafe(page, `${BASE}/buildings/${propertyId}`);
  await waitSettled(page);
  const photos = fs
    .readdirSync(PHOTO_DIR)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    .map((f) => path.join(PHOTO_DIR, f))
    .slice(0, 8);
  const input = page.locator('input[type="file"][accept*="image"]').first();
  if (!(await input.count())) {
    step("photos", { ok: false, note: "No photo file input found", shot: await shot(page, "photos-missing") });
    return;
  }
  // Upload in batches of 2–3 to avoid UI overload
  for (let i = 0; i < photos.length; i += 3) {
    const batch = photos.slice(i, i + 3);
    await input.setInputFiles(batch);
    await page.waitForTimeout(4000);
  }
  const body = await page.locator("body").innerText();
  step("photos", {
    ok: /Subject photos|#\d+|photo/i.test(body),
    count: photos.length,
    shot: await shot(page, "photos"),
  });
}

async function reviewComps(page, propertyId) {
  await gotoSafe(page, `${BASE}/buildings/${propertyId}/comparables`);
  await waitSettled(page);
  await page.waitForTimeout(2000);
  let accepted = 0;
  for (let round = 0; round < 12 && accepted < 6; round++) {
    const accept = page.getByRole("button", { name: /^Accept$/i }).first();
    if (!(await accept.count()) || !(await accept.isEnabled())) break;
    await accept.click();
    await page.waitForTimeout(2200);
    accepted += 1;
  }
  const body = await page.locator("body").innerText();
  step("comps", {
    ok: accepted > 0 || /approved|included|no pending/i.test(body),
    accepted,
    shot: await shot(page, "comps"),
  });
  return accepted;
}

async function createReport(page, propertyId) {
  await gotoSafe(page, `${BASE}/buildings/${propertyId}/reports`);
  await waitSettled(page);
  // Refresh unit types if empty
  const refresh = page.getByRole("button", { name: /already saved a unit type|refresh list/i });
  if (await refresh.count()) {
    await refresh.click();
    await page.waitForTimeout(2000);
  }
  const title = page.locator("#report-title");
  if (await title.count()) {
    await title.fill(`${PROPERTY_NAME} — 1BR weekly`);
  }
  const start = page.locator("#report-period-start");
  if (await start.count()) await start.fill("2026-11-01");
  const end = page.locator("#report-period-end");
  if (await end.count()) await end.fill("2026-11-07");
  const prepared = page.locator("#report-prepared-by");
  if (await prepared.count()) await prepared.fill("E2E Latest Test");
  const createBtn = page.getByRole("button", { name: /Create report|Start report/i }).first();
  if (!(await createBtn.count())) {
    step("create_report", { ok: false, note: "Create report button missing", shot: await shot(page, "create-missing") });
    return null;
  }
  const disabled = await createBtn.isDisabled();
  if (disabled) {
    step("create_report", {
      ok: false,
      note: "Create report disabled (likely no unit type)",
      shot: await shot(page, "create-disabled"),
    });
    return null;
  }
  await createBtn.click();
  await page.waitForTimeout(4000);
  const admin = adminClient();
  const { data: runs } = await admin
    .from("report_runs")
    .select("id, title, status, period_start, period_end")
    .eq("property_id", propertyId)
    .order("created_at", { ascending: false })
    .limit(1);
  const run = runs?.[0] ?? null;
  step("create_report", {
    ok: Boolean(run?.id),
    reportId: run?.id,
    title: run?.title,
    shot: await shot(page, "create-report"),
  });
  return run;
}

async function pricingApprove(page, propertyId, reportId) {
  const url = reportId
    ? `${BASE}/buildings/${propertyId}/pricing?reportId=${reportId}`
    : `${BASE}/buildings/${propertyId}/pricing`;
  await gotoSafe(page, url);
  await waitSettled(page);
  await page.waitForTimeout(1500);

  // Fill rent range — labels from live-report-narrative
  const minInput = page.locator("label", { hasText: /Minimum recommended rent/i }).locator("xpath=..").locator("input");
  const maxInput = page.locator("label", { hasText: /Maximum recommended rent/i }).locator("xpath=..").locator("input");
  if (await minInput.count()) await minInput.fill("1850");
  if (await maxInput.count()) await maxInput.fill("1950");

  const saveRange = page.getByRole("button", { name: /Save range and draft narrative|Save range/i });
  if (await saveRange.count()) {
    await saveRange.click();
    // Wait for draft textareas
    for (let i = 0; i < 90; i++) {
      if ((await page.locator("textarea").count()) >= 3) break;
      await page.waitForTimeout(2000);
    }
  } else {
    const gen = page.getByRole("button", { name: /Generate draft/i });
    if (await gen.count()) {
      await gen.click();
      for (let i = 0; i < 90; i++) {
        if ((await page.locator("textarea").count()) >= 3) break;
        await page.waitForTimeout(2000);
      }
    }
  }

  step("narrative_draft", {
    ok: (await page.locator("textarea").count()) > 0,
    shot: await shot(page, "narrative-draft"),
  });

  const approve = page.getByRole("button", { name: /Approve narrative/i });
  if (!(await approve.count())) {
    step("approve_narrative", {
      ok: false,
      note: "Approve narrative button missing",
      shot: await shot(page, "approve-missing"),
    });
    return { ok: false };
  }
  await approve.click();
  await page.waitForTimeout(3000);
  // Capture toast / alert / navigation
  let body = await page.locator("body").innerText();
  for (let i = 0; i < 20; i++) {
    body = await page.locator("body").innerText();
    if (/approved|final review|version|recommended rent range|Google Drive|Could not/i.test(body)) break;
    await page.waitForTimeout(1000);
  }
  const alert = page.locator('[role="alert"]');
  const alertText = (await alert.count()) ? await alert.first().innerText() : null;
  const ok = /approved|final review|version/i.test(body) && !/Could not approve/i.test(body);
  step("approve_narrative", {
    ok,
    alertText,
    url: page.url(),
    shot: await shot(page, "approve"),
  });
  return { ok, alertText, url: page.url() };
}

async function previewPdf(page, propertyId, reportId) {
  const url = reportId
    ? `${BASE}/buildings/${propertyId}/preview?reportId=${reportId}`
    : `${BASE}/buildings/${propertyId}/reports`;
  await gotoSafe(page, url);
  await waitSettled(page);
  await page.waitForTimeout(2000);
  const body = await page.locator("body").innerText();
  const download = page.getByRole("button", { name: /Download|Generate|Store final|Preview/i }).first();
  step("preview", {
    ok: /preview|PDF|final review|Download|Generate/i.test(body),
    hasAction: (await download.count()) > 0,
    shot: await shot(page, "preview"),
  });
}

async function main() {
  const evidence = {
    startedAt: new Date().toISOString(),
    base: BASE,
    deployCheck: "d5570e0 expected",
    steps: log,
  };

  for (const [k, p] of Object.entries(FILES)) {
    if (!fs.existsSync(p)) throw new Error(`Missing source file ${k}: ${p}`);
  }

  const session = await mintSession();
  step("session", { ok: true, email: session.user.email });

  // Bundled Chromium is reset by Railway edge; system Chrome works.
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  });
  await installSession(context, session);
  const page = await context.newPage();
  page.setDefaultTimeout(45000);

  try {
    await gotoSafe(page, `${BASE}/buildings`);
    await waitSettled(page);
    const side = await page.locator("body").innerText();
    step("login_ui", {
      ok: !/Loading account/i.test(side) || /admin@pkl|Sign out/i.test(side),
      note: /Sign in/i.test(side) && !/admin@pkl/i.test(side) ? "may still show sign-in" : "session present",
      shot: await shot(page, "login"),
    });

    if (/Sign in/i.test(side) && !/admin@pkl/i.test(side)) {
      // Fallback: open login and use magic link via API cookie already set — hard reload
      await page.evaluate((storage) => {
        const projectRef = "nxmdxealttyscijzjhmu";
        localStorage.setItem(`sb-${projectRef}-auth-token`, JSON.stringify(storage));
      }, {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_at: session.expires_at,
        expires_in: 3600,
        token_type: "bearer",
        user: session.user,
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await waitSettled(page);
      step("login_reload", { ok: true, shot: await shot(page, "login-reload") });
    }

    const prop = await createProperty(page);
    if (!prop?.id) throw new Error("Property create failed");
    evidence.propertyId = prop.id;
    evidence.propertyName = prop.name;

    await setupUnits(page, prop.id);

    await uploadFile(page, FILES.rentometer, "rentometer");
    await uploadFile(page, FILES.hellodata, "hellodata");
    await uploadFile(page, FILES.mls, "mls");
    await uploadFile(page, FILES.zillow, "zillow");
    await uploadFile(page, FILES.apartments, "apartments");

    await uploadPhotos(page, prop.id);
    const accepted = await reviewComps(page, prop.id);
    evidence.compsAccepted = accepted;

    const run = await createReport(page, prop.id);
    evidence.reportId = run?.id ?? null;

    const approve = await pricingApprove(page, prop.id, run?.id);
    evidence.approve = approve;

    await previewPdf(page, prop.id, run?.id);

    // DB verification
    const admin = adminClient();
    const { data: docs } = await admin
      .from("source_documents")
      .select("id, source_type, original_filename, parse_status")
      .eq("property_id", prop.id);
    const { data: photos } = await admin
      .from("report_photos")
      .select("id, storage_path")
      .eq("property_id", prop.id);
    const { data: unitTypes } = await admin
      .from("unit_types")
      .select("id, label, beds")
      .eq("property_id", prop.id);
    evidence.db = {
      documents: docs,
      photoCount: photos?.length ?? 0,
      unitTypes,
    };
    step("db_verify", {
      ok: (docs?.length ?? 0) >= 3 && (unitTypes?.length ?? 0) >= 1,
      documents: docs?.length ?? 0,
      photos: photos?.length ?? 0,
      unitTypes: unitTypes?.length ?? 0,
    });

    evidence.finishedAt = new Date().toISOString();
    evidence.ok = log.every((s) => s.ok !== false);
  } catch (e) {
    evidence.error = String(e?.stack || e);
    step("fatal", { ok: false, note: String(e?.message || e) });
    try {
      await shot(page, "fatal");
    } catch {
      /* ignore */
    }
  } finally {
    fs.writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify({ out: OUT, propertyId: evidence.propertyId, ok: evidence.ok, steps: log.length }, null, 2));
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
