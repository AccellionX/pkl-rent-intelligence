import { afterEach, describe, expect, it } from "vitest";
import { getGoogleDriveConfig } from "@/lib/google-drive/config";
import { resetGoogleDrivePortForTests } from "@/lib/google-drive/client";

describe("Google Drive workspace share config", () => {
  const prev = {
    domain: process.env.GOOGLE_DRIVE_SHARE_DOMAIN,
    role: process.env.GOOGLE_DRIVE_SHARE_ROLE,
  };

  afterEach(() => {
    if (prev.domain === undefined) delete process.env.GOOGLE_DRIVE_SHARE_DOMAIN;
    else process.env.GOOGLE_DRIVE_SHARE_DOMAIN = prev.domain;
    if (prev.role === undefined) delete process.env.GOOGLE_DRIVE_SHARE_ROLE;
    else process.env.GOOGLE_DRIVE_SHARE_ROLE = prev.role;
    resetGoogleDrivePortForTests();
  });

  it("defaults to pklmanagement.com writer share", () => {
    delete process.env.GOOGLE_DRIVE_SHARE_DOMAIN;
    delete process.env.GOOGLE_DRIVE_SHARE_ROLE;
    const cfg = getGoogleDriveConfig();
    expect(cfg.shareDomain).toBe("pklmanagement.com");
    expect(cfg.shareRole).toBe("writer");
  });

  it("allows disabling domain share with empty env", () => {
    process.env.GOOGLE_DRIVE_SHARE_DOMAIN = "";
    const cfg = getGoogleDriveConfig();
    expect(cfg.shareDomain).toBeNull();
  });

  it("accepts reader role override", () => {
    process.env.GOOGLE_DRIVE_SHARE_ROLE = "reader";
    const cfg = getGoogleDriveConfig();
    expect(cfg.shareRole).toBe("reader");
  });
});
