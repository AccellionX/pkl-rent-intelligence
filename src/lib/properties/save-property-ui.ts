/**
 * Pure helpers for property save UI state — keeps loading/busy contracts testable
 * without mounting React.
 */

export type PropertySaveUiState = {
  busy: boolean;
  loading: boolean;
  hasProperty: boolean;
};

/** Full-page skeleton only on initial load — never after we already have property data. */
export function shouldShowPropertySkeleton(state: PropertySaveUiState): boolean {
  return state.loading && !state.hasProperty;
}

/** Save button pending + disabled while a request is in flight. */
export function isSavePropertyPending(state: Pick<PropertySaveUiState, "busy">): boolean {
  return state.busy;
}

export type PropertySaveOutcome =
  | { ok: true; property: unknown }
  | { ok: false; error: string };

/**
 * Apply a settled save result: always clear busy; on success keep form mounted
 * (update from response) instead of blanking the page with a skeleton reload.
 */
export function applyPropertySaveSettlement(
  state: PropertySaveUiState,
  outcome: PropertySaveOutcome,
): PropertySaveUiState & { toast: "success" | "error"; errorMessage?: string } {
  if (outcome.ok) {
    return {
      busy: false,
      loading: false,
      hasProperty: true,
      toast: "success",
    };
  }
  return {
    busy: false,
    loading: state.loading,
    hasProperty: state.hasProperty,
    toast: "error",
    errorMessage: outcome.error,
  };
}

/** Guard duplicate submits while busy. */
export function shouldAcceptSaveClick(busy: boolean): boolean {
  return !busy;
}
