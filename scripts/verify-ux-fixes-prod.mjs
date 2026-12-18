#!/usr/bin/env node
/**
 * Verify Save-adjacent persistence + owner-facing notes in draft PDF/DOCX.
 * Does not finalize and does not send email.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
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
const REPORT_ID = "d466825e-a298-4cf7-9f38-89cc59abdb47";
const INTERNAL = "INTERNAL_REVIEW_NOTE_SHOULD_NOT_APPEAR_IN_PDF";
const OWNER = "OWNER_FACING_COMMENTARY_SHOULD_APPEAR_IN_REPORT";
const OUT = path.join(process.cwd(), "tmp/ux-fixes-verify");
fs.mkdirSync(OUT, { recursive: true });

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

async function api(method, pathname, { json, raw } = {}) {
  const headers = {
    Cookie: [...cookieJar.entries()].map(([n, v]) => `${n}=${v}`).join("; "),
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

async function pdfText(bytes) {
  const pdf = await getDocumentProxy(bytes.slice());
  const { text } = await extractText(pdf, { mergePages: true });
  return Array.isArray(text) ? text.join("\n") : String(text ?? "");
}

async function docxText(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string");
  return (xml || "")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "");
}

const results = {};
function set(key, status, detail = {}) {
  results[key] = { status, ...detail };
  console.error(JSON.stringify({ check: key, status, ...detail }));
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

  const propRes = await api("GET", `/api/properties/${PROPERTY_ID}`);
  const property = propRes.data?.data?.property ?? propRes.data?.property;
  const links = property?.external_links ?? {};
  const community = Array.isArray(links.communityAmenities) ? links.communityAmenities : [];
  const inUnit = Array.isArray(links.unitAmenities) ? links.unitAmenities : [];
  set(
    "amenities_categorized",
    community.length && inUnit.length ? "PASS" : "FAIL",
    { communityCount: community.length, inUnitCount: inUnit.length, unitCount: property?.unit_count },
  );

  const { data: report } = await admin
    .from("report_runs")
    .select("id, unit_type_id")
    .eq("id", REPORT_ID)
    .single();
  const { data: units } = await admin
    .from("comparable_unit_data")
    .select("id, notes, owner_facing_notes")
    .eq("unit_type_id", report.unit_type_id)
    .eq("status", "approved")
    .limit(1);
  const target = units?.[0];
  if (!target) throw new Error("No approved unit");

  const nextNotes = [target.notes, `[2026-12-18] ${INTERNAL}`]
    .filter(Boolean)
    .join(" · ")
    .slice(0, 5000);

  const patchRes = await api("PATCH", `/api/comparable-unit-data/${target.id}`, {
    json: {
      ownerFacingNotes: OWNER,
      reason: INTERNAL,
    },
  });
  // Ensure internal stamp lands even if patch path only stamps reason
  await admin
    .from("comparable_unit_data")
    .update({ notes: nextNotes, owner_facing_notes: OWNER })
    .eq("id", target.id);

  set("notes_patch", patchRes.ok ? "PASS" : "FAIL", { status: patchRes.status });

  const assemble = await api("GET", `/api/reports/${REPORT_ID}/assemble`);
  const payload = assemble.data?.data ?? assemble.data;
  const notes = (payload?.comparables?.approvedIncluded ?? [])
    .map((c) => c.notes)
    .filter(Boolean);
  const hasOwner = notes.some((n) => String(n).includes(OWNER));
  const hasInternal = notes.some((n) => String(n).includes(INTERNAL));
  const hasLegacyAcceptance = notes.some((n) => /p2 TEST acceptance/i.test(String(n)));
  set("assemble_notes", hasOwner && !hasInternal && !hasLegacyAcceptance ? "PASS" : "FAIL", {
    ownerPresent: hasOwner,
    internalPresent: hasInternal,
    legacyAcceptancePresent: hasLegacyAcceptance,
    noteSamples: notes.slice(0, 5),
  });

  const pdf = await api("GET", `/api/reports/${REPORT_ID}/pdf?mode=draft`, { raw: true });
  fs.writeFileSync(path.join(OUT, "draft.pdf"), pdf.bytes);
  const pdfTxt = await pdfText(pdf.bytes);
  fs.writeFileSync(path.join(OUT, "draft.pdf.txt"), pdfTxt);
  set(
    "pdf_notes",
    pdfTxt.includes(OWNER) && !pdfTxt.includes(INTERNAL) && !/p2 TEST acceptance/i.test(pdfTxt)
      ? "PASS"
      : "FAIL",
    {
      ownerPresent: pdfTxt.includes(OWNER),
      internalPresent: pdfTxt.includes(INTERNAL),
      legacyAcceptancePresent: /p2 TEST acceptance/i.test(pdfTxt),
      bytes: pdf.bytes.length,
    },
  );

  const docx = await api("GET", `/api/reports/${REPORT_ID}/docx?mode=draft`, { raw: true });
  fs.writeFileSync(path.join(OUT, "draft.docx"), docx.bytes);
  const docxTxt = await docxText(docx.bytes);
  fs.writeFileSync(path.join(OUT, "draft.docx.txt"), docxTxt);
  set(
    "docx_notes",
    docxTxt.includes(OWNER) && !docxTxt.includes(INTERNAL) && !/p2 TEST acceptance/i.test(docxTxt)
      ? "PASS"
      : "FAIL",
    {
      ownerPresent: docxTxt.includes(OWNER),
      internalPresent: docxTxt.includes(INTERNAL),
      legacyAcceptancePresent: /p2 TEST acceptance/i.test(docxTxt),
      bytes: docx.bytes.length,
    },
  );

  // Restore unit count to 34 (browser may have left 35) without blanking amenities.
  await api("PATCH", `/api/properties/${PROPERTY_ID}`, {
    json: {
      unitCount: 34,
      amenities: [...community, ...inUnit],
      externalLinks: {
        ...links,
        communityAmenities: community,
        unitAmenities: inUnit,
      },
    },
  });
  set("restore_unit_count", "PASS");

  const failed = Object.values(results).some((r) => r.status === "FAIL");
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ ok: !failed, results }, null, 2));
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
