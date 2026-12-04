import type { CanonicalReportPayload } from "@/lib/reports/types";
import { sectionsToPlainText } from "@/lib/reports/narrative-document";
import { PDF_BRAND } from "./brand";
import type { PdfMode } from "./finalization";
import { escapeHtml, money, num, psf, safeHttpUrl } from "./format";

type CropMeta = {
  aspect: "3:2";
  x: number;
  y: number;
  width: number;
  height: number;
} | null;

/** Apply saved 3:2 crop via overflow + positioned image (no public URLs). */
function croppedImg(src: string, crop: CropMeta, alt: string): string {
  if (!crop) {
    return `<img src="${src}" alt="${escapeHtml(alt)}" />`;
  }
  const left = -(crop.x / crop.width) * 100;
  const top = -(crop.y / crop.height) * 100;
  const width = (1 / crop.width) * 100;
  const height = (1 / crop.height) * 100;
  return `<div class="crop-frame"><img src="${src}" alt="${escapeHtml(alt)}" style="left:${left.toFixed(2)}%;top:${top.toFixed(2)}%;width:${width.toFixed(2)}%;height:${height.toFixed(2)}%" /></div>`;
}

function splitAmenities(amenities: string[]): { inUnit: string[]; building: string[] } {
  const inUnit: string[] = [];
  const building: string[] = [];
  for (const raw of amenities) {
    const a = raw.trim();
    if (!a) continue;
    if (
      /washer|dryer|dishwasher|appliances|air conditioning|central air|flooring|kitchen|bath|balcony|patio|closet|heat|granite|cabinet|refrigerator|range|hookup/i.test(
        a,
      )
    ) {
      inUnit.push(a);
    } else {
      building.push(a);
    }
  }
  return { inUnit, building };
}

/**
 * Server-side HTML twin of the 855 gold Letter layout (Playwright path).
 * Uses only assembly payload values — no independent calculations.
 */
