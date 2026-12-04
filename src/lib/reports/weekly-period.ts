import type { AssembledWeek } from "./types";

/**
 * A weekly metrics row overlaps a report period when its week window intersects
 * [periodStart, periodEnd] (inclusive date strings YYYY-MM-DD).
 */
export function weekOverlapsReportPeriod(
  week: { weekStart: string; weekEnd: string | null },
  periodStart: string,
  periodEnd: string,
): boolean {
  const weekEnd = week.weekEnd && week.weekEnd.trim() ? week.weekEnd : week.weekStart;
  return week.weekStart <= periodEnd && weekEnd >= periodStart;
}

function weekEndKey(week: { weekStart: string; weekEnd: string | null }): string {
  return week.weekEnd && week.weekEnd.trim() ? week.weekEnd : week.weekStart;
}

function zillowHasSignal(week: AssembledWeek): boolean {
  const w = week.zillow.weekly;
  return (
    w.totalLeads != null ||
    w.listingViews != null ||
    w.impressions != null ||
    w.phoneLeads != null ||
    w.emailLeads != null
  );
}

function apartmentsHasSignal(week: AssembledWeek): boolean {
  const a = week.apartments;
  return (
    a.totalLeads != null ||
    a.phoneCalls != null ||
    a.emails != null ||
    a.tours != null ||
    a.applications != null
  );
}

function firstDefined<T>(...vals: Array<T | null | undefined>): T | null {
  for (const v of vals) {
    if (v != null) return v;
  }
  return null;
}

/**
 * Zillow “as of” last-7 often starts one day after Apartments.com Date Range start
 * while sharing the same end date. Merge those split rows so narrative/PDF see one week.
 */
export function coalesceWeeksSharingEnd(weeks: AssembledWeek[]): AssembledWeek[] {
  const groups = new Map<string, AssembledWeek[]>();
  for (const week of weeks) {
    const key = weekEndKey(week);
    const list = groups.get(key) ?? [];
    list.push(week);
    groups.set(key, list);
  }

  const merged: AssembledWeek[] = [];
  for (const [, group] of groups) {
    if (group.length === 1) {
      merged.push(group[0]!);
      continue;
    }
    const sorted = [...group].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    const zillowSource =
      sorted.find(zillowHasSignal) ?? sorted[sorted.length - 1]!;
    const apartmentsSource =
      sorted.find(apartmentsHasSignal) ?? sorted[sorted.length - 1]!;
    const agentSource =
      sorted.find(
        (w) =>
          w.agent.toursScheduled != null ||
          w.agent.toursCompleted != null ||
          w.agent.applicationsReceived != null ||
          Boolean(w.agent.weeklyComments?.trim()) ||
          Boolean(w.agent.actionsPlannedNextWeek?.trim()),
      ) ?? sorted[sorted.length - 1]!;

    merged.push({
      weekStart: sorted[0]!.weekStart,
      weekEnd: weekEndKey(sorted[sorted.length - 1]!),
      metricScope: "property",
      zillow: zillowSource.zillow,
      apartments: apartmentsSource.apartments,
      agent: {
        toursScheduled: firstDefined(
          ...sorted.map((w) => w.agent.toursScheduled),
        ),
        toursCompleted: firstDefined(
          ...sorted.map((w) => w.agent.toursCompleted),
        ),
        applicationsReceived: firstDefined(
          ...sorted.map((w) => w.agent.applicationsReceived),
        ),
        weeklyComments:
          sorted
            .map((w) => w.agent.weeklyComments?.trim())
            .find((s) => s) ?? agentSource.agent.weeklyComments,
        prospectFeedbackSummary:
          sorted
            .map((w) => w.agent.prospectFeedbackSummary?.trim())
            .find((s) => s) ?? agentSource.agent.prospectFeedbackSummary,
        actionsPlannedNextWeek:
          sorted
            .map((w) => w.agent.actionsPlannedNextWeek?.trim())
            .find((s) => s) ?? agentSource.agent.actionsPlannedNextWeek,
      },
    });
  }

  return merged.sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export function selectWeeksForReportPeriod(
  weeks: AssembledWeek[],
  periodStart: string,
  periodEnd: string,
): {
  periodWeeks: AssembledWeek[];
  currentWeek: AssembledWeek | null;
  historicalWeeks: AssembledWeek[];
} {
  const coalesced = coalesceWeeksSharingEnd(weeks);
  const periodWeeks = coalesced.filter((w) =>
    weekOverlapsReportPeriod(w, periodStart, periodEnd),
  );
  const historicalWeeks = coalesced.filter(
    (w) => !weekOverlapsReportPeriod(w, periodStart, periodEnd),
  );
  const currentWeek = periodWeeks.length
    ? periodWeeks[periodWeeks.length - 1]!
    : null;
  return { periodWeeks, currentWeek, historicalWeeks };
}
