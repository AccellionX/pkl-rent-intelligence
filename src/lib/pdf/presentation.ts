/**
 * Shared presentation helpers for jsPDF + HTML report renderers.
 * Keeps owner-facing empty states consistent without inventing data.
 */

/** Compact empty-state copy when both amenity categories are blank. */
export const AMENITIES_UNAVAILABLE_LINE =
  "Additional amenities not available in supplied sources.";

export type AmenityColumns = {
  /** When true, render a single compact line instead of two empty columns. */
  bothEmpty: boolean;
  community: string[];
  inUnit: string[];
  compactLine: string | null;
};

/**
 * Prepare amenity columns for a comparable card.
 * Never invent amenities; collapse dual empty columns into one neutral line.
 */
export function comparableAmenityPresentation(
  communityAmenities: string[] | null | undefined,
  unitAmenities: string[] | null | undefined,
): AmenityColumns {
  const community = (communityAmenities ?? []).map((s) => s.trim()).filter(Boolean);
  const inUnit = (unitAmenities ?? []).map((s) => s.trim()).filter(Boolean);
  if (community.length === 0 && inUnit.length === 0) {
    return {
      bothEmpty: true,
      community: [],
      inUnit: [],
      compactLine: AMENITIES_UNAVAILABLE_LINE,
    };
  }
  return {
    bothEmpty: false,
    community,
    inUnit,
    compactLine: null,
  };
}

export type ToursPresentation = {
  hasWeeklyPeriod: boolean;
  toursRequested: string;
  toursCompleted: string;
  applicationsReceived: string;
  prospectFeedback: string;
  actionsThisWeek: string;
  /** True when we have a weekly row but all tour counts are zero/null and no prose. */
  zeroActivity: boolean;
};

function countLabel(
  value: number | null | undefined,
  hasWeeklyPeriod: boolean,
): string {
  if (!hasWeeklyPeriod) return "—";
  if (value == null) return "—";
  return String(value);
}

/**
 * Tours / prospect feedback always appears in the final report.
 * Distinguishes unavailable period data from genuine zero activity.
 */
export function toursPresentation(agent: {
  toursScheduled: number | null;
  toursCompleted: number | null;
  applicationsReceived: number | null;
  prospectFeedbackSummary: string | null;
  actionsPlannedNextWeek: string | null;
} | null): ToursPresentation {
  const hasWeeklyPeriod = Boolean(agent);
  if (!agent) {
    return {
      hasWeeklyPeriod: false,
      toursRequested: "—",
      toursCompleted: "—",
      applicationsReceived: "—",
      prospectFeedback: "No tour or prospect activity recorded for this period.",
      actionsThisWeek: "No actions recorded for this period.",
      zeroActivity: false,
    };
  }

  const toursRequested = countLabel(agent.toursScheduled, true);
  const toursCompleted = countLabel(agent.toursCompleted, true);
  const applicationsReceived = countLabel(agent.applicationsReceived, true);
  const feedback = agent.prospectFeedbackSummary?.trim() || null;
  const actions = agent.actionsPlannedNextWeek?.trim() || null;

  const allCountsZeroOrMissing =
    (agent.toursScheduled == null || agent.toursScheduled === 0) &&
    (agent.toursCompleted == null || agent.toursCompleted === 0) &&
    (agent.applicationsReceived == null || agent.applicationsReceived === 0);

  const zeroActivity = allCountsZeroOrMissing && !feedback && !actions;

  return {
    hasWeeklyPeriod,
    toursRequested,
    toursCompleted,
    applicationsReceived,
    prospectFeedback: feedback
      ? feedback
      : zeroActivity
        ? "No tour or prospect activity recorded for this period."
        : "No prospect feedback recorded for this period.",
    actionsThisWeek: actions
      ? actions
      : zeroActivity
        ? "No actions recorded for this period."
        : "No actions recorded for this period.",
    zeroActivity,
  };
}
