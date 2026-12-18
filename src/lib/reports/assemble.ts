import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/domain/database.types";
import {
  computeApprovedCompStats,
  DEFAULT_RENT_DELTA_THRESHOLD_USD,
  flagRentDelta,
  isValidSqft,
  monthlyComparableRent,
  rentPerSquareFoot,
} from "@/lib/calculations";
import {
  apartmentsLeadSummary,
  zillowLeadConversionRate,
} from "@/lib/calculations/weekly-metrics";
import { resolveWeeklyAgent } from "@/lib/weekly/agent-notes";
import { assertNoClientProspectPii } from "@/lib/privacy/client-report-payload";
import { parseHelloDataAmenitiesFromBlock } from "@/lib/extraction/hellodata-amenities";
import {
  buildingGroupKey,
  recoverBuildingFactsFromBlock,
} from "@/lib/extraction/building-facts";
import { parseCropMetadata } from "@/lib/photos/load-for-pdf";
import {
  listingUrlFromComparableNotes,
  resolveOwnerFacingComparableNotes,
  stripInternalReviewStamps,
} from "@/lib/reports/owner-facing-notes";
import { reportInputFingerprint } from "./fingerprint";
import { parseNarrativeDocument } from "./narrative-document";
import type {
  AssembledComparable,
  AssembledWeek,
  CanonicalReportPayload,
} from "./types";
import { selectWeeksForReportPeriod } from "./weekly-period";
import {
  loadSubjectAmenityFields,
} from "@/lib/properties/amenity-fields";

type Client = SupabaseClient<Database>;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function listingLinksFromJson(value: Json): Record<string, string> {
  const rec = asRecord(value);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === "propertyNotes" || k === "communityAmenities" || k === "unitAmenities") {
      continue;
    }
    if (typeof v === "string" && v.trim()) out[k] = v;
  }
  return out;
}

function propertyNotesFromJson(value: Json): string | null {
  const notes = asRecord(value).propertyNotes;
  return typeof notes === "string" && notes.trim() ? notes.trim() : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
    .map((v) => v.trim());
}

export {
  listingUrlFromComparableNotes,
  resolveOwnerFacingComparableNotes,
  stripInternalReviewStamps,
};

/**
 * @deprecated Prefer resolveOwnerFacingComparableNotes with owner_facing_notes.
 * Legacy stripper kept for callers/tests; production assembly no longer promotes leftovers.
 */
export function ownerFacingComparableNote(notes: string | null | undefined): string | null {
  return stripInternalReviewStamps(notes);
}

const PLACEHOLDER_NARRATIVE_RE =
  /\b(need to check|todo\b|tbd\b|fix me|placeholder|lorem ipsum|xxx+)\b/i;

export function looksLikePlaceholderNarrative(text: string | null | undefined): boolean {
  return Boolean(text?.trim() && PLACEHOLDER_NARRATIVE_RE.test(text));
}

type HelloDataCompHints = {
  community: string[];
  unit: string[];
  yearBuilt: number | null;
  totalUnits: number | null;
  stories: number | null;
};

