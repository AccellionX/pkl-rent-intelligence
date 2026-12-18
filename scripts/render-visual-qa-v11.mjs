import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { extractText, getDocumentProxy } from "unpdf";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const { register } = await import("node:module");
const { pathToFileURL } = await import("node:url");
register("tsx/esm", pathToFileURL("./"));

const { resolveComparableMapForPayload, applyResolvedMapToPayload } = await import(
  "../src/lib/maps/resolve-report-map.ts"
);
const { renderCanonicalReportPdf } = await import("../src/lib/pdf/render.ts");
const { renderCanonicalReportDocx } = await import("../src/lib/docx/render-report-docx.ts");

const BASE = "https://pkl-rent-intelligence-production.up.railway.app";
const REPORT_ID = "d466825e-a298-4cf7-9f38-89cc59abdb47";
const OUT = path.join(process.cwd(), "tmp/visual-qa-v11");
fs.mkdirSync(OUT, { recursive: true });

const cookieJar = new Map();
const auth = createServerClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  {
    cookies: {
      getAll: () => [...cookieJar.entries()].map(([name, value]) => ({ name, value })),
      setAll: (c) => {
        for (const { name, value } of c) value ? cookieJar.set(name, value) : cookieJar.delete(name);
      },
    },
  },
);
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);
const { data: link } = await admin.auth.admin.generateLink({
  type: "magiclink",
  email: "admin@pkl.com",
});
await auth.auth.verifyOtp({
  token_hash: link.properties.hashed_token,
  type: "email",
});
const cookie = [...cookieJar.entries()].map(([n, v]) => `${n}=${v}`).join("; ");

const assembleRes = await fetch(`${BASE}/api/reports/${REPORT_ID}/assemble`, {
  headers: { Cookie: cookie },
});
const aj = await assembleRes.json();
const payload = structuredClone(aj.data?.payload ?? aj.data);
const map = await resolveComparableMapForPayload({ supabase: admin, payload });
applyResolvedMapToPayload(payload, map);
fs.writeFileSync(
  path.join(OUT, "map-meta.json"),
  JSON.stringify(
    {
      hasRaster: Boolean(map.rasterDataUrl),
      unavailableReason: map.unavailableReason,
      attribution: map.attribution,
      unmappedCount: map.unmapped.length,
      subject: map.subject,
    },
    null,
    2,
  ),
);
if (map.rasterDataUrl) {
  const b64 = map.rasterDataUrl.split(",")[1];
  fs.writeFileSync(path.join(OUT, "hybrid-map.png"), Buffer.from(b64, "base64"));
}

const pdf = await renderCanonicalReportPdf({
  payload,
  mode: "draft",
  photoDataUrls: {},
});
fs.writeFileSync(path.join(OUT, "draft-local.pdf"), pdf.bytes);
const doc = await getDocumentProxy(pdf.bytes.slice());
const { text } = await extractText(doc, { mergePages: true });
const pdfTxt = Array.isArray(text) ? text.join("\n") : String(text ?? "");
fs.writeFileSync(path.join(OUT, "draft-local.pdf.txt"), pdfTxt);

const docx = await renderCanonicalReportDocx({
  payload,
  photoDataUrls: {},
  mapSvg: payload.comparableMap?.svg ?? null,
});
fs.writeFileSync(path.join(OUT, "draft-local.docx"), docx.bytes);

console.log(
  JSON.stringify(
    {
      engine: pdf.engine,
      pageCount: pdf.pageCount,
      pdfBytes: pdf.bytes.length,
      docxBytes: docx.bytes.length,
      hasRaster: Boolean(map.rasterDataUrl),
      unavailableReason: map.unavailableReason,
      hasMapHeading: /Comparable property map/i.test(pdfTxt),
      hasUnavailable: /Satellite map unavailable/i.test(pdfTxt),
      hasGoogleAttr: /Map data/i.test(pdfTxt),
    },
    null,
    2,
  ),
);
