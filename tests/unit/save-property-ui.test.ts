import { describe, expect, it } from "vitest";
import {
  applyPropertySaveSettlement,
  isSavePropertyPending,
  shouldAcceptSaveClick,
  shouldShowPropertySkeleton,
} from "@/lib/properties/save-property-ui";
import { createPendingGuard } from "./pending-guard-fixture";

describe("Save Property UI state", () => {
  it("shows skeleton only on initial load without property data", () => {
    expect(
      shouldShowPropertySkeleton({ busy: false, loading: true, hasProperty: false }),
    ).toBe(true);
    expect(
      shouldShowPropertySkeleton({ busy: true, loading: false, hasProperty: true }),
    ).toBe(false);
    // After a successful save we must not blank the form with a skeleton.
    expect(
      shouldShowPropertySkeleton({ busy: false, loading: true, hasProperty: true }),
    ).toBe(false);
  });

  it("keeps the button pending only while busy", () => {
    expect(isSavePropertyPending({ busy: true })).toBe(true);
    expect(isSavePropertyPending({ busy: false })).toBe(false);
  });

  it("clears busy after successful save without forcing a loading skeleton", () => {
    const next = applyPropertySaveSettlement(
      { busy: true, loading: false, hasProperty: true },
      { ok: true, property: { id: "p1" } },
    );
    expect(next.busy).toBe(false);
    expect(next.loading).toBe(false);
    expect(next.hasProperty).toBe(true);
    expect(next.toast).toBe("success");
  });

  it("clears busy after failed save so the user can retry", () => {
    const next = applyPropertySaveSettlement(
      { busy: true, loading: false, hasProperty: true },
      { ok: false, error: "Network timeout" },
    );
    expect(next.busy).toBe(false);
    expect(next.toast).toBe("error");
    expect(next.errorMessage).toBe("Network timeout");
    expect(shouldAcceptSaveClick(next.busy)).toBe(true);
  });

  it("blocks repeated clicks while a save is in flight", async () => {
    const guard = createPendingGuard();
    let resolveFirst!: (v: string) => void;
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });

    const p1 = guard.run(async () => first);
    expect(guard.pending).toBe(true);
    expect(shouldAcceptSaveClick(guard.pending)).toBe(false);

    const second = await guard.run(async () => "second");
    expect(second).toBeUndefined();

    resolveFirst("ok");
    expect(await p1).toBe("ok");
    expect(guard.pending).toBe(false);
    expect(shouldAcceptSaveClick(guard.pending)).toBe(true);

    const again = await guard.run(async () => "again");
    expect(again).toBe("again");
  });

  it("re-enables editing after a successful save", async () => {
    const guard = createPendingGuard();
    await guard.run(async () => "saved");
    expect(guard.pending).toBe(false);
    const next = applyPropertySaveSettlement(
      { busy: false, loading: false, hasProperty: true },
      { ok: true, property: { name: "Updated" } },
    );
    expect(next.busy).toBe(false);
    expect(await guard.run(async () => "saved-again")).toBe("saved-again");
  });
});