export function buildReportHtml(opts: {
  payload: CanonicalReportPayload;
  mode: PdfMode;
  photoDataUrls?: Record<string, string>;
}): string {
  const { payload, mode } = opts;
  const photos = opts.photoDataUrls ?? {};
  const draftBanner =
    mode === "draft"
      ? `<div class="draft-banner">DRAFT / INCOMPLETE — Not a finalized owner report</div>`
      : "";

  const narrative = payload.narrative.document
    ? sectionsToPlainText(payload.narrative.document.sections)
    : "Narrative not yet approved.";

  const photoRecords = payload.property.photos ?? [];
  const subjectPaths = (
    photoRecords.filter((p) => !p.comparablePropertyId).length
      ? photoRecords
          .filter((p) => !p.comparablePropertyId)
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((p) => p.storagePath)
      : payload.property.photoPaths
  ).slice(0, 3);

  const subjectPhotosHtml = subjectPaths
    .filter((path) => Boolean(photos[path]))
    .map((path) => {
      const record = photoRecords.find((p) => p.storagePath === path);
      return croppedImg(photos[path]!, record?.crop ?? null, "Subject");
    })
    .join("");

  const unitsRows = payload.availableUnits
    .map((u) => {
      const unitPsf =
        u.askingRent != null && u.sqft != null && u.sqft > 0
          ? psf(u.askingRent / u.sqft)
          : "—";
      return `<tr>
        <td>${escapeHtml(u.unitNumber)}</td>
        <td>${payload.unitType.beds} bd / ${payload.unitType.baths} ba</td>
        <td>${num(u.sqft)}</td>
        <td>${escapeHtml(u.availableDate || (u.status === "available" ? "Now" : u.status))}</td>
        <td>${money(u.askingRent)}</td>
        <td>${unitPsf}</td>
      </tr>`;
    })
    .join("");

  const listingLinks = Object.entries(payload.property.listingLinks)
    .map(([k, v]) => {
      const safe = safeHttpUrl(v);
      return safe
        ? `<li>${escapeHtml(k)}: <a href="${escapeHtml(safe)}">${escapeHtml(safe)}</a></li>`
        : `<li>${escapeHtml(k)}: [listing link]</li>`;
    })
    .join("");

  const compsTable = payload.comparables.approvedIncluded
    .map((c) => {
      const rent =
        c.rentMin != null && c.rentMax != null && c.rentMin !== c.rentMax
          ? `${money(c.rentMin)}–${money(c.rentMax)}`
          : money(c.monthlyRent ?? c.rentMin ?? c.rentMax);
      const sqft =
        c.sqftMin != null && c.sqftMax != null && c.sqftMin !== c.sqftMax
          ? `${c.sqftMin}–${c.sqftMax}`
          : num(c.sqftMin ?? c.sqftMax);
      return `<tr>
        <td>${escapeHtml(c.name)}</td>
        <td>Active</td>
        <td>${escapeHtml(c.sourceType)}</td>
        <td>${escapeHtml(c.matchTier ?? "—")}</td>
        <td>${sqft}</td>
        <td>${rent}</td>
        <td>${psf(c.psf)}</td>
        <td>${num(c.daysOnMarket)}</td>
        <td>${c.distanceMiles != null ? `${c.distanceMiles} mi` : "—"}</td>
      </tr>`;
    })
    .join("");

  const cropByPath = new Map(
    photoRecords.map((p) => [p.storagePath, p.crop] as const),
  );
  const compCards = payload.comparables.approvedIncluded
    .map((c) => {
      const firstPhoto = c.photoPaths.find((p) => photos[p]);
      const img = firstPhoto
        ? `<div class="photo-row single">${croppedImg(photos[firstPhoto]!, cropByPath.get(firstPhoto) ?? null, "")}</div>`
        : "";
      return `<article class="comp-card avoid-break">
        <div class="comp-head">
          <h3>${escapeHtml(c.name)}</h3>
          <span class="tier">${escapeHtml(c.matchTier ?? "")}</span>
        </div>
        <p class="meta">${escapeHtml(c.addressLine1)}, ${escapeHtml(c.city)}, ${escapeHtml(c.state)} · ${c.distanceMiles != null ? `${c.distanceMiles} mi` : "—"} · ${escapeHtml(c.sourceType)} · Active</p>
        ${img}
        <dl>
          <div><dt>Status</dt><dd>Active</dd></div>
          <div><dt>List rent</dt><dd>${money(c.monthlyRent)}</dd></div>
          <div><dt>$ / sq ft</dt><dd>${psf(c.psf)}</dd></div>
          <div><dt>DOM</dt><dd>${num(c.daysOnMarket)}</dd></div>
        </dl>
        <p>${escapeHtml(c.notes ?? "")}</p>
      </article>`;
    })
    .join("");

  const excluded = [
    ...payload.comparables.approvedExcludedFromStats.map(
      (c) =>
        `<li>${escapeHtml(c.name)} — ${escapeHtml(c.exclusionReason ?? "excluded from stats")}</li>`,
    ),
  ];
  if (payload.comparables.rejectedOrUnreviewedOmittedCount > 0) {
    excluded.push(
      `<li>${payload.comparables.rejectedOrUnreviewedOmittedCount} unreviewed/rejected candidate row(s) omitted from this report</li>`,
    );
  }

  const latest = payload.weekly.latestWeek;
  const weeklyBlock = latest
    ? `<section class="avoid-break">
        <h2>Weekly listing update — ${escapeHtml(latest.weekStart)} – ${escapeHtml(latest.weekEnd)}</h2>
        <p class="note">${escapeHtml(payload.weekly.scopeNote)}</p>
        <table>
          <thead><tr><th>Metric</th><th>This week</th><th>Listing to date</th></tr></thead>
          <tbody>
            <tr><td>Zillow impressions</td><td>${num(latest.zillow.weekly.impressions)}</td><td>${num(latest.zillow.listingToDate.impressions)}</td></tr>
            <tr><td>Zillow listing views</td><td>${num(latest.zillow.weekly.listingViews)}</td><td>${num(latest.zillow.listingToDate.listingViews)}</td></tr>
            <tr><td>Zillow total leads</td><td>${num(latest.zillow.weekly.totalLeads)}</td><td>${num(latest.zillow.listingToDate.totalLeads)}</td></tr>
            <tr><td>Apartments.com phones</td><td colspan="2">${num(latest.apartments.phoneCalls)}</td></tr>
            <tr><td>Apartments.com emails</td><td colspan="2">${num(latest.apartments.emails)}</td></tr>
            <tr><td>Apartments.com tours / apps</td><td colspan="2">${num(latest.apartments.tours)} / ${num(latest.apartments.applications)}</td></tr>
          </tbody>
        </table>
        <h3>What prospects told us</h3>
        <p>${escapeHtml(latest.agent.prospectFeedbackSummary ?? "—")}</p>
        <h3>What we are doing this week</h3>
        <p>Tours scheduled ${num(latest.agent.toursScheduled)} · completed ${num(latest.agent.toursCompleted)} · applications ${num(latest.agent.applicationsReceived)}</p>
        <p><strong>Agent weekly comments:</strong> ${escapeHtml(latest.agent.weeklyComments ?? "—")}</p>
        <p><strong>Actions planned:</strong> ${escapeHtml(latest.agent.actionsPlannedNextWeek ?? "—")}</p>
      </section>`
    : `<section><h2>Weekly listing update</h2><p>No weekly metrics uploaded for this reporting period.</p></section>`;

  const stats = payload.pricing.stats;
  const subjectAsking =
    payload.availableUnits.find((u) => u.askingRent != null)?.askingRent ?? null;
  const subjectSqft =
    payload.availableUnits.find((u) => u.sqft != null)?.sqft ?? null;
  const subjectDom =
    payload.pricing.marketStats?.find((m) => m.daysOnMarket != null)?.daysOnMarket ?? null;
  const { inUnit, building } = splitAmenities(payload.property.amenities);
  const holdLine =
    payload.narrative.document?.sections.suggestedActions?.trim() ||
    "Hold current asking while leads convert; step down only if applications stall.";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(payload.report.title)}</title>
