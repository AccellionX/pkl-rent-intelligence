import type { CanonicalReportPayload } from "@/lib/reports/types";
import { narrativeSectionBlocks } from "@/lib/reports/narrative-document";
import { selectSubjectPhotoPaths } from "@/lib/photos/select-for-pdf";
import { PDF_BRAND } from "./brand";
import type { PdfMode } from "./finalization";
import { escapeHtml, money, num, psf, safeHttpUrl } from "./format";
import { getPklLogoDataUrl } from "./logo";
import {
  comparableAmenityPresentation,
  toursPresentation,
} from "./presentation";
import {
  COMPARABLE_TIER_HEADINGS,
  COMPARABLE_TIER_ORDER,
  groupComparablesByTier,
  sortComparablesByTier,
} from "@/lib/reports/comparable-tiers";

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

function splitAmenities(
  amenities: string[],
  explicit?: { community?: string[]; inUnit?: string[] },
): { inUnit: string[]; building: string[] } {
  if (explicit?.community?.length || explicit?.inUnit?.length) {
    return {
      building: (explicit.community ?? []).map((a) => a.trim()).filter(Boolean),
      inUnit: (explicit.inUnit ?? []).map((a) => a.trim()).filter(Boolean),
    };
  }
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

function labelSource(source: string): string {
  const s = source.toLowerCase();
  if (s.includes("rentometer")) return "Rentometer";
  if (s.includes("hellodata") || s.includes("hello")) return "HelloData";
  if (s.includes("mls")) return "MLS";
  return source;
}

function matchClass(tier: string | null | undefined): string {
  if (tier === "strongest") return "m-strongest";
  if (tier === "moderate") return "m-moderate";
  return "m-context";
}

function matchLabel(tier: string | null | undefined): string {
  if (tier === "strongest") return "Strongest match";
  if (tier === "moderate") return "Moderate match";
  if (tier === "context") return "Context only";
  return "—";
}

function sourceLine(c: {
  sourceType: string;
  mlsNumber?: string | null;
  listingUrl?: string | null;
}): string {
  const parts = [labelSource(c.sourceType)];
  if (c.mlsNumber) parts.push(`MLS #${c.mlsNumber}`);
  if (c.listingUrl) parts.push("listing");
  return parts.join(" · ");
}

function sqftLabel(c: { sqftMin: number | null; sqftMax: number | null }): string {
  if (c.sqftMin != null && c.sqftMax != null && c.sqftMin !== c.sqftMax) {
    return `${c.sqftMin}–${c.sqftMax}`;
  }
  return num(c.sqftMin ?? c.sqftMax);
}

function rentLabel(c: {
  rentMin: number | null;
  rentMax: number | null;
  monthlyRent: number | null;
}): string {
  if (c.rentMin != null && c.rentMax != null && c.rentMin !== c.rentMax) {
    return `${money(c.rentMin)}–${money(c.rentMax)}`;
  }
  return money(c.monthlyRent ?? c.rentMin ?? c.rentMax);
}

function unitsStoriesLabel(c: {
  totalUnits: number | null;
  stories: number | null;
}): string {
  if (c.totalUnits == null && c.stories == null) return "—";
  return `${num(c.totalUnits)} / ${num(c.stories)}`;
}

function bulletList(items: string[], empty = "—"): string {
  const list = items.filter(Boolean);
  if (!list.length) return `<ul><li>${escapeHtml(empty)}</li></ul>`;
  return `<ul>${list.map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>`;
}

function formatPreparedDate(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return "";
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * HTML twin of the 855 Providence gold Letter layout (Playwright + preview).
 * Colors/type match `gold-print.css` / the reference HTML PDF.
 */
export function buildReportHtml(opts: {
  payload: CanonicalReportPayload;
  mode: PdfMode;
  photoDataUrls?: Record<string, string>;
}): string {
  const { payload, mode } = opts;
  const photos = opts.photoDataUrls ?? {};
  const logo = getPklLogoDataUrl();
  const draftBanner =
    mode === "draft"
      ? `<div class="draft-banner">DRAFT / INCOMPLETE — Not a finalized owner report</div>`
      : "";

  const narrativeSectionsHtml = payload.narrative.document
    ? narrativeSectionBlocks(payload.narrative.document.sections)
        .map(
          (block) =>
            `<div class="narr-block avoid-break"><h4>${escapeHtml(block.title)}</h4>${block.paragraphs
              .map((p) => `<p class="narr">${escapeHtml(p)}</p>`)
              .join("")}</div>`,
        )
        .join("")
    : `<p class="narr">Narrative not yet approved.</p>`;

  const photoRecords = payload.property.photos ?? [];
  const subjectPaths = selectSubjectPhotoPaths(payload);
  const subjectLoaded = subjectPaths.filter((path) => Boolean(photos[path]));
  const subjectPhotosHtml = subjectLoaded
    .map((path) => {
      const record = photoRecords.find((p) => p.storagePath === path);
      return croppedImg(photos[path]!, record?.crop ?? null, "Subject");
    })
    .join("");
  const subjectStripClass = `strip cols-${Math.max(subjectLoaded.length, 1)}`;

  const unitsRows = payload.availableUnits
    .map((u) => {
      const unitPsf =
        u.askingRent != null && u.sqft != null && u.sqft > 0
          ? psf(u.askingRent / u.sqft)
          : "—";
      const history =
        u.notes?.trim() ||
        (u.marketRent != null &&
        u.askingRent != null &&
        u.marketRent !== u.askingRent
          ? `Prior ask ${money(u.marketRent)}`
          : "—");
      return `<tr>
        <td>${escapeHtml(u.unitNumber)}</td>
        <td>${payload.unitType.beds} bd / ${payload.unitType.baths} ba</td>
        <td class="num">${num(u.sqft)}</td>
        <td>${escapeHtml(u.availableDate || (u.status === "available" ? "Now" : u.status))}</td>
        <td class="num">${money(u.askingRent)}</td>
        <td class="num">${unitPsf}</td>
        <td>${escapeHtml(history)}</td>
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

  const orderedComps = sortComparablesByTier(payload.comparables.approvedIncluded);
  const markerById = new Map(
    orderedComps.map((comp, index) => [comp.comparablePropertyId, index + 1] as const),
  );
  const compsTable = orderedComps
    .map((c, index) => {
      const status = c.isActive ? "Active" : "Inactive";
      return `<tr>
        <td class="num">${index + 1}</td>
        <td>
          <div class="t-name">${escapeHtml(c.name)}</div>
          <div class="t-addr">${escapeHtml(c.addressLine1)}, ${escapeHtml(c.city)}, ${escapeHtml(c.state)}${
            c.postalCode ? ` ${escapeHtml(c.postalCode)}` : ""
          }</div>
        </td>
        <td>${escapeHtml(sourceLine(c))}</td>
        <td class="num">${num(c.yearBuilt)}</td>
        <td class="num">${sqftLabel(c)}</td>
        <td class="num">${rentLabel(c)}</td>
        <td class="num">${psf(c.psf)}</td>
        <td class="num">${num(c.daysOnMarket)}</td>
        <td class="num">${c.distanceMiles != null ? `${c.distanceMiles} mi` : "—"}</td>
        <td><span class="${c.isActive ? "status-active" : ""}">${escapeHtml(status)}</span></td>
      </tr>`;
    })
    .join("");

  const cropByPath = new Map(photoRecords.map((p) => [p.storagePath, p.crop] as const));

  const renderCompCard = (c: (typeof payload.comparables.approvedIncluded)[number]) => {
    const photoPaths = c.photoPaths.filter((p) => photos[p]).slice(0, 3);
    // Always use 3 equal slots so 1–3 photos stay standard-sized (never full-bleed).
    const img = photoPaths.length
      ? `<div class="strip cols-3">${photoPaths
          .map((path) =>
            croppedImg(photos[path]!, cropByPath.get(path) ?? null, ""),
          )
          .join("")}</div>`
      : "";
    const zip = c.postalCode ? ` ${c.postalCode}` : "";
    const status = c.isActive ? "Active" : "Inactive";
    const amen = comparableAmenityPresentation(c.communityAmenities, c.unitAmenities);
    const amenHtml = amen.bothEmpty
      ? `<p class="amen-empty">${escapeHtml(amen.compactLine ?? "")}</p>`
      : `<div class="two">${
          amen.community.length
            ? `<div><h4>Community / building</h4>${bulletList(amen.community)}</div>`
            : ""
        }${
          amen.inUnit.length
            ? `<div><h4>In-unit</h4>${bulletList(amen.inUnit)}</div>`
            : ""
        }</div>`;
    return `<article class="comp avoid-break">
      <div class="comp-head">
        <div>
          <h3>${markerById.get(c.comparablePropertyId) ?? ""}. ${escapeHtml(c.name)}</h3>
          <p class="addr">${escapeHtml(c.addressLine1)}, ${escapeHtml(c.city)}, ${escapeHtml(c.state)}${escapeHtml(zip)}${
            c.distanceMiles != null ? ` · ${c.distanceMiles} mi` : ""
          } · ${escapeHtml(sourceLine(c))} · ${escapeHtml(status)}</p>
        </div>
        <span class="match ${matchClass(c.matchTier)}">${escapeHtml(matchLabel(c.matchTier))}</span>
      </div>
      ${img}
      <dl class="stats compact">
        <div><dt>Built</dt><dd>${num(c.yearBuilt)}</dd></div>
        <div><dt>Units / stories</dt><dd>${escapeHtml(unitsStoriesLabel(c))}</dd></div>
        <div><dt>Bed / bath</dt><dd>${payload.unitType.beds}/${payload.unitType.baths}</dd></div>
        <div><dt>Sq ft</dt><dd>${sqftLabel(c)}</dd></div>
        <div><dt>Rent</dt><dd>${rentLabel(c)}</dd></div>
        <div><dt>$ / sq ft</dt><dd>${psf(c.psf)}</dd></div>
        <div><dt>Distance</dt><dd>${c.distanceMiles != null ? `${c.distanceMiles} mi` : "—"}</dd></div>
        <div><dt>Days on market</dt><dd>${num(c.daysOnMarket)}</dd></div>
      </dl>
      ${amenHtml}
      ${c.notes ? `<p class="note">${escapeHtml(c.notes)}</p>` : ""}
      ${
        c.listingUrl
          ? `<p class="note"><a href="${escapeHtml(safeHttpUrl(c.listingUrl) ?? "#")}">${escapeHtml(c.listingUrl)}</a></p>`
          : ""
      }
    </article>`;
  };

  const grouped = groupComparablesByTier(orderedComps);
  const tierSections = COMPARABLE_TIER_ORDER.map((tier) => {
    const comps = grouped[tier];
    if (!comps.length) return "";
    const [first, ...rest] = comps;
    return `<div class="keep-with-next"><h3>${escapeHtml(COMPARABLE_TIER_HEADINGS[tier])}</h3>${renderCompCard(first!)}</div>${rest
      .map(renderCompCard)
      .join("")}`;
  }).join("");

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
  const conversionWeekPct =
    latest?.zillow.conversionWeek != null
      ? `${(latest.zillow.conversionWeek * 100).toFixed(1)}%`
      : "—";
  const conversionToDatePct =
    latest?.zillow.conversionToDate != null
      ? `${(latest.zillow.conversionToDate * 100).toFixed(1)}%`
      : "—";
  const tours = toursPresentation(latest?.agent ?? null);
  const weeklyMetricsBlock = latest
    ? `<section class="weekly-block">
        <div class="keep-with-next">
        <h2>Weekly listing update — ${escapeHtml(latest.weekStart)} – ${escapeHtml(latest.weekEnd)}</h2>
        <p class="note">${escapeHtml(payload.weekly.scopeNote)}</p>
        </div>
        ${latest.agent.weeklyComments ? `<p>${escapeHtml(latest.agent.weeklyComments)}</p>` : ""}
        <div class="two weekly-metrics">
          <div>
            <h4>Zillow listing performance</h4>
            <table class="lft">
              <thead><tr><th>Metric</th><th>This week</th><th>Listing to date</th></tr></thead>
              <tbody>
                <tr><td>Impressions</td><td>${num(latest.zillow.weekly.impressions)}</td><td>${num(latest.zillow.listingToDate.impressions)}</td></tr>
                <tr><td>Listing views</td><td>${num(latest.zillow.weekly.listingViews)}</td><td>${num(latest.zillow.listingToDate.listingViews)}</td></tr>
                <tr><td>Total leads</td><td>${num(latest.zillow.weekly.totalLeads)}</td><td>${num(latest.zillow.listingToDate.totalLeads)}</td></tr>
                <tr><td>Phone leads</td><td>${num(latest.zillow.weekly.phoneLeads)}</td><td>${num(latest.zillow.listingToDate.phoneLeads)}</td></tr>
                <tr><td>Email leads</td><td>${num(latest.zillow.weekly.emailLeads)}</td><td>${num(latest.zillow.listingToDate.emailLeads)}</td></tr>
                <tr><td>Ad impressions</td><td>${num(latest.zillow.weekly.adImpressions)}</td><td>—</td></tr>
                <tr><td>Ad clicks</td><td>${num(latest.zillow.weekly.adClicks)}</td><td>—</td></tr>
                <tr><td>Views to leads</td><td>${escapeHtml(conversionWeekPct)}</td><td>${escapeHtml(conversionToDatePct)}</td></tr>
              </tbody>
            </table>
          </div>
          <div>
            <h4>Apartments.com leads</h4>
            <table class="lft">
              <thead><tr><th>Metric</th><th>This week</th></tr></thead>
              <tbody>
                <tr><td>Phone calls</td><td>${num(latest.apartments.phoneCalls)}</td></tr>
                <tr><td>Emails</td><td>${num(latest.apartments.emails)}</td></tr>
                <tr><td>Total leads</td><td>${num(latest.apartments.totalLeads)}</td></tr>
                <tr><td>Tours booked</td><td>${num(latest.apartments.tours)}</td></tr>
                <tr><td>Applications</td><td>${num(latest.apartments.applications)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>`
    : `<section class="keep-with-next"><h2>Weekly listing update</h2><p>No weekly marketing data for this reporting period (${escapeHtml(payload.report.periodStart)} – ${escapeHtml(payload.report.periodEnd)}). Figures from other weeks are not shown as current-week performance.</p></section>`;
  const toursBlock = `<section class="tours-block">
        <div class="keep-with-next">
        <h2>Tours and prospect feedback</h2>
        <dl class="stats" style="grid-template-columns:repeat(3,1fr)">
          <div><dt>Tours requested</dt><dd>${escapeHtml(tours.toursRequested)}</dd></div>
          <div><dt>Tours completed</dt><dd>${escapeHtml(tours.toursCompleted)}</dd></div>
          <div><dt>Applications received</dt><dd>${escapeHtml(tours.applicationsReceived)}</dd></div>
        </dl>
        </div>
        <div class="keep-with-next">
        <h3>What prospects told us</h3>
        <p class="narr">${escapeHtml(tours.prospectFeedback)}</p>
        </div>
        <div class="keep-with-next">
        <h3>What we are doing this week</h3>
        <p class="narr">${escapeHtml(tours.actionsThisWeek)}</p>
        </div>
      </section>`;
  const weeklyBlock = `${weeklyMetricsBlock}${toursBlock}`;

  const marketContext =
    payload.pricing.marketStats && payload.pricing.marketStats.length > 0
      ? `<p class="note">HelloData market context: ${payload.pricing.marketStats
          .map((m) => {
            const bits = [
              m.unitTypeLabel,
              m.listings != null ? `${m.listings} listings` : null,
              m.askingRent != null ? `avg ask ${money(m.askingRent)}` : null,
              m.daysOnMarket != null ? `${m.daysOnMarket} DOM` : null,
            ].filter(Boolean);
            return bits.join(", ");
          })
          .join("; ")}.</p>`
      : "";

  const stats = payload.pricing.stats;
  const subjectAsking =
    payload.availableUnits.find((u) => u.askingRent != null)?.askingRent ?? null;
  const subjectSqft =
    payload.availableUnits.find((u) => u.sqft != null)?.sqft ?? null;
  const subjectDom =
    payload.pricing.marketStats?.find((m) => m.daysOnMarket != null)?.daysOnMarket ?? null;
  const { inUnit, building } = splitAmenities(payload.property.amenities, {
    community: payload.property.communityAmenities,
    inUnit: payload.property.unitAmenities,
  });
  const propertyNotes = payload.propertyNotes?.trim() || null;
  const holdLine =
    payload.narrative.document?.sections.suggestedActions?.trim() ||
    "Hold current asking while leads convert; step down only if applications stall.";

  const prepared = payload.report.preparedBy ?? PDF_BRAND.company;
  const preparedDate =
    formatPreparedDate(payload.assembledAt) ||
    `${payload.report.periodStart} – ${payload.report.periodEnd}`;

  const chart = payload.pricing.chart;
  const comps = chart.compMonthlyRents.filter((n) => Number.isFinite(n));
  let scaleHtml =
    comps.length === 0
      ? `<p class="note">No rent range chart yet — approve at least one comparable with a rent in Confirm comparable data, then regenerate the PDF.</p>`
      : "";
  if (comps.length > 0) {
    const values = [
      ...comps,
      ...chart.subjectRents,
      chart.rangeLow,
      chart.rangeHigh,
      chart.blendedAverage,
      chart.recommendedLow,
      chart.recommendedHigh,
    ].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const minV = Math.floor((rawMin * 0.96) / 25) * 25;
    const maxV = Math.ceil((rawMax * 1.04) / 25) * 25;
    const span = Math.max(maxV - minV, 25);
    const pct = (v: number) => `${(((v - minV) / span) * 100).toFixed(2)}%`;
    const ticks = [0, 1, 2, 3, 4, 5].map((i) => {
      const v = minV + (span * i) / 5;
      return `<span class="tl" style="left:${pct(v)}">${money(Math.round(v))}</span>`;
    });
    const compTicks = comps
      .map((v) => `<span class="tick" style="left:${pct(v)}"></span>`)
      .join("");
    const mkt =
      chart.rangeLow != null && chart.rangeHigh != null
        ? `<div class="mkt" style="left:${pct(chart.rangeLow)};width:${(((chart.rangeHigh - chart.rangeLow) / span) * 100).toFixed(2)}%"></div>`
        : "";
    const cur =
      chart.recommendedLow != null && chart.recommendedHigh != null
        ? `<div class="cur" style="left:${pct(chart.recommendedLow)};width:${Math.max((((chart.recommendedHigh - chart.recommendedLow) / span) * 100), 1.2).toFixed(2)}%"><span>Recommended: ${money(chart.recommendedLow).replace("$", "")}–${money(chart.recommendedHigh).replace("$", "")}</span></div>`
        : "";
    const avg =
      chart.blendedAverage != null
        ? `<span class="avg" style="left:${pct(chart.blendedAverage)}" title="Blended average"></span>`
        : "";
    scaleHtml = `<div class="scale"><div class="axis"></div>${mkt}${compTicks}${avg}${cur}${ticks.join("")}</div>
      <p class="legend-line">Navy bar: recommended asking rent. Outlined box: full comparable range (${money(chart.rangeLow)}–${money(chart.rangeHigh)}). Grey ticks: each comparable. Diamond: blended average.</p>`;
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(payload.report.title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  :root {
    --navy: #15224B;
    --navy-2: #2A3A6E;
    --grey: #6F737A;
    --grey-2: #A3A7AE;
    --line: #DDE0E5;
    --band: #F2F4F7;
    --paper: #FFFFFF;
    --ink: #1B1D22;
    --hl: #F5EFE0;
    --hl-ink: #5C4512;
    --good: #2E6E52;
    --mod: #7A5A1A;
    --ctx: #6F737A;
  }
  @page {
    size: letter;
    margin: 0.5in 0.55in 0.6in 0.55in;
    @bottom-center {
      content: "${escapeHtml(payload.property.name)} · ${escapeHtml(payload.unitType.label)} Rental Pricing Analysis · ${escapeHtml(PDF_BRAND.company)} · Page " counter(page);
      font: 7.5pt "Source Sans 3", Helvetica, Arial, sans-serif;
      color: #6F737A;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: var(--paper);
    color: var(--ink);
    font: 400 10pt/1.38 "Source Sans 3", "Helvetica Neue", Helvetica, Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .draft-banner {
    background: #fff3cd; color: #7a5b00; padding: 6px 12px;
    font-weight: 700; text-align: center; border-bottom: 1px solid #e0c35a; margin: -0.1in -0.1in 12px;
  }
  header.doc {
    display: flex; justify-content: space-between; align-items: flex-start; gap: 16px;
    padding-bottom: 12px; border-bottom: 3px solid var(--navy); margin-bottom: 10px;
  }
  header.doc .titles h1 {
    margin: 0; font-size: 22pt; line-height: 1.1; font-weight: 700; color: var(--navy);
  }
  header.doc .sub {
    margin: 6px 0 0; font-size: 12.5pt; font-weight: 700; color: var(--ink);
  }
  header.doc .meta {
    margin: 4px 0 0; color: var(--grey); font-size: 8.5pt;
  }
  header.doc img.logo { height: 48px; width: auto; display: block; }
  h2 {
    font-size: 12.5pt; font-weight: 700; color: var(--navy);
    margin: 14px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--line);
    page-break-after: avoid; break-after: avoid-page;
  }
  h3 { font-size: 10.5pt; margin: 10px 0 5px; font-weight: 700; color: var(--ink); page-break-after: avoid; break-after: avoid-page; }
  .keep-with-next { break-inside: avoid; page-break-inside: avoid; }
  h2 + *, h3 + *, h4 + * { break-before: avoid-page; page-break-before: avoid; }
  h4 { font-size: 9.5pt; margin: 0 0 3px; color: var(--navy); page-break-after: avoid; break-after: avoid-page; }
  p { margin: 0 0 6px; }
  ul { margin: 0; padding-left: 16px; }
  li { margin: 1px 0; }
  a { color: var(--navy); }
  .strip {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 10px 0 12px;
  }
  /* Subject photos may use 1–3 cols; comparable cards always use 3 equal slots. */
  .strip.single, .strip.cols-1 { grid-template-columns: repeat(3, 1fr); }
  .strip.cols-1 > :first-child { grid-column: 1; }
  .strip.cols-2 { grid-template-columns: repeat(3, 1fr); }
  .strip.cols-3 { grid-template-columns: 1fr 1fr 1fr; }
  .t-name { font-weight: 700; color: var(--navy); }
  .t-addr { font-size: 7.5pt; color: var(--grey); margin-top: 1px; }
  .strip img, .crop-frame {
    width: 100%; aspect-ratio: 3 / 2; object-fit: cover; border-radius: 3px; display: block;
    background: var(--band);
  }
  .crop-frame { position: relative; overflow: hidden; }
  .crop-frame img { position: absolute; max-width: none; object-fit: fill; height: auto; aspect-ratio: auto; }
  dl.stats {
    display: grid; grid-template-columns: repeat(6, 1fr); gap: 0;
    margin: 8px 0 10px; background: var(--band); border-radius: 4px; padding: 8px 10px;
  }
  dl.stats.compact { grid-template-columns: repeat(4, 1fr); margin: 6px 0; }
  dl.stats div { padding: 2px 6px 2px 0; }
  dl.stats dt { font-size: 7pt; color: var(--grey); margin: 0; font-weight: 600; }
  dl.stats dd { margin: 1px 0 0; font-size: 10.5pt; font-weight: 700; color: var(--ink); }
  dl.stats dd.hl, dl.stats dd.good { color: var(--navy); }
  dl.stats dd.good { color: var(--good); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; font-size: 9.5pt; margin-bottom: 6px; }
  .fee { font-size: 8.5pt; color: var(--grey); font-style: italic; margin-top: 6px; }
  .rec {
    background: var(--hl); color: var(--hl-ink); padding: 14px 16px; border-radius: 4px; margin: 0 0 12px;
  }
  .rec .big {
    font-size: 18pt; font-weight: 700; line-height: 1.1; letter-spacing: -0.01em; color: inherit; margin: 0;
  }
  .rec p { margin: 6px 0 0; color: inherit; font-size: 9.5pt; }
  .kpis {
    display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 10px 0 8px;
  }
  .kpi { background: var(--band); padding: 8px 10px; border-radius: 4px; }
  .kpi b { display: block; font-size: 13pt; font-weight: 700; color: var(--navy); line-height: 1.1; }
  .kpi span { font-size: 7pt; color: var(--grey); display: block; margin-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; font-size: 8.5pt; margin: 6px 0 14px; }
  th, td { text-align: left; padding: 6px 7px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-weight: 600; color: var(--grey); font-size: 7.5pt; }
  tbody tr:last-child td { border-bottom: 2px solid var(--navy); }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .status-active { color: var(--good); font-weight: 700; }
  .match {
    white-space: nowrap; font-size: 7.5pt; font-weight: 600;
    padding: 2px 8px; border-radius: 999px; border: 1px solid currentColor;
  }
  .m-strongest { color: var(--good); }
  .m-moderate { color: var(--mod); }
  .m-context { color: var(--ctx); }
  .comp { padding: 10px 0; border-bottom: 1px solid var(--line); }
  .comp:last-child { border-bottom: 0; }
  .comp .strip { margin: 6px 0 8px; }
  .comp-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .comp h3 { margin: 0; font-size: 11pt; color: var(--ink); }
  .addr { color: var(--grey); font-size: 8.5pt; margin: 2px 0 0; }
  .note { font-size: 9pt; color: var(--grey); font-style: italic; margin-top: 8px; }
  .avoid-break { break-inside: avoid; page-break-inside: avoid; }
  /* Keep small tours block with prior weekly content when space allows; do not force orphan pages. */
  .tours-block { page-break-before: avoid; break-before: avoid-page; margin-top: 8px; }
  /* Keep weekly metrics + tours together after comps/map (avoid orphan headings). */
  .weekly-block { margin-top: 4px; page-break-before: always; break-before: page; }
  .weekly-metrics { break-inside: avoid; page-break-inside: avoid; }
  .weekly-block table { page-break-inside: avoid; break-inside: avoid; }
  .map-panel { margin: 0.25rem 0 0.5rem; }
  .map-raster { width: 100%; max-height: 380px; object-fit: contain; object-position: center; background: #F2F4F7; border: 1px solid #DDE0E5; border-radius: 4px; display: block; }
  .map-legend { font-size: 0.86rem; color: #1B1D22; margin: 0.4rem 0 0.2rem; font-weight: 600; }
  .map-legend-s, .map-legend-n {
    display: inline-flex; align-items: center; justify-content: center;
    width: 1.25rem; height: 1.25rem; border-radius: 999px; font-size: 0.72rem; font-weight: 700;
  }
  .map-legend-s { background: #C4A35A; color: #15224B; border: 1px solid #15224B; }
  .map-legend-n { background: #15224B; color: #fff; }
  .map-attr { font-size: 0.68rem; color: #6F737A; margin: 0 0 0.4rem; }
  .map-unmapped { font-size: 0.75rem; color: #6F737A; margin: 0.25rem 0 0; padding-left: 1.1rem; }
  .map-unavailable { background: #F2F4F7; border: 1px solid #DDE0E5; border-radius: 4px; padding: 0.85rem 1rem; }
  .scale { position: relative; height: 78px; margin: 10px 0 2px; }
  .scale .axis { position: absolute; left: 0; right: 0; top: 48px; height: 2px; background: var(--grey-2); }
  .scale .tick { position: absolute; top: 40px; height: 18px; width: 2px; margin-left: -1px; background: var(--grey); border-radius: 1px; }
  .scale .tl { position: absolute; top: 62px; transform: translateX(-50%); font-size: 7pt; color: var(--grey); }
  .scale .cur { position: absolute; top: 16px; height: 20px; background: var(--navy); border-radius: 3px; opacity: .95; }
  .scale .cur span {
    position: absolute; top: -16px; left: 0; white-space: nowrap;
    font-size: 8pt; font-weight: 600; color: var(--navy);
  }
  .scale .mkt {
    position: absolute; top: 42px; height: 12px; border: 1.5px solid var(--navy);
    border-radius: 3px; box-sizing: border-box; background: transparent;
  }
  .scale .avg {
    position: absolute; top: 38px; width: 10px; height: 10px; margin-left: -5px;
    background: var(--ink); transform: rotate(45deg); border-radius: 1px;
  }
  .narr-block { margin: 0 0 8px; }
  .narr-block h4 { margin: 0 0 4px; font-size: 10pt; color: var(--navy); font-weight: 700; page-break-after: avoid; }
  p.narr { margin: 0 0 6px; font-size: 9.5pt; line-height: 1.42; color: var(--ink); }
  .amen-empty { margin: 6px 0 10px; font-size: 8.5pt; color: var(--grey); font-style: italic; }
  .legend-line { font-size: 8pt; color: var(--grey); margin: 0 0 10px; }
  /* Body footer is redundant with CSS @page bottom-center — hide in print. */
  footer.page-foot {
    margin-top: 14px; padding-top: 6px; border-top: 1px solid var(--line);
    text-align: center; font-size: 7.5pt; color: var(--grey);
  }
  @media print {
    footer.page-foot { display: none; }
  }
  dl.stats.compact div { padding: 1px 4px 1px 0; }
  dl.stats.compact dd { font-size: 9.5pt; }
</style>
</head>
<body>
${draftBanner}
<main>
  <header class="doc">
    <div class="titles">
      <h1>Rental Pricing Analysis</h1>
      <div class="sub">${escapeHtml(
        payload.property.marketingName?.trim() &&
          payload.property.marketingName.trim().toLowerCase() !==
            payload.property.name.trim().toLowerCase()
          ? `${payload.property.marketingName.trim()} (${payload.property.name})`
          : payload.property.name,
      )} — ${payload.unitType.beds} Bedroom / ${payload.unitType.baths} Bath</div>
      <p class="meta">${escapeHtml(payload.property.addressLine1)}, ${escapeHtml(payload.property.city)}, ${escapeHtml(payload.property.state)} ${escapeHtml(payload.property.postalCode)} · Prepared by ${escapeHtml(prepared)} · ${escapeHtml(preparedDate)}</p>
    </div>
    ${logo ? `<img class="logo" src="${logo}" alt="${escapeHtml(PDF_BRAND.company)}" />` : `<div class="company">${escapeHtml(PDF_BRAND.company.toUpperCase())}</div>`}
  </header>

  <h2>Subject property</h2>
  ${
    subjectPhotosHtml
      ? `<div class="${subjectStripClass}">${subjectPhotosHtml}</div>`
      : subjectPaths.length > 0
        ? `<p class="note">Subject photographs are on file but could not be loaded into this PDF.</p>`
        : `<p class="note">No subject photographs selected yet — choose them in Choose subject photos, then regenerate.</p>`
  }
  <dl class="stats">
    <div><dt>Built</dt><dd>${num(payload.property.yearBuilt)}</dd></div>
    <div><dt>Units / stories</dt><dd>${num(payload.property.unitCount)} / ${num(payload.property.stories)}</dd></div>
    <div><dt>Bed / bath</dt><dd>${payload.unitType.beds}/${payload.unitType.baths}</dd></div>
    <div><dt>Sq ft</dt><dd>${num(subjectSqft)}</dd></div>
    <div><dt>Current asking rent</dt><dd class="hl">${money(subjectAsking)}</dd></div>
    <div><dt>Days on market</dt><dd>${num(subjectDom)}</dd></div>
  </dl>
  <div class="two">
    <div>
      <h4>In-unit</h4>
      <ul>${(inUnit.length ? inUnit : ["—"]).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
    </div>
    <div>
      <h4>Building</h4>
      <ul>${(building.length ? building : ["—"]).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}</ul>
      ${propertyNotes ? `<p class="fee">${escapeHtml(propertyNotes)}</p>` : ""}
      <h4 style="margin-top:12px">Where it is listed</h4>
      <ul>${listingLinks || "<li>No listing links on file</li>"}</ul>
    </div>
  </div>

  <div class="keep-with-next">
  <h2>Unit currently available</h2>
  <table>
    <thead>
      <tr>
        <th>Unit</th><th>Bed / bath</th><th class="num">Sq ft</th><th>Available</th>
        <th class="num">Asking rent</th><th class="num">$ / sq ft</th><th>Price history</th>
      </tr>
    </thead>
    <tbody>${unitsRows || "<tr><td colspan=7>No available units</td></tr>"}</tbody>
  </table>
  </div>

  <div style="page-break-before: always;"></div>
  <div class="keep-with-next">
  <h2>Our recommendation</h2>
  <div class="rec avoid-break">
    <p class="big">${money(payload.pricing.recommendedRentLow)} – ${money(payload.pricing.recommendedRentHigh)} / month</p>
    <p>${escapeHtml(holdLine)}</p>
  </div>
  </div>
  <div class="narrative-wrap">${narrativeSectionsHtml}</div>
  ${scaleHtml}
  <div class="kpis">
    <div class="kpi"><span>Blended average rent, ${stats.eligibleGroupedCount} comps</span><b>${money(stats.blendedAverageRent)}</b></div>
    <div class="kpi"><span>Average rent per sq ft</span><b>${psf(stats.averagePsf)}</b></div>
    <div class="kpi"><span>Comparable rent range</span><b>${money(stats.rangeLow)}–${money(stats.rangeHigh)}</b></div>
    <div class="kpi"><span>Subject’s current asking</span><b>${money(subjectAsking)}</b></div>
  </div>

  <div style="page-break-before: always;"></div>
  <div class="keep-with-next">
  <h2>The comparables side by side</h2>
  <table>
    <thead>
      <tr>
        <th>#</th><th>Property</th><th>Source</th><th class="num">Built</th>
        <th class="num">Sq ft</th><th class="num">Rent</th><th class="num">$/sf</th>
        <th class="num">DOM</th><th class="num">Distance</th><th>Status</th>
      </tr>
    </thead>
    <tbody>${compsTable || "<tr><td colspan=10>No eligible approved comps</td></tr>"}</tbody>
  </table>
  </div>
  ${marketContext}
  <p class="note">Source-set averages among approved comps: Rentometer ${money(stats.rentometerSetAverage)}; MLS ${money(stats.mlsSetAverage)}; HelloData ${money(stats.hellodataSetAverage)}. These are labeled separately from the curated blended average.</p>
  <div class="keep-with-next">
  <h3>How we chose comparables</h3>
  <ul>${payload.comparables.methodology.map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>
  </div>

  <h2>Comparable properties</h2>
  ${tierSections}
  ${!payload.comparables.approvedIncluded.length ? "<p>No approved comparable cards.</p>" : ""}

  <div class="keep-with-next">
  <h2>Comparable property map</h2>
  ${
    payload.comparableMap?.rasterDataUrl
      ? `<div class="map-panel">
          <img class="map-raster" src="${escapeHtml(payload.comparableMap.rasterDataUrl)}" alt="Road map of subject and approved comparables" />
          <p class="map-legend"><span class="map-legend-s">S</span> Subject property &nbsp;&nbsp; <span class="map-legend-n">1</span> Approved comparables (numbered to match the table)</p>
          <p class="map-attr">${escapeHtml(payload.comparableMap.attribution ?? "Map data © Google")}</p>
        </div>`
      : `<div class="map-panel map-unavailable"><p class="note">${escapeHtml(
          payload.comparableMap?.unavailableReason ??
            "Road map unavailable — map imagery could not be loaded for this report.",
        )}</p></div>`
  }
  </div>
  ${
    payload.comparableMap?.unmapped?.length
      ? `<p class="note">Properties not placed on the map</p>
         <ul class="map-unmapped">${payload.comparableMap.unmapped
           .map((u) => `<li>${escapeHtml(u.label)}: ${escapeHtml(u.reason)}</li>`)
           .join("")}</ul>`
      : ""
  }

  <div class="keep-with-next">
  <h2>Reviewed and excluded</h2>
  <ul>${excluded.join("") || "<li>None listed</li>"}</ul>
  </div>

  ${weeklyBlock}

  <p class="note">Sources: reviewed Rentometer, HelloData, MLS, Zillow, and Apartments.com inputs for this reporting period. Prospect contact details are not included.</p>
  <footer class="page-foot">${escapeHtml(payload.property.name)} · ${escapeHtml(payload.unitType.label)} Rental Pricing Analysis · ${escapeHtml(PDF_BRAND.company)}</footer>
</main>
</body>
</html>`;
}
