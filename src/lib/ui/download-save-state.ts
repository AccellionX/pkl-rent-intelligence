/**
 * Pure helpers for Download & Save button visibility and status copy.
 * Keeps owner-facing messaging consistent across UI + tests.
 */

export type DownloadSaveDriveStatus = {
  reportStatus: string;
  canBackup: boolean;
  blockers: string[];
  savedToDriveAt: string | null;
  driveFileId: string | null;
  driveWebViewLink: string | null;
  driveBackupError: string | null;
  driveFileName: string | null;
  finalPdfStored: boolean;
  snapshotVersion: number | null;
  propertyFolderName: string | null;
  propertyFolderAssigned: boolean;
  /** True when property source/comp data changed after the last successful Drive backup. */
  inputsChangedSinceBackup?: boolean;
};

export type DownloadSaveReadiness = {
  finalizationOk: boolean;
  readyAfterAck: boolean;
  allPendingAcked: boolean;
  hardBlocked: boolean;
  narrativeStatus: string | null | undefined;
  narrativeStale?: boolean;
  eligibleGroupedCount?: number | null;
  assemblyStatus?: string | null;
};

export type DownloadSaveUiState = {
  primaryLabel: string;
  primaryEnabled: boolean;
  primaryTitle: string;
  showPreview: boolean;
  showDownloadLatest: boolean;
  showRetryDrive: boolean;
  showConfigureDrive: boolean;
  showStartUpdateReport: boolean;
  statusHeadline: string;
  statusDetail: string | null;
};

export function resolveDownloadSaveUiState(opts: {
  readiness: DownloadSaveReadiness | null;
  drive: DownloadSaveDriveStatus | null;
}): DownloadSaveUiState {
  const { readiness, drive } = opts;
  const status = drive?.reportStatus ?? null;
  const backedUp = status === "saved_to_drive";
  const inputsChanged = Boolean(drive?.inputsChangedSinceBackup);
  const folderReady = Boolean(drive?.propertyFolderAssigned);
  const pdfStored = Boolean(drive?.finalPdfStored);
  const backupFailed = Boolean(drive?.driveBackupError) && !backedUp;
  const canGenerate = Boolean(
    readiness &&
      (readiness.finalizationOk ||
        (readiness.readyAfterAck && readiness.allPendingAcked)),
  );

  if (backedUp && inputsChanged) {
    return {
      primaryLabel: "Generate final PDF & save to Drive",
      primaryEnabled: false,
      primaryTitle:
        "This version is locked. Start an update report to review changes and create the next version.",
      showPreview: true,
      showDownloadLatest: pdfStored,
      showRetryDrive: false,
      showConfigureDrive: true,
      showStartUpdateReport: true,
      statusHeadline:
        "Source data has changed. Review and approve updates to generate a new version.",
      statusDetail:
        "The PDF already on Google Drive stays unchanged. Start an update report to create the next version.",
    };
  }

  if (backedUp) {
    return {
      primaryLabel: "Generate final PDF & save to Drive",
      primaryEnabled: false,
      primaryTitle: "This report version is already finalized and backed up.",
      showPreview: true,
      showDownloadLatest: pdfStored,
      showRetryDrive: false,
      showConfigureDrive: true,
      showStartUpdateReport: true,
      statusHeadline: "Report is up to date and backed up.",
      statusDetail: drive?.savedToDriveAt
        ? `Last backup ${new Date(drive.savedToDriveAt).toLocaleString()}${
            drive.driveFileName ? ` · ${drive.driveFileName}` : ""
          }${drive.snapshotVersion != null ? ` · version ${drive.snapshotVersion}` : ""}`
        : drive?.snapshotVersion != null
          ? `Version ${drive.snapshotVersion} is stored and backed up.`
          : null,
    };
  }

  if (backupFailed && pdfStored) {
    return {
      primaryLabel: "Generate final PDF & save to Drive",
      primaryEnabled: false,
      primaryTitle: "PDF is ready. Retry Google Drive backup without regenerating.",
      showPreview: true,
      showDownloadLatest: true,
      showRetryDrive: true,
      showConfigureDrive: true,
      showStartUpdateReport: false,
      statusHeadline: "PDF ready — Drive backup failed",
      statusDetail:
        "Download is available. Retry Drive backup uses the same stored PDF — it does not create a new version.",
    };
  }

  const primaryLabel = folderReady
    ? "Generate final PDF & save to Drive"
    : "Generate final PDF";

  if (!canGenerate) {
    return {
      primaryLabel,
      primaryEnabled: false,
      primaryTitle: readiness?.hardBlocked
        ? "Resolve the items listed above first"
        : readiness?.readyAfterAck && !readiness.allPendingAcked
          ? "Confirm the items listed above first"
          : readiness?.narrativeStale
            ? "Re-approve the narrative after the latest source changes"
            : "Report is not ready for a final PDF yet",
      showPreview: true,
      showDownloadLatest: pdfStored,
      showRetryDrive: false,
      showConfigureDrive: !folderReady,
      showStartUpdateReport: false,
      statusHeadline: readiness?.narrativeStale
        ? "Source data has changed. Review and approve updates to generate a new version."
        : "Final PDF is not ready yet",
      statusDetail: !folderReady
        ? "Google Drive backup not configured. You can still generate and download the PDF."
        : null,
    };
  }

  return {
    primaryLabel,
    primaryEnabled: true,
    primaryTitle: folderReady
      ? "Generate the final PDF, mark the report complete, and save it to the configured Google Drive folder"
      : "Generate and store the final PDF. Google Drive backup is not configured.",
    showPreview: true,
    showDownloadLatest: pdfStored,
    showRetryDrive: false,
    showConfigureDrive: !folderReady,
    showStartUpdateReport: false,
    statusHeadline: folderReady
      ? "Ready to generate the final PDF and save to Google Drive"
      : "Ready to generate the final PDF",
    statusDetail: !folderReady
      ? "Google Drive backup not configured. PDF download will still work."
      : pdfStored && status === "sent"
        ? "A final PDF is already stored. Generating again only creates a new version when report inputs changed."
        : null,
  };
}

export function driveBackupOutcomeMessage(opts: {
  folderConfigured: boolean;
  driveStatus:
    | "not_saved"
    | "saved_to_drive"
    | "already_saved"
    | "backup_failed"
    | "skipped"
    | string
    | null
    | undefined;
  driveBackupMessage?: string | null;
  version?: number | null;
}): string {
  const v =
    opts.version != null ? ` Version ${opts.version}.` : "";
  switch (opts.driveStatus) {
    case "saved_to_drive":
      return `PDF saved and backed up to Google Drive.${v}`;
    case "already_saved":
      return `Report is up to date and backed up.${v}`;
    case "backup_failed":
      return `PDF ready — Drive backup failed.${v} You can retry without regenerating.`;
    case "skipped":
      if (!opts.folderConfigured) {
        return `PDF ready. Google Drive backup not configured.${v}`;
      }
      return `PDF ready.${v}${
        opts.driveBackupMessage ? ` ${opts.driveBackupMessage}` : ""
      }`;
    default:
      return `PDF ready.${v}`;
  }
}