<style>
  @page { size: letter; margin: 0.55in; }
  body { font-family: Helvetica, Arial, sans-serif; color: rgb(${PDF_BRAND.ink.r},${PDF_BRAND.ink.g},${PDF_BRAND.ink.b}); font-size: 10.5pt; margin: 0; }
  .draft-banner { background: #fff3cd; color: #7a5b00; padding: 8px 16px; font-weight: 700; text-align: center; border-bottom: 1px solid #e0c35a; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
  .top h1 { font-size: 22pt; color: rgb(${PDF_BRAND.navy.r},${PDF_BRAND.navy.g},${PDF_BRAND.navy.b}); margin: 0; }
  .company { font-size: 8pt; font-weight: 700; color: rgb(${PDF_BRAND.navy.r},${PDF_BRAND.navy.g},${PDF_BRAND.navy.b}); letter-spacing: .04em; }
  .subtitle { font-size: 13pt; font-weight: 700; margin: 4px 0; }
  .meta { color: rgb(${PDF_BRAND.muted.r},${PDF_BRAND.muted.g},${PDF_BRAND.muted.b}); font-size: 9pt; }
  h2 { font-size: 13pt; color: rgb(${PDF_BRAND.navy.r},${PDF_BRAND.navy.g},${PDF_BRAND.navy.b}); margin: 18px 0 8px; page-break-after: avoid; }
  h3 { font-size: 11pt; margin: 12px 0 6px; page-break-after: avoid; }
  .photo-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin: 10px 0; max-width: 100%; }
  .photo-row.single { grid-template-columns: minmax(140px, 240px); }
  .photo-row img, .crop-frame { width: 100%; height: 110px; object-fit: cover; }
  .crop-frame { position: relative; overflow: hidden; aspect-ratio: 3 / 2; background: #eef1f5; }
  .crop-frame img { position: absolute; max-width: none; object-fit: fill; }
  .photo-placeholder { background: #eef1f5; border: 1px dashed #b8c0cc; color: #6b7287; min-height: 110px; display: flex; align-items: center; justify-content: center; font-size: 9pt; }
  .stats-strip { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; background: rgb(${PDF_BRAND.surface.r},${PDF_BRAND.surface.g},${PDF_BRAND.surface.b}); padding: 10px; border-radius: 4px; }
  .stats-strip span { display: block; font-size: 7pt; color: rgb(${PDF_BRAND.muted.r},${PDF_BRAND.muted.g},${PDF_BRAND.muted.b}); }
  .stats-strip strong { font-size: 10pt; color: rgb(${PDF_BRAND.navy.r},${PDF_BRAND.navy.g},${PDF_BRAND.navy.b}); }
  .two-col { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-top: 12px; }
  .rec { background: #f5ecd6; padding: 14px 16px; border-radius: 4px; margin: 8px 0 12px; }
  .rec .range { font-size: 16pt; font-weight: 700; color: #8c691c; }
  .rec .hold { font-size: 9pt; color: #8c691c; margin-top: 4px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0; background: rgb(${PDF_BRAND.surface.r},${PDF_BRAND.surface.g},${PDF_BRAND.surface.b}); padding: 10px; border-radius: 4px; }
  .kpi span { display: block; font-size: 7pt; color: rgb(${PDF_BRAND.muted.r},${PDF_BRAND.muted.g},${PDF_BRAND.muted.b}); }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 16px; font-size: 9pt; }
  th { background: rgb(${PDF_BRAND.surface.r},${PDF_BRAND.surface.g},${PDF_BRAND.surface.b}); color: rgb(${PDF_BRAND.muted.r},${PDF_BRAND.muted.g},${PDF_BRAND.muted.b}); text-align: left; padding: 6px; border-bottom: 1px solid #d2d8e0; }
  td { padding: 6px; border-bottom: 1px solid #e6eaf0; }
  .comp-card { border-bottom: 1px solid #e6eaf0; padding: 10px 0 14px; margin-bottom: 8px; }
  .comp-head { display: flex; justify-content: space-between; align-items: baseline; }
  .tier { font-size: 9pt; color: rgb(${PDF_BRAND.navy.r},${PDF_BRAND.navy.g},${PDF_BRAND.navy.b}); font-weight: 700; }
  .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  .note { color: rgb(${PDF_BRAND.muted.r},${PDF_BRAND.muted.g},${PDF_BRAND.muted.b}); font-size: 9pt; }
  footer.page-foot { margin-top: 24px; padding-top: 8px; border-top: 1px solid #d2d8e0; text-align: center; font-size: 8pt; color: #8a93a3; }
</style>
</head>
<body>
${draftBanner}
<main>
  <div class="top">
    <h1>Rental Pricing Analysis</h1>
    <div class="company">${escapeHtml(PDF_BRAND.company.toUpperCase())}</div>
  </div>
  <div class="subtitle">${escapeHtml(payload.property.name)} — ${payload.unitType.beds} Bedroom / ${payload.unitType.baths} Bath</div>
  <p class="meta">${escapeHtml(payload.property.addressLine1)}, ${escapeHtml(payload.property.city)}, ${escapeHtml(payload.property.state)} ${escapeHtml(payload.property.postalCode)} · Prepared by ${escapeHtml(payload.report.preparedBy ?? PDF_BRAND.company)} · ${escapeHtml(payload.report.periodStart)} – ${escapeHtml(payload.report.periodEnd)}</p>

  ${subjectPhotosHtml ? `<div class="photo-row">${subjectPhotosHtml}</div>` : ""}

  <h2>Subject property</h2>
  <div class="stats-strip">
    <div><span>Built</span><strong>${num(payload.property.yearBuilt)}</strong></div>
    <div><span>Units / stories</span><strong>${num(payload.property.unitCount)} / ${num(payload.property.stories)}</strong></div>
    <div><span>Bed / bath</span><strong>${payload.unitType.beds}/${payload.unitType.baths}</strong></div>
    <div><span>Sq ft</span><strong>${num(subjectSqft)}</strong></div>
    <div><span>Current asking rent</span><strong>${money(subjectAsking)}</strong></div>
    <div><span>Days on market</span><strong>${num(subjectDom)}</strong></div>
  </div>
  <div class="two-col">
    <div>
      <h3>In-unit</h3>
      <ul>${(inUnit.length ? inUnit : ["—"]).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
    </div>
    <div>
      <h3>Building</h3>
      <ul>${(building.length ? building : ["—"]).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
      <h3>Where it is listed</h3>
      <ul>${listingLinks || "<li>No listing links on file</li>"}</ul>
    </div>
  </div>

  <h2>Unit currently available</h2>
  <table><thead><tr><th>Unit</th><th>Bed / bath</th><th>Sq ft</th><th>Available</th><th>Asking rent</th><th>$ / sq ft</th></tr></thead><tbody>${unitsRows || "<tr><td colspan=6>No available units</td></tr>"}</tbody></table>

  <h2>Our recommendation</h2>
  <div class="rec avoid-break">
    <div class="range">${money(payload.pricing.recommendedRentLow)} – ${money(payload.pricing.recommendedRentHigh)} / month</div>
    <div class="hold">${escapeHtml(holdLine)}</div>
  </div>
  <p>${escapeHtml(narrative)}</p>
  <div class="kpis">
    <div class="kpi"><span>Blended average rent, ${stats.eligibleGroupedCount} comps</span><strong>${money(stats.blendedAverageRent)}</strong></div>
    <div class="kpi"><span>Average rent per sq ft</span><strong>${psf(stats.averagePsf)}</strong></div>
    <div class="kpi"><span>Comparable rent range</span><strong>${money(stats.rangeLow)}–${money(stats.rangeHigh)}</strong></div>
    <div class="kpi"><span>Subject’s current asking</span><strong>${money(subjectAsking)}</strong></div>
  </div>

  <h2>The comparables side by side</h2>
  <table><thead><tr><th>Property</th><th>Status</th><th>Source</th><th>Match</th><th>Sq ft</th><th>List rent</th><th>$/sf</th><th>DOM</th><th>Dist</th></tr></thead><tbody>${compsTable || "<tr><td colspan=9>No eligible approved comps</td></tr>"}</tbody></table>
  <h3>How we chose comparables</h3>
  <ul>${payload.comparables.methodology.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>

  <h2>Comparable properties</h2>
  ${compCards || "<p>No approved comparable cards.</p>"}

  <h2>Reviewed and excluded</h2>
  <ul>${excluded.join("") || "<li>None listed</li>"}</ul>

  ${weeklyBlock}

  <p class="note">Sources: reviewed Rentometer, HelloData, MLS, Zillow, and Apartments.com inputs for this reporting period. Prospect contact details are not included.</p>
  <footer class="page-foot">${escapeHtml(payload.property.name)} · ${escapeHtml(payload.unitType.label)} Rental Pricing Analysis · ${escapeHtml(PDF_BRAND.company)}</footer>
</main>
</body>
</html>`;
}
