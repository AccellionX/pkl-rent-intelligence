import { describe, expect, it } from "vitest";
import {
  driveBackupOutcomeMessage,
  resolveDownloadSaveUiState,
  type DownloadSaveDriveStatus,
  type DownloadSaveReadiness,
} from "@/lib/ui/download-save-state";

const ready: DownloadSaveReadiness = {
  finalizationOk: true,
  readyAfterAck: false,
  allPendingAcked: true,
  hardBlocked: false,
  narrativeStatus: "approved",
};

function drive(
  overrides: Partial<DownloadSaveDriveStatus> = {},
): DownloadSaveDriveStatus {
  return {
    reportStatus: "in_progress",
    canBackup: false,
    blockers: [],
    savedToDriveAt: null,
    driveFileId: null,
    driveWebViewLink: null,
    driveBackupError: null,
    driveFileName: null,
    finalPdfStored: false,
    snapshotVersion: null,
    propertyFolderName: null,
    propertyFolderAssigned: true,
    inputsChangedSinceBackup: false,
    ...overrides,
  };
}

describe("resolveDownloadSaveUiState", () => {
  it("shows generate + save primary when ready and Drive folder configured", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: ready,
      drive: drive(),
    });
    expect(ui.primaryLabel).toBe("Generate final PDF & save to Drive");
    expect(ui.primaryEnabled).toBe(true);
    expect(ui.showPreview).toBe(true);
    expect(ui.showRetryDrive).toBe(false);
  });

  it("generates PDF without requiring Drive when folder is missing", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: ready,
      drive: drive({ propertyFolderAssigned: false }),
    });
    expect(ui.primaryLabel).toBe("Generate final PDF");
    expect(ui.primaryEnabled).toBe(true);
    expect(ui.showConfigureDrive).toBe(true);
    expect(ui.statusDetail).toMatch(/not configured/i);
  });

  it("shows backed-up state without a misleading generate CTA", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: ready,
      drive: drive({
        reportStatus: "saved_to_drive",
        finalPdfStored: true,
        snapshotVersion: 1,
        savedToDriveAt: "2026-12-15T12:00:00.000Z",
        driveFileName: "report-v1.pdf",
      }),
    });
    expect(ui.primaryEnabled).toBe(false);
    expect(ui.statusHeadline).toMatch(/up to date and backed up/i);
    expect(ui.showDownloadLatest).toBe(true);
    expect(ui.showStartUpdateReport).toBe(true);
  });

  it("detects source changes after backup and prompts for an update report", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: ready,
      drive: drive({
        reportStatus: "saved_to_drive",
        finalPdfStored: true,
        snapshotVersion: 1,
        savedToDriveAt: "2026-12-15T12:00:00.000Z",
        inputsChangedSinceBackup: true,
      }),
    });
    expect(ui.primaryEnabled).toBe(false);
    expect(ui.statusHeadline).toMatch(/Source data has changed/i);
    expect(ui.showStartUpdateReport).toBe(true);
  });

  it("offers retry Drive backup without regenerating after failure", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: ready,
      drive: drive({
        reportStatus: "sent",
        finalPdfStored: true,
        snapshotVersion: 2,
        driveBackupError: "Drive timed out",
        canBackup: true,
      }),
    });
    expect(ui.showRetryDrive).toBe(true);
    expect(ui.showDownloadLatest).toBe(true);
    expect(ui.primaryEnabled).toBe(false);
    expect(ui.statusHeadline).toMatch(/Drive backup failed/i);
  });

  it("keeps generate disabled when narrative is stale after source changes", () => {
    const ui = resolveDownloadSaveUiState({
      readiness: {
        ...ready,
        finalizationOk: false,
        narrativeStale: true,
        narrativeStatus: "stale",
      },
      drive: drive({ propertyFolderAssigned: true }),
    });
    expect(ui.primaryEnabled).toBe(false);
    expect(ui.statusHeadline).toMatch(/Source data has changed/i);
  });
});

describe("driveBackupOutcomeMessage", () => {
  it("describes success, skip, and failure outcomes", () => {
    expect(
      driveBackupOutcomeMessage({
        folderConfigured: true,
        driveStatus: "saved_to_drive",
        version: 1,
      }),
    ).toMatch(/backed up to Google Drive/i);

    expect(
      driveBackupOutcomeMessage({
        folderConfigured: false,
        driveStatus: "skipped",
        version: 1,
      }),
    ).toMatch(/not configured/i);

    expect(
      driveBackupOutcomeMessage({
        folderConfigured: true,
        driveStatus: "backup_failed",
        version: 2,
      }),
    ).toMatch(/Drive backup failed/i);

    expect(
      driveBackupOutcomeMessage({
        folderConfigured: true,
        driveStatus: "already_saved",
        version: 1,
      }),
    ).toMatch(/up to date and backed up/i);
  });
});
