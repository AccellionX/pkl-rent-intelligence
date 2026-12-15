import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/errors";
import { jsonError } from "@/lib/api/response";
import { apiErrorMessage, toUserFacingError } from "@/lib/ui/user-facing-error";

describe("narrative approve error surfacing", () => {
  it("maps validationError to 400 with actionable message", async () => {
    const res = jsonError(
      new ApiError(
        400,
        "validation_error",
        "Set the recommended rent range before approving the narrative.",
      ),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.message).toMatch(/recommended rent range/i);
    expect(apiErrorMessage(body, "Could not approve narrative")).toMatch(
      /recommended rent range/i,
    );
  });

  it("maps Drive-finalized reports to a clear staff message", () => {
    expect(
      toUserFacingError(
        "This report is already saved to Google Drive and can’t be edited. Start a new report run if you need changes.",
      ),
    ).toMatch(/locked and backed up|update report/i);
    expect(
      toUserFacingError("Report already saved to Drive — PDF is locked"),
    ).toMatch(/update report/i);
  });

  it("does not leave plain Errors as opaque Unexpected server error for known cases", () => {
    // Regression: plain Error used to become 500 "Unexpected server error" with no UI copy.
    const res = jsonError(
      new ApiError(
        400,
        "validation_error",
        "Generate a narrative draft before approving.",
      ),
    );
    expect(res.status).not.toBe(500);
  });
});