async function loadHelloDataCompHints(
  supabase: Client,
  organizationId: string,
  propertyId: string,
): Promise<{
  byCompId: Map<string, HelloDataCompHints>;
  subjectBuilding: HelloDataCompHints | null;
}> {
  const { data: docs } = await supabase
    .from("source_documents")
    .select("id")
    .eq("property_id", propertyId)
    .is("superseded_by", null);
  const docIds = (docs ?? []).map((d) => d.id);
  if (!docIds.length) return { byCompId: new Map(), subjectBuilding: null };

  const { data: rows } = await supabase
    .from("extracted_values")
    .select("field_key, comparable_property_id, raw_value, normalized_value, review_status")
    .eq("organization_id", organizationId)
    .in("source_document_id", docIds)
    .or("field_key.like.hellodata.comp.%,field_key.like.hellodata.subject.building.%");

  const byCompId = new Map<string, HelloDataCompHints>();
  let subjectBuilding: HelloDataCompHints | null = null;

  for (const row of rows ?? []) {
    const norm = asRecord(row.normalized_value);
    const raw = typeof row.raw_value === "string" ? row.raw_value : null;
    const amenitiesFromNorm = {
      community: stringList(norm.communityAmenities),
      unit: stringList(norm.unitAmenities),
    };
    const amenitiesFromRaw =
      !amenitiesFromNorm.community.length && !amenitiesFromNorm.unit.length
        ? parseHelloDataAmenitiesFromBlock(raw)
        : { communityAmenities: [], unitAmenities: [] };
    const factsFromNorm = {
      yearBuilt: typeof norm.yearBuilt === "number" ? norm.yearBuilt : null,
      totalUnits: typeof norm.totalUnits === "number" ? norm.totalUnits : null,
      stories: typeof norm.stories === "number" ? norm.stories : null,
    };
    const factsFromRaw = recoverBuildingFactsFromBlock(raw);
    const hint: HelloDataCompHints = {
      community: [
        ...new Set([
          ...amenitiesFromNorm.community,
          ...amenitiesFromRaw.communityAmenities,
        ]),
      ],
      unit: [
        ...new Set([...amenitiesFromNorm.unit, ...amenitiesFromRaw.unitAmenities]),
      ],
      yearBuilt: factsFromNorm.yearBuilt ?? factsFromRaw.yearBuilt,
      totalUnits: factsFromNorm.totalUnits ?? factsFromRaw.totalUnits,
      stories: factsFromNorm.stories ?? factsFromRaw.stories,
    };

    if (String(row.field_key).startsWith("hellodata.subject.building.")) {
      subjectBuilding = hint;
      continue;
    }

    const compId = row.comparable_property_id;
    if (!compId) continue;
    const existing = byCompId.get(compId) ?? {
      community: [],
      unit: [],
      yearBuilt: null,
      totalUnits: null,
      stories: null,
    };
    byCompId.set(compId, {
      community: [...new Set([...existing.community, ...hint.community])],
      unit: [...new Set([...existing.unit, ...hint.unit])],
      yearBuilt: existing.yearBuilt ?? hint.yearBuilt,
      totalUnits: existing.totalUnits ?? hint.totalUnits,
      stories: existing.stories ?? hint.stories,
    });
  }
  return { byCompId, subjectBuilding };
}

async function loadAcceptedMarketStats(
  supabase: Client,
  propertyId: string,
  focusBeds: number,
): Promise<
  Array<{
    unitTypeLabel: string;
    daysOnMarket: number | null;
    askingRent: number | null;
    listings: number | null;
    sourceLabel: string;
  }>
> {
  const { data: docs } = await supabase
    .from("source_documents")
    .select("id")
    .eq("property_id", propertyId)
    .is("superseded_by", null);
  const docIds = (docs ?? []).map((d) => d.id);
  if (!docIds.length) return [];

  const { data: rows } = await supabase
    .from("extracted_values")
    .select("field_key, normalized_value, review_status")
    .in("source_document_id", docIds)
    .eq("review_status", "accepted")
    .like("field_key", "hellodata.market.%");

  return (rows ?? [])
    .map((row) => {
      const nv = asRecord(row.normalized_value);
      const beds = numOrNull(nv.beds);
      const label = String(nv.unitTypeLabel ?? row.field_key.replace("hellodata.market.", ""));
      return {
        unitTypeLabel: label,
        daysOnMarket: numOrNull(nv.daysOnMarket),
        askingRent: numOrNull(nv.askingRent),
        listings: numOrNull(nv.listings),
        sourceLabel: "HelloData",
        beds,
      };
    })
    .filter((m) => m.beds == null || m.beds === focusBeds)
    .map((m) => ({
      unitTypeLabel: m.unitTypeLabel,
      daysOnMarket: m.daysOnMarket,
      askingRent: m.askingRent,
      listings: m.listings,
      sourceLabel: m.sourceLabel,
    }));
}

/**
 * Assemble the canonical Phase 1 report payload for narrative + PDF prep.
 * Live-mode only — never injects demo seed data.
 */
