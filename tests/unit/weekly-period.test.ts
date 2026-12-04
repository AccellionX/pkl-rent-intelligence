import { describe, expect, it } from "vitest";
import {
  coalesceWeeksSharingEnd,
  selectWeeksForReportPeriod,
  weekOverlapsReportPeriod,
} from "@/lib/reports/weekly-period";
import type { AssembledWeek } from "@/lib/reports/types";

function week(
  start: string,
  end: string,
  opts?: {
    zillowLeads?: number | null;
    aptPhones?: number | null;
    aptEmails?: number | null;
  },
): AssembledWeek {
  return {
    weekStart: start,
    weekEnd: end,
    metricScope: "property",
    zillow: {
      weekly: {
        impressions: opts?.zillowLeads != null ? 1 : null,
        listingViews: opts?.zillowLeads != null ? 1 : null,
        totalLeads: opts?.zillowLeads ?? null,
      },
      listingToDate: {},
      conversionWeek: null,
      conversionToDate: null,
    },
    apartments: {
      phoneCalls: opts?.aptPhones ?? null,
      emails: opts?.aptEmails ?? null,
      totalLeads:
        opts?.aptPhones != null || opts?.aptEmails != null
          ? (opts?.aptPhones ?? 0) + (opts?.aptEmails ?? 0)
          : null,
      tours: null,
      applications: null,
    },
    agent: {
      toursScheduled: null,
      toursCompleted: null,
      applicationsReceived: null,
      weeklyComments: null,
      prospectFeedbackSummary: null,
      actionsPlannedNextWeek: null,
    },
  };
}

describe("reporting period weekly integrity", () => {
  it("matches overlapping weeks inclusive of boundaries", () => {
    expect(
      weekOverlapsReportPeriod(
        { weekStart: "2026-10-16", weekEnd: "2026-10-22" },
        "2026-10-15",
        "2026-10-22",
      ),
    ).toBe(true);
    expect(
      weekOverlapsReportPeriod(
        { weekStart: "2026-10-16", weekEnd: "2026-10-22" },
        "2026-11-12",
        "2026-11-19",
      ),
    ).toBe(false);
  });

  it("never promotes older weeks as current when period has no match", () => {
    const weeks = [
      week("2026-10-16", "2026-10-22"),
      week("2026-10-23", "2026-10-29"),
    ];
    const selected = selectWeeksForReportPeriod(
      weeks,
      "2026-11-12",
      "2026-11-19",
    );
    expect(selected.currentWeek).toBeNull();
    expect(selected.periodWeeks).toHaveLength(0);
    expect(selected.historicalWeeks).toHaveLength(2);
  });

  it("selects the period-matched week as current", () => {
    const weeks = [
      week("2026-10-16", "2026-10-22"),
      week("2026-11-12", "2026-11-19"),
    ];
    const selected = selectWeeksForReportPeriod(
      weeks,
      "2026-11-12",
      "2026-11-19",
    );
    expect(selected.currentWeek?.weekStart).toBe("2026-11-12");
    expect(selected.periodWeeks).toHaveLength(1);
  });

  it("handles future weekly data as non-current for an older period", () => {
    const weeks = [week("2026-11-20", "2026-11-26")];
    const selected = selectWeeksForReportPeriod(
      weeks,
      "2026-11-12",
      "2026-11-19",
    );
    expect(selected.currentWeek).toBeNull();
  });

  it("merges Zillow and Apartments rows that share week end but differ by one start day", () => {
    const weeks = [
      week("2026-11-24", "2026-12-01", { aptPhones: 1, aptEmails: 11 }),
      week("2026-11-25", "2026-12-01", { zillowLeads: 11 }),
    ];
    const coalesced = coalesceWeeksSharingEnd(weeks);
    expect(coalesced).toHaveLength(1);
    expect(coalesced[0]?.weekStart).toBe("2026-11-24");
    expect(coalesced[0]?.zillow.weekly.totalLeads).toBe(11);
    expect(coalesced[0]?.apartments.phoneCalls).toBe(1);
    expect(coalesced[0]?.apartments.emails).toBe(11);

    const selected = selectWeeksForReportPeriod(
      weeks,
      "2026-11-24",
      "2026-12-01",
    );
    expect(selected.periodWeeks).toHaveLength(1);
    expect(selected.currentWeek?.zillow.weekly.totalLeads).toBe(11);
    expect(selected.currentWeek?.apartments.emails).toBe(11);
  });
});