export async function assembleReportPayload(
  supabase: Client,
  reportId: string,
): Promise<CanonicalReportPayload> {
  const { data: report, error: reportError } = await supabase
    .from("report_runs")
    .select("*")
    .eq("id", reportId)
    .maybeSingle();
  if (reportError) throw new Error(reportError.message);
  if (!report) throw new Error("Report not found");

  const { data: org } = await supabase
    .from("organizations")
    .select("id, name")
    .eq("id", report.organization_id)
    .single();

  const { data: property, error: propError } = await supabase
    .from("properties")
    .select("*")
    .eq("id", report.property_id)
    .single();
  if (propError || !property) throw new Error(propError?.message ?? "Property not found");

  const { data: unitType, error: utError } = await supabase
    .from("unit_types")
    .select("*")
    .eq("id", report.unit_type_id)
    .single();
  if (utError || !unitType) throw new Error(utError?.message ?? "Unit type not found");

  const { data: units } = await supabase
    .from("subject_units")
    .select("*")
    .eq("property_id", report.property_id)
    .eq("unit_type_id", report.unit_type_id);

  const availableUnits = (units ?? [])
    .filter((u) => u.status === "available")
    .map((u) => {
      const askingRent = u.asking_rent != null ? Number(u.asking_rent) : null;
      const marketRent = u.market_rent != null ? Number(u.market_rent) : null;
      return {
        id: u.id,
        unitNumber: u.unit_number,
        sqft: u.sqft,
        askingRent,
        marketRent,
        status: u.status,
        availableDate: u.available_date,
        notes: typeof u.notes === "string" && u.notes.trim() ? u.notes.trim() : null,
        incomplete:
          !u.unit_number ||
          u.sqft == null ||
          askingRent == null ||
          !u.unit_type_id,
      };
    });

  const { data: pendingConflicts } = await supabase
    .from("source_value_conflicts")
    .select("id, comparable_property_id, status")
    .eq("property_id", report.property_id)
    .eq("status", "pending");

  const blockedCompIds = new Set(
    (pendingConflicts ?? [])
      .map((c) => c.comparable_property_id)
      .filter((v): v is string => Boolean(v)),
  );

  const { data: unitData } = await supabase
    .from("comparable_unit_data")
    .select(
      "*, comparable_properties(id, name, address_line1, city, state, postal_code, distance_miles, latitude, longitude, year_built, stories, total_units, mls_number, is_active, notes)",
    )
    .eq("organization_id", report.organization_id)
    .eq("unit_type_id", report.unit_type_id);

  const allUnitRows = unitData ?? [];
  const approvedRows = allUnitRows.filter((r) => r.status === "approved");
  const omittedCount = allUnitRows.filter((r) => r.status !== "approved").length;

  const { data: photos } = await supabase
    .from("report_photos")
    .select(
      "id, property_id, comparable_property_id, storage_path, storage_bucket, sort_order, crop_metadata, source",
    )
    .eq("organization_id", report.organization_id)
    .eq("property_id", report.property_id);

  const photoRecords = (photos ?? [])
    .map((p) => ({
      id: p.id,
      storagePath: p.storage_path,
      storageBucket: p.storage_bucket,
      comparablePropertyId: p.comparable_property_id,
      sortOrder: p.sort_order,
      crop: parseCropMetadata(p.crop_metadata),
      source: p.source,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  // Subject gallery: property-level photos (no comparable link). Prefer
  // non-MLS uploads first, then allow remaining subject-linked rows so the
  // PDF is not empty when staff only have MLS-sourced subject images.
  const subjectPhotoPaths = [
    ...photoRecords.filter((p) => !p.comparablePropertyId && p.source !== "mls"),
    ...photoRecords.filter((p) => !p.comparablePropertyId && p.source === "mls"),
  ].map((p) => p.storagePath);

  const { byCompId: helloCompHints, subjectBuilding: helloSubjectBuilding } =
    await loadHelloDataCompHints(
      supabase,
      report.organization_id,
      report.property_id,
    );

  const photosByComp = new Map<string, string[]>();
  for (const p of photoRecords) {
    if (!p.comparablePropertyId) continue;
    const list = photosByComp.get(p.comparablePropertyId) ?? [];
    list.push(p.storagePath);
    photosByComp.set(p.comparablePropertyId, list);
  }

  const furnishedWarnings: string[] = [];
  const assembledComps: AssembledComparable[] = approvedRows.map((row) => {
    const comp = row.comparable_properties as
      | {
          id: string;
          name: string;
          address_line1: string;
          city: string;
          state: string;
          postal_code: string | null;
          distance_miles: number | null;
          latitude: number | null;
          longitude: number | null;
          year_built: number | null;
          stories: number | null;
          total_units: number | null;
          mls_number: string | null;
          is_active: boolean | null;
          notes: string | null;
        }
      | null;
    const hasConflict = blockedCompIds.has(row.comparable_property_id);
    const missingType = row.has_available_data === false;
    let exclusionReason: string | null = null;
    let included = true;
    if (hasConflict) {
      included = false;
      exclusionReason = "Unresolved source conflict";
    } else if (missingType) {
      included = false;
      exclusionReason = "No unit-type data available";
    }
    const monthly = monthlyComparableRent(row.rent_min, row.rent_max);
    const unitNotes =
      typeof row.notes === "string" ? row.notes : null;
    const ownerFacingFromRow =
      typeof row.owner_facing_notes === "string" ? row.owner_facing_notes : null;
    const propertyNotes =
      typeof comp?.notes === "string" ? comp.notes : null;
    const combinedNotes = [unitNotes, propertyNotes]
      .filter(Boolean)
      .join(" · ");
    // Only explicitly published owner_facing_notes appear in PDF/DOCX.
    // Internal review reasons stay in notes / review_decisions and are withheld.
    const ownerNotes = resolveOwnerFacingComparableNotes({
      ownerFacingNotes: ownerFacingFromRow,
      internalNotes: combinedNotes,
      allowLegacyPromotion: false,
    });
    if (/furnished|seasonal|short[-\s]?term/i.test(combinedNotes)) {
      furnishedWarnings.push(
        `${comp?.name ?? "A comparable"} is marked furnished, seasonal, or short-term in source notes — confirm before treating it as a standard annual rental.`,
      );
    }
    let communityAmenities = stringList(row.community_amenities);
    let unitAmenities = stringList(row.unit_amenities);
    const hint = helloCompHints.get(row.comparable_property_id);
    if (hint) {
      if (!communityAmenities.length) communityAmenities = hint.community;
      if (!unitAmenities.length) unitAmenities = hint.unit;
    }
    const sqftForPsf =
      row.sqft_min != null && row.sqft_max != null
        ? (row.sqft_min + row.sqft_max) / 2
        : row.sqft_min ?? row.sqft_max;
    const displayPsf = rentPerSquareFoot(monthly, sqftForPsf);
    return {
      comparablePropertyId: row.comparable_property_id,
      name: comp?.name ?? "Comparable",
      addressLine1: comp?.address_line1 ?? "",
      city: comp?.city ?? "",
      state: comp?.state ?? "",
      postalCode: comp?.postal_code ?? null,
      distanceMiles: comp?.distance_miles ?? null,
      latitude: comp?.latitude ?? null,
      longitude: comp?.longitude ?? null,
      matchTier: row.match_tier,
      sourceType: row.source_type,
      rentMin: row.rent_min != null ? Number(row.rent_min) : null,
      rentMax: row.rent_max != null ? Number(row.rent_max) : null,
      monthlyRent: monthly,
      sqftMin: row.sqft_min,
      sqftMax: row.sqft_max,
      // Never surface invalid $/sq ft (e.g. 90 sq ft → $10.83) in owner PDFs.
      psf: displayPsf,
      daysOnMarket: row.days_on_market,
      yearBuilt: comp?.year_built ?? hint?.yearBuilt ?? null,
      stories: comp?.stories ?? hint?.stories ?? null,
      totalUnits: comp?.total_units ?? hint?.totalUnits ?? null,
      mlsNumber: comp?.mls_number ?? null,
      isActive: comp?.is_active !== false,
      communityAmenities,
      unitAmenities,
      listingUrl: listingUrlFromComparableNotes(combinedNotes),
      notes: ownerNotes,
      photoPaths: photosByComp.get(row.comparable_property_id) ?? [],
      includedInStats: included,
      exclusionReason,
    };
  });

  const statRows = assembledComps.map((c) => {
    const groupKey = buildingGroupKey(c.addressLine1) || c.comparablePropertyId;
    return {
      comparablePropertyId: c.comparablePropertyId,
      addressKey: groupKey,
      // Same street address from multiple sources must share one building group.
      buildingKey: groupKey,
      unitTypeKey: report.unit_type_id,
      source: c.sourceType,
      rentMin: c.rentMin,
      rentMax: c.rentMax,
      sqftMin: c.sqftMin,
      sqftMax: c.sqftMax,
      psf: c.psf,
      daysOnMarket: c.daysOnMarket,
      distanceMiles: c.distanceMiles,
      matchTier: c.matchTier,
      hasAvailableData: c.exclusionReason !== "No unit-type data available",
      eligibleForStats: c.includedInStats,
    };
  });

  const statsBase = computeApprovedCompStats(statRows);
  const marketStats = await loadAcceptedMarketStats(
    supabase,
    property.id,
    Number(unitType.beds),
  );
  // Client rule: market averages use selected comps for rent/count/sqft;
  // days on market prefers accepted HelloData market DOM when present.
  const helloDom =
    marketStats.find((m) => m.daysOnMarket != null)?.daysOnMarket ?? null;
  const stats = {
    ...statsBase,
    averageDaysOnMarket: helloDom ?? statsBase.averageDaysOnMarket,
  };

  const { data: weeklyRows } = await supabase
    .from("weekly_metrics")
    .select("*")
    .eq("property_id", report.property_id)
    .order("week_start", { ascending: true });

  const weeks: AssembledWeek[] = (weeklyRows ?? []).map((row) => {
    const zillow = asRecord(row.zillow_metrics);
    const apartments = asRecord(row.apartments_metrics);
    const zMetrics = asRecord(zillow.metrics);
    const listingToDate = asRecord(zillow.listingToDate);
    const aMetrics = asRecord(apartments.metrics);
    const agent = resolveWeeklyAgent(row);
    return {
      weekStart: row.week_start,
      weekEnd: row.week_end,
      metricScope: "property",
      zillow: {
        weekly: {
          impressions: numOrNull(zMetrics.impressions),
          listingViews: numOrNull(zMetrics.listingViews),
          totalLeads: numOrNull(zMetrics.totalLeads),
          phoneLeads: numOrNull(zMetrics.phoneLeads),
          emailLeads: numOrNull(zMetrics.emailLeads),
          adImpressions: numOrNull(zMetrics.adImpressions),
          adClicks: numOrNull(zMetrics.adClicks),
        },
        listingToDate: {
          impressions: numOrNull(listingToDate.impressions),
          listingViews: numOrNull(listingToDate.listingViews),
          totalLeads: numOrNull(listingToDate.totalLeads),
          phoneLeads: numOrNull(listingToDate.phoneLeads),
          emailLeads: numOrNull(listingToDate.emailLeads),
        },
        conversionWeek: zillowLeadConversionRate(
          numOrNull(zMetrics.totalLeads),
          numOrNull(zMetrics.listingViews),
        ),
        conversionToDate: zillowLeadConversionRate(
          numOrNull(listingToDate.totalLeads),
          numOrNull(listingToDate.listingViews),
        ),
      },
      apartments: {
        phoneCalls: numOrNull(aMetrics.phoneCalls),
        emails: numOrNull(aMetrics.emails),
        totalLeads: numOrNull(aMetrics.totalLeads),
        tours: numOrNull(aMetrics.tours),
        applications: numOrNull(aMetrics.applications),
      },
      agent: {
        toursScheduled: agent.toursScheduled,
        toursCompleted: agent.toursCompleted,
        applicationsReceived: agent.applicationsReceived,
        weeklyComments: agent.weeklyComments,
        prospectFeedbackSummary: agent.prospectFeedbackSummary,
        actionsPlannedNextWeek: agent.actionsPlannedNextWeek,
      },
    };
  });

  // Touch apartmentsLeadSummary for formula provenance (unused return).
  void apartmentsLeadSummary;

  const warnings: string[] = [...furnishedWarnings];
  const blockers: string[] = [];
  const pendingConflictCount = pendingConflicts?.length ?? 0;
  const missingUnitTypeCount = assembledComps.filter(
    (c) => c.exclusionReason === "No unit-type data available",
  ).length;

  const incompleteUnits = availableUnits.filter((u) => u.incomplete);
  if (incompleteUnits.length > 0) {
    warnings.push(
      `${incompleteUnits.length} subject unit(s) missing rent/sqft/number — flagged for review`,
    );
  }
  if (subjectPhotoPaths.length === 0) {
    warnings.push("Subject photographs are not on file for this property.");
  }

  if (pendingConflictCount > 0) {
    blockers.push(
      `${pendingConflictCount} unresolved source conflict(s) — affected comps excluded from stats`,
    );
  }
  if (report.recommended_rent_low == null || report.recommended_rent_high == null) {
    warnings.push("PKL recommended rent range is not set on this report run");
  }
  if (stats.eligibleGroupedCount === 0) {
    warnings.push("No eligible approved comps for deterministic stats");
  }
  const { periodWeeks, currentWeek, historicalWeeks } = selectWeeksForReportPeriod(
    weeks,
    report.period_start,
    report.period_end,
  );
  if (weeks.length === 0) {
    warnings.push("No weekly marketing data has been uploaded for this property yet");
  } else if (!currentWeek) {
    warnings.push(
      `No weekly marketing data for ${report.period_start} – ${report.period_end}. Upload Zillow and Apartments.com exports for this reporting period.`,
    );
    if (historicalWeeks.length > 0) {
      warnings.push(
        `${historicalWeeks.length} older week(s) are on file for historical context only — they are not used as current-week performance.`,
      );
    }
  }
  if (omittedCount > 0) {
    warnings.push(
      `${omittedCount} unreviewed/rejected comparable unit row(s) omitted from payload`,
    );
  }

  const suspiciousSqftComps = assembledComps.filter((c) => {
    const sqft =
      c.sqftMin != null && c.sqftMax != null
        ? (c.sqftMin + c.sqftMax) / 2
        : c.sqftMin ?? c.sqftMax;
    return sqft != null && !isValidSqft(sqft);
  });
  if (suspiciousSqftComps.length > 0) {
    warnings.push(
      `${suspiciousSqftComps.length} comparable(s) have unusual square footage (outside 200–5000). Asking rent is kept; those rows are excluded from average $/sq ft.`,
    );
  }

  const distantComps = assembledComps.filter(
    (c) => c.distanceMiles != null && c.distanceMiles > 10,
  );
  if (distantComps.length > 0) {
    warnings.push(
      `${distantComps.length} comparable(s) are more than 10 miles from the subject — confirm distance and match tier before relying on them for pricing.`,
    );
  }

  const unsetTier = assembledComps.filter((c) => !c.matchTier);
  if (unsetTier.length > 0) {
    warnings.push(
      `${unsetTier.length} approved comparable(s) have no match tier (Strongest / Moderate / Context). Assign tiers in comparable review.`,
    );
  }

  // Same building approved from multiple sources with a material rent gap — even when
  // no conflict row was created at ingest (separate comparable_property ids).
  const includedForConflictScan = assembledComps.filter(
    (c) => c.includedInStats && c.monthlyRent != null,
  );
  const byBuilding = new Map<string, typeof includedForConflictScan>();
  for (const c of includedForConflictScan) {
    const key = buildingGroupKey(c.addressLine1) || c.comparablePropertyId;
    const list = byBuilding.get(key) ?? [];
    list.push(c);
    byBuilding.set(key, list);
  }
  const multiSourceGaps: string[] = [];
  for (const [, list] of byBuilding) {
    const sources = [...new Set(list.map((c) => c.sourceType))];
    if (sources.length < 2 || list.length < 2) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const left = list[i]!;
        const right = list[j]!;
        if (left.sourceType === right.sourceType) continue;
        const flag = flagRentDelta(
          left.sourceType,
          left.monthlyRent!,
          right.sourceType,
          right.monthlyRent!,
        );
        if (!flag.exceedsThreshold) continue;
        multiSourceGaps.push(
          `${left.name}: ${left.sourceType} $${left.monthlyRent} vs ${right.sourceType} $${right.monthlyRent} (Δ $${flag.absoluteDelta}; threshold $${DEFAULT_RENT_DELTA_THRESHOLD_USD})`,
        );
      }
    }
  }
  if (multiSourceGaps.length > 0) {
    warnings.push(
      `${multiSourceGaps.length} same-building source rent difference(s) exceed $${DEFAULT_RENT_DELTA_THRESHOLD_USD}. Review in Resolve rent conflicts / comparable review before treating the blended average as final. ${multiSourceGaps.slice(0, 3).join("; ")}`,
    );
  }

  let status: CanonicalReportPayload["status"] = "ready";
  if (blockers.length > 0 && stats.eligibleGroupedCount === 0) {
    status = "blocked_conflicts";
  } else if (
    report.recommended_rent_low == null ||
    report.recommended_rent_high == null ||
    stats.eligibleGroupedCount === 0
  ) {
    status = "incomplete";
  }

  const narrativeDoc = parseNarrativeDocument(report.narrative_draft);
  if (narrativeDoc?.sections) {
    const placeholderSections = Object.entries(narrativeDoc.sections)
      .filter(([, text]) => looksLikePlaceholderNarrative(text))
      .map(([key]) => key);
    if (placeholderSections.length > 0) {
      warnings.push(
        `Narrative still has unfinished placeholder wording (${placeholderSections.join(", ")}). Edit and re-approve before the owner PDF.`,
      );
    }
  }
  const approvedIncluded = assembledComps.filter((c) => c.includedInStats);
  const approvedExcluded = assembledComps.filter((c) => !c.includedInStats);

  const base = {
    schemaVersion: 1 as const,
    status,
    organization: {
      id: org?.id ?? report.organization_id,
      name: org?.name ?? "Organization",
    },
    report: {
      id: report.id,
      title: report.title,
      status: report.status,
      periodStart: report.period_start,
      periodEnd: report.period_end,
      preparedBy: report.prepared_by,
      recommendedRentLow:
        report.recommended_rent_low != null
          ? Number(report.recommended_rent_low)
          : null,
      recommendedRentHigh:
        report.recommended_rent_high != null
          ? Number(report.recommended_rent_high)
          : null,
    },
    property: {
      id: property.id,
      name: property.name,
      marketingName: property.marketing_name,
      addressLine1: property.address_line1,
      addressLine2: property.address_line2,
      city: property.city,
      state: property.state,
      postalCode: property.postal_code,
      latitude: property.latitude ?? null,
      longitude: property.longitude ?? null,
      // Prefer staff property setup; fill gaps from HelloData subject card when present.
      yearBuilt: property.year_built ?? helloSubjectBuilding?.yearBuilt ?? null,
      stories: property.stories ?? helloSubjectBuilding?.stories ?? null,
      unitCount: property.unit_count ?? helloSubjectBuilding?.totalUnits ?? null,
      ...(() => {
        const categorized = loadSubjectAmenityFields(
          property.amenities,
          asRecord(property.external_links),
        );
        const staffList = [
          ...categorized.community,
          ...categorized.inUnit,
          ...categorized.uncategorized,
        ];
        const hasExplicit =
          categorized.community.length > 0 || categorized.inUnit.length > 0;
        return {
          amenities: staffList.length
            ? staffList
            : [
                ...(helloSubjectBuilding?.unit ?? []),
                ...(helloSubjectBuilding?.community ?? []),
              ],
          communityAmenities: hasExplicit
            ? categorized.community
            : helloSubjectBuilding?.community?.length
              ? helloSubjectBuilding.community
              : undefined,
          unitAmenities: hasExplicit
            ? categorized.inUnit
            : helloSubjectBuilding?.unit?.length
              ? helloSubjectBuilding.unit
              : undefined,
        };
      })(),
      listingLinks: listingLinksFromJson(property.external_links),
      photoPaths: subjectPhotoPaths,
      photos: photoRecords,
    },
    propertyNotes: propertyNotesFromJson(property.external_links),
    unitType: {
      id: unitType.id,
      label: unitType.label,
      beds: Number(unitType.beds),
      baths: Number(unitType.baths),
      description: unitType.description,
    },
    availableUnits,
    pricing: {
      recommendedRentLow:
        report.recommended_rent_low != null
          ? Number(report.recommended_rent_low)
          : null,
      recommendedRentHigh:
        report.recommended_rent_high != null
          ? Number(report.recommended_rent_high)
          : null,
      recommendationSource:
        report.recommended_rent_low != null && report.recommended_rent_high != null
          ? ("manual_pkl" as const)
          : ("unset" as const),
      stats,
      chart: {
        subjectRents: availableUnits
          .map((u) => u.askingRent)
          .filter((n): n is number => n != null),
        compMonthlyRents: approvedIncluded
          .map((c) => c.monthlyRent)
          .filter((n): n is number => n != null),
        rangeLow: stats.rangeLow,
        rangeHigh: stats.rangeHigh,
        blendedAverage: stats.blendedAverageRent,
        recommendedLow:
          report.recommended_rent_low != null
            ? Number(report.recommended_rent_low)
            : null,
        recommendedHigh:
          report.recommended_rent_high != null
            ? Number(report.recommended_rent_high)
            : null,
      },
      marketStats,
    },
    comparables: {
      approvedIncluded,
      approvedExcludedFromStats: approvedExcluded,
      rejectedOrUnreviewedOmittedCount: omittedCount,
      methodology: [
        "Pricing uses only staff-approved comparable listings for this unit type.",
        "Listings at the same address are grouped so one building is not counted multiple times.",
        "Blended average and rent range come from those approved, grouped listings.",
        "Price per square foot uses available square-footage when provided.",
        "Listings still awaiting review, or marked excluded, are omitted from pricing.",
        "The recommended rent range is set by PKL staff and is not overwritten by market averages or narrative tools.",
        "Unit-type market averages use approved selected comps for asking rent, listing count, and square footage; days on market uses HelloData when staff accept that market figure.",
      ],
    },
    weekly: {
      scopeNote:
        "Weekly platform metrics are property-wide, not unit-type allocations." as const,
      // Only period-matched weeks enter current-report charts/KPIs.
      // Older weeks are never promoted as current-week performance.
      weeks: periodWeeks,
      latestWeek: currentWeek,
    },
    quality: {
      pendingConflictCount,
      blockedComparableCount: approvedExcluded.filter((c) =>
        c.exclusionReason?.includes("conflict"),
      ).length,
      missingUnitTypeCount,
      warnings,
      blockers,
      provenance: [
        { kind: "calculations", detail: "src/lib/calculations deterministic stats" },
        { kind: "weekly_metrics", detail: "public.weekly_metrics jsonb + agent columns" },
        { kind: "comps", detail: "comparable_unit_data status=approved only" },
      ],
    },
    privacyNote:
      "Prospect contact details are not included in owner reports.",
  };

  const fingerprint = reportInputFingerprint(base);
  const stale =
    narrativeDoc != null &&
    narrativeDoc.inputFingerprint !== "legacy" &&
    narrativeDoc.inputFingerprint !== fingerprint &&
    narrativeDoc.status !== "rejected";

  const payload: CanonicalReportPayload = {
    ...base,
    assembledAt: new Date().toISOString(),
    narrative: {
      document: stale && narrativeDoc
        ? { ...narrativeDoc, status: "stale" }
        : narrativeDoc,
      stale,
      inputFingerprint: fingerprint,
    },
  };

  assertNoClientProspectPii(payload);
  return payload;
}
