"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Building2, Download, FileText, Mail } from "lucide-react";
import { Topbar } from "@/components/layout/topbar";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { GuidedReportChrome } from "@/components/buildings/guided-report-chrome";
import { GuidedStepNav } from "@/components/buildings/guided-step-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { usePendingAction } from "@/hooks/use-pending-action";
import {
  hrefForReportStep,
  type ReportStepId,
} from "@/lib/reports/guided-workflow";
import {
  isDraftReportStatus,
  isFinalizedReportStatus,
  suggestedReportingPeriod,
} from "@/lib/reports/report-entry";
import { idempotentHeaders, newIdempotencyKey } from "@/lib/ui/idempotency-key";
import {
  labelDriveBackupBlocker,
  labelDriveFolderStatus,
} from "@/lib/ui/drive-folder-labels";
import {
  driveBackupOutcomeMessage,
  resolveDownloadSaveUiState,
} from "@/lib/ui/download-save-state";
import { labelAssemblyStatus, labelNarrativeStatus, labelReportStatus } from "@/lib/ui/status-labels";
import { apiErrorMessage, toUserFacingError } from "@/lib/ui/user-facing-error";
import { toast } from "sonner";

/** Map finalization blocker copy to the guided step staff should open next. */
function stepForFinalizationBlocker(message: string): {
  stepId: ReportStepId;
  label: string;
} | null {
  const m = message.toLowerCase();
  if (m.includes("comparable") || m.includes("pricing set") || m.includes("miles") || m.includes("square footage")) {
    return { stepId: "comparables", label: "Confirm comparable data" };
  }
  if (m.includes("rent difference") || m.includes("conflict") || m.includes("same-building")) {
    return { stepId: "conflicts", label: "Resolve rent conflicts" };
  }
  if (m.includes("recommended rent") || m.includes("rent range")) {
    return { stepId: "pricing", label: "Set pricing recommendation" };
  }
  if (m.includes("narrative")) {
    return { stepId: "pricing", label: "Review and approve narrative" };
  }
  if (m.includes("weekly")) {
    return { stepId: "weekly", label: "Review weekly performance" };
  }
  if (m.includes("upload") || m.includes("source document")) {
    return { stepId: "upload", label: "Upload documents" };
  }
  if (m.includes("photo")) {
    return { stepId: "subject-photos", label: "Choose subject photos" };
  }
  return null;
}

/** Staff-facing labels for acknowledgeable finalization warnings. */
const ACK_WARNING_LABELS: Record<string, string> = {
  missing_weekly:
    "Weekly marketing figures for this period are missing — finalize without inventing them.",
  defer_pending_comps:
    "Leave remaining pending listings out of this report (they stay available to review later).",
  distant_comps:
    "Some approved comps are more than 10 miles away — include them in this final PDF anyway.",
  suspicious_sqft:
    "Some comps have unusual square footage — include them in this final PDF anyway.",
  multi_source_rent_gap:
    "Same-building sources differ on rent — proceed with the current selections.",
  placeholder_narrative:
    "Narrative still has placeholder wording — finalize with the current text.",
  photos_unavailable:
    "Some photographs could not be loaded — finalize without them.",
};

function labelAckWarningKey(key: string): string {
  return ACK_WARNING_LABELS[key] ?? `Confirm “${key.replace(/_/g, " ")}” before generating the final PDF.`;
}

type ReportOption = {
  id: string;
  title: string;
  period_start: string;
  period_end: string;
  status?: string;
  unit_type_id?: string;
};

type UnitTypeOption = { id: string; label: string; beds: number | null };

type DriveStatus = {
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
  inputsChangedSinceBackup?: boolean;
};

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* use the plain filename */
    }
  }
  const plain = /filename="([^"]+)"/i.exec(header);
  return plain?.[1] || fallback;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadBase64Pdf(base64: string, filename: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function downloadStoredPdf(reportId: string) {
  const res = await fetch(`/api/reports/${reportId}/pdf/download`);
  const json = await res.json();
  if (!res.ok || !json?.data?.signedUrl) {
    throw new Error(apiErrorMessage(json, "Could not download the report PDF"));
  }
  const a = document.createElement("a");
  a.href = json.data.signedUrl as string;
  a.download = `report-${reportId}.pdf`;
  a.target = "_blank";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function LivePdfReports({ propertyId }: { propertyId: string }) {
  return (
    <Suspense
      fallback={
        <div>
          <Topbar title="Weekly report" />
          <PageSkeleton rows={3} />
        </div>
      }
    >
      <LivePdfReportsInner propertyId={propertyId} />
    </Suspense>
  );
}

function LivePdfReportsInner({ propertyId }: { propertyId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlReportId = searchParams.get("reportId");
  const urlUnitTypeId = searchParams.get("unitTypeId");
  const urlStep = searchParams.get("step");
  const onDownloadStep = urlStep === "download" || urlStep === "preview";

  const [propertyName, setPropertyName] = useState("Property");
  const [reports, setReports] = useState<ReportOption[]>([]);
  const [unitTypes, setUnitTypes] = useState<UnitTypeOption[]>([]);
  /** Active report for PDF actions — always mirrors URL when present. */
  const reportId = urlReportId;
  const [showStartReport, setShowStartReport] = useState(false);
  /** Keys staff confirmed for acknowledgeable readiness warnings. */
  const [ackedWarningKeys, setAckedWarningKeys] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState<{
    assemblyStatus?: string;
    finalization?: {
      ok: boolean;
      blockers: string[];
      warnings: string[];
      acknowledgeableKeys?: string[];
      readyAfterAck?: boolean;
    };
    eligibleGroupedCount?: number;
    narrativeStatus?: string | null;
  } | null>(null);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusTick, setStatusTick] = useState(0);
  const [driveSaving, setDriveSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("");
  const [emailMessage, setEmailMessage] = useState("");
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const drivePollGen = useRef(0);
  const periodDefaults = suggestedReportingPeriod();
  const [createForm, setCreateForm] = useState({
    title: "",
    unitTypeId: "",
    periodStart: periodDefaults.start,
    periodEnd: periodDefaults.end,
    preparedBy: "",
  });
  const { pending, run } = usePendingAction();

  const drafts = useMemo(
    () => reports.filter((r) => isDraftReportStatus(r.status)),
    [reports],
  );
  const finalized = useMemo(
    () => reports.filter((r) => isFinalizedReportStatus(r.status)),
    [reports],
  );

  /** Hub = no URL report (or not on download/preview). Download UI only with explicit report + step. */
  const showHub = !reportId || !onDownloadStep;
  const showDownloadWorkspace = Boolean(reportId && onDownloadStep);

  function loadReports() {
    return Promise.all([
      fetch(`/api/properties/${propertyId}`).then((r) =>
        r.json().then((json) => ({ ok: r.ok, json })),
      ),
      fetch(`/api/properties/${propertyId}/reports`).then((r) =>
        r.json().then((json) => ({ ok: r.ok, json })),
      ),
      fetch(`/api/properties/${propertyId}/unit-types`).then((r) =>
        r.json().then((json) => ({ ok: r.ok, json })),
      ),
    ]).then(([propRes, repRes, utRes]) => {
      if (!propRes.ok) throw new Error(apiErrorMessage(propRes.json, "Could not load property"));
      if (!repRes.ok) throw new Error(apiErrorMessage(repRes.json, "Could not load reports"));
      setPropertyName(propRes.json.data?.property?.name ?? "Property");
      const list = (repRes.json.data?.reports ?? []) as ReportOption[];
      setReports(list);
      // Never silently select a report into local state — URL is the source of truth.
      const uts = (utRes.ok ? (utRes.json.data?.unitTypes ?? []) : []) as UnitTypeOption[];
      setUnitTypes(uts);
      setCreateForm((f) => ({
        ...f,
        unitTypeId: f.unitTypeId || urlUnitTypeId || uts[0]?.id || "",
        title:
          f.title ||
          `${propRes.json.data?.property?.name ?? "Property"} — ${uts[0]?.label ?? "Unit"} weekly`,
      }));
      setLoading(false);
      setError(null);
    });
  }

  useEffect(() => {
    let cancelled = false;
    loadReports().catch((e) => {
      if (!cancelled) {
        setError(toUserFacingError(e, "Could not load reports"));
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyId]);

  // Re-fetch unit types when opening the start-report form (staff often just
  // saved a unit type on the property page and come straight here). Also
  // refresh on tab focus — soft navigation can leave this page mounted with
  // a stale empty list after property setup.
  useEffect(() => {
    if (!showStartReport && reports.length > 0) return;
    let cancelled = false;

    function refreshUnitTypes() {
      fetch(`/api/properties/${propertyId}/unit-types`)
        .then((r) => r.json().then((json) => ({ ok: r.ok, json })))
        .then((res) => {
          if (cancelled || !res.ok) return;
          const uts = (res.json.data?.unitTypes ?? []) as UnitTypeOption[];
          setUnitTypes(uts);
          setCreateForm((f) => ({
            ...f,
            unitTypeId: f.unitTypeId || uts[0]?.id || "",
            title:
              f.title ||
              `${propertyName} — ${uts[0]?.label ?? "Unit"} weekly`,
          }));
        })
        .catch(() => {
          /* keep existing unitTypes; create button stays gated */
        });
    }

    refreshUnitTypes();

    function onFocus() {
      refreshUnitTypes();
    }
    function onVisibility() {
      if (document.visibilityState === "visible") refreshUnitTypes();
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [propertyId, showStartReport, reports.length, propertyName]);

  async function createReport() {
    await run(async () => {
      setMessage(null);
      const idempotencyKey = newIdempotencyKey();
      try {
        if (!createForm.unitTypeId) throw new Error("Select a unit type before creating a report");
        if (!createForm.title.trim()) throw new Error("Enter a report title");
        const res = await fetch(`/api/properties/${propertyId}/reports`, {
          method: "POST",
          headers: idempotentHeaders(idempotencyKey, {
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({
            unitTypeId: createForm.unitTypeId,
            title: createForm.title.trim(),
            periodStart: createForm.periodStart,
            periodEnd: createForm.periodEnd,
            preparedBy: createForm.preparedBy.trim() || null,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(apiErrorMessage(json, "Could not create report"));
        }
        const created = json.data.report as ReportOption & { unit_type_id?: string };
        toast.success("Report created — opening guided upload");
        setReports((prev) => [created, ...prev]);
        setShowStartReport(false);
        // Enter guided Step 1 immediately — never stay on legacy PDF download UI.
        router.replace(
          hrefForReportStep({
            propertyId,
            stepId: "upload",
            reportRunId: created.id,
            unitTypeId: createForm.unitTypeId || created.unit_type_id || null,
          }),
        );
      } catch (e) {
        const msg = toUserFacingError(e, "Could not create report");
        setMessage(msg);
        toast.error(msg);
      }
    });
  }

  function openGuidedReport(report: ReportOption, step: "upload" | "download" = "upload") {
    router.push(
      hrefForReportStep({
        propertyId,
        stepId: step,
        reportRunId: report.id,
        unitTypeId: report.unit_type_id || urlUnitTypeId || createForm.unitTypeId || null,
      }),
    );
  }

  // Bare ?reportId= without step must not open download UI — send staff into guided Step 1.
  useEffect(() => {
    if (!urlReportId || urlStep) return;
    const match = reports.find((r) => r.id === urlReportId);
    router.replace(
      hrefForReportStep({
        propertyId,
        stepId: "upload",
        reportRunId: urlReportId,
        unitTypeId: match?.unit_type_id || urlUnitTypeId || createForm.unitTypeId || null,
      }),
    );
  }, [
    urlReportId,
    urlStep,
    reports,
    propertyId,
    urlUnitTypeId,
    createForm.unitTypeId,
    router,
  ]);

  useEffect(() => {
    if (!reportId || !showDownloadWorkspace) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setStatusLoading(true);
      setStatusError(null);
    });
    Promise.all([
      fetch(`/api/reports/${reportId}/pdf`).then((r) =>
        r.json().then((json) => ({ ok: r.ok, json })),
      ),
      fetch(`/api/reports/${reportId}/drive`).then((r) =>
        r.json().then((json) => ({ ok: r.ok, json })),
      ),
    ])
      .then(([pdfRes, driveRes]) => {
        if (cancelled) return;
        if (!pdfRes.ok) throw new Error(apiErrorMessage(pdfRes.json, "Could not load PDF status"));
        setStatus(pdfRes.json.data);
        if (driveRes.ok) setDrive(driveRes.json.data.drive as DriveStatus);
        setStatusError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        const msg = toUserFacingError(e, "Could not load PDF status");
        setStatusError(msg);
        setMessage(msg);
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reportId, statusTick, showDownloadWorkspace]);

  // Auto-refresh readiness when staff return after uploading/replacing sources.
  useEffect(() => {
    if (!showDownloadWorkspace || !reportId) return;
    function refresh() {
      if (document.visibilityState === "visible") {
        setStatusTick((n) => n + 1);
      }
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [showDownloadWorkspace, reportId]);

  async function refreshDrive(expectedGen?: number) {
    if (!reportId) return null;
    const res = await fetch(`/api/reports/${reportId}/drive`);
    const json = await res.json();
    if (!res.ok || !json.ok) return null;
    if (expectedGen != null && expectedGen !== drivePollGen.current) return null;
    const next = json.data.drive as DriveStatus;
    setDrive((prev) => {
      // Never let a stale "in progress" response overwrite a confirmed Drive save.
      if (
        prev?.reportStatus === "saved_to_drive" &&
        next.reportStatus !== "saved_to_drive" &&
        !driveSaving
      ) {
        return prev;
      }
      return next;
    });
    return next;
  }

  async function pollDriveUntilSettled() {
    const gen = ++drivePollGen.current;
    setDriveSaving(true);
    try {
      for (let i = 0; i < 12; i++) {
        const next = await refreshDrive(gen);
        if (!next || gen !== drivePollGen.current) return next;
        if (next.reportStatus === "saved_to_drive" || next.driveBackupError) {
          return next;
        }
        if (next.reportStatus === "sent" && next.canBackup) {
          // Completed but backup still pending — keep showing saving.
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      return await refreshDrive(gen);
    } finally {
      if (gen === drivePollGen.current) setDriveSaving(false);
    }
  }

  async function generateDraft() {
    if (!reportId) return;
    await run(async () => {
      setMessage(null);
      const idempotencyKey = newIdempotencyKey();
      try {
        const res = await fetch(`/api/reports/${reportId}/pdf`, {
          method: "POST",
          headers: idempotentHeaders(idempotencyKey, {
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({ mode: "draft", store: false }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(apiErrorMessage(json, "Could not generate draft PDF"));
        downloadBase64Pdf(json.data.pdfBase64, json.data.filename);
        setMessage(
          json.data.finalization?.ok
            ? `Draft PDF downloaded (${json.data.pageCount} pages). Ready to finalize.`
            : `Draft PDF downloaded (${json.data.pageCount} pages). Finalization still blocked — resolve blockers below.`,
        );
        setStatus((s) => ({
          ...s,
          finalization: json.data.finalization,
        }));
      } catch (e) {
        setMessage(toUserFacingError(e, "Could not generate draft PDF"));
      }
    });
  }

  async function generateFinalAndSave() {
    if (!reportId) return;
    await run(async () => {
      setMessage(null);
      const folderReady = Boolean(drive?.propertyFolderAssigned);
      const idempotencyKey = newIdempotencyKey();
      try {
        // Lock snapshot (idempotent when inputs unchanged).
        const snapRes = await fetch(`/api/reports/${reportId}/snapshot`, {
          method: "POST",
          headers: idempotentHeaders(newIdempotencyKey()),
        });
        const snapJson = await snapRes.json();
        if (!snapRes.ok) {
          throw new Error(
            apiErrorMessage(
              snapJson,
              "Approve the narrative, then generate the final PDF.",
            ),
          );
        }

        setMessage(
          folderReady
            ? "Generating final PDF and saving to Google Drive…"
            : "Generating final PDF…",
        );

        const res = await fetch(`/api/reports/${reportId}/pdf/finalize`, {
          method: "POST",
          headers: {
            ...idempotentHeaders(idempotencyKey),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            forceRegenerate: true,
            acknowledgedWarningKeys: Object.entries(ackedWarningKeys)
              .filter(([, on]) => on)
              .map(([key]) => key),
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          const blockers = json?.error?.details?.blockers;
          const blockerText =
            Array.isArray(blockers) && blockers.length > 0
              ? blockers.map((b: string) => toUserFacingError(b, b)).join(" ")
              : null;
          throw new Error(
            blockerText || apiErrorMessage(json, "Could not generate the final PDF"),
          );
        }

        const version = json.data?.version as number | undefined;
        let driveStatus =
          (json.data?.driveStatus as string | undefined) ?? "not_saved";
        let driveBackupMessage =
          (json.data?.driveBackupMessage as string | undefined) ?? null;

        // Complete the report so automatic Drive backup can run (sent → backup).
        let currentStatus = drive?.reportStatus ?? null;
        if (currentStatus === "in_progress") {
          await transitionTo("waiting_on_review");
          currentStatus = "waiting_on_review";
        }
        if (currentStatus === "waiting_on_review") {
          const transitionJson = await transitionTo("sent");
          currentStatus = "sent";
          const auto = transitionJson.data?.driveBackup as
            | { attempted: false; reason?: string }
            | { attempted: true; ok: true; status?: string; driveFileName?: string }
            | { attempted: true; ok: false; message?: string }
            | null
            | undefined;
          if (auto?.attempted && auto.ok) {
            driveStatus =
              auto.status === "already_saved" ? "already_saved" : "saved_to_drive";
          } else if (auto?.attempted && !auto.ok) {
            driveStatus = "backup_failed";
            driveBackupMessage =
              "message" in auto ? (auto.message ?? null) : null;
          } else if (auto && !auto.attempted) {
            driveStatus = "skipped";
            driveBackupMessage = auto.reason ?? null;
          }
        } else if (
          currentStatus === "sent" &&
          folderReady &&
          driveStatus !== "saved_to_drive" &&
          driveStatus !== "already_saved"
        ) {
          setDriveSaving(true);
          const driveRes = await fetch(`/api/reports/${reportId}/drive`, {
            method: "POST",
            headers: idempotentHeaders(newIdempotencyKey()),
          });
          const driveJson = await driveRes.json();
          if (driveRes.ok && driveJson.ok) {
            const backup = driveJson.data?.backup;
            driveStatus =
              backup?.status === "already_saved" ? "already_saved" : "saved_to_drive";
          } else {
            driveStatus = "backup_failed";
            driveBackupMessage = apiErrorMessage(
              driveJson,
              "Could not save PDF to Google Drive",
            );
          }
        }

        if (folderReady && driveStatus !== "backup_failed") {
          setDriveSaving(true);
          const settled = await pollDriveUntilSettled();
          if (settled?.reportStatus === "saved_to_drive") {
            driveStatus = "saved_to_drive";
          } else if (settled?.driveBackupError) {
            driveStatus = "backup_failed";
            driveBackupMessage = settled.driveBackupError;
          }
        } else {
          setDriveSaving(false);
          await refreshDrive();
        }

        const outcome = driveBackupOutcomeMessage({
          folderConfigured: folderReady,
          driveStatus,
          driveBackupMessage,
          version,
        });
        setMessage(outcome);

        if (driveStatus === "backup_failed") {
          toast.success("Final PDF ready");
          toast.error(
            toUserFacingError(
              driveBackupMessage,
              "PDF ready — Drive backup failed. You can retry without regenerating.",
            ),
          );
        } else if (
          driveStatus === "saved_to_drive" ||
          driveStatus === "already_saved"
        ) {
          toast.success("PDF saved and backed up to Google Drive.");
        } else if (!folderReady) {
          toast.success("Final PDF ready");
          toast.message("Google Drive backup not configured.");
        } else {
          toast.success("Final PDF ready");
        }

        try {
          if (json.data.pdfBase64 && json.data.filename) {
            downloadBase64Pdf(json.data.pdfBase64, json.data.filename);
          } else {
            await downloadStoredPdf(reportId);
          }
        } catch (downloadErr) {
          toast.error(
            toUserFacingError(
              downloadErr,
              "PDF was stored, but download did not start. Use Download latest PDF.",
            ),
          );
        }

        setStatusTick((n) => n + 1);
      } catch (e) {
        setDriveSaving(false);
        const msg = toUserFacingError(e, "Could not generate the final PDF");
        setMessage(msg);
        toast.error(msg);
      }
    });
  }

  async function downloadFinalPdf() {
    if (!reportId) return;
    await run(async () => {
      setMessage(null);
      try {
        await downloadStoredPdf(reportId);
        setMessage("Final PDF download started.");
        toast.success("Download started");
      } catch (e) {
        const msg = toUserFacingError(e, "Could not download the report PDF");
        setMessage(msg);
        toast.error(msg);
      }
    });
  }

  async function downloadWord() {
    if (!reportId) return;
    await run(async () => {
      setMessage(null);
      try {
        const res = await fetch(`/api/reports/${reportId}/docx`);
        if (!res.ok) {
          const json = await res.json().catch(() => null);
          throw new Error(apiErrorMessage(json, "Could not download the Word report"));
        }
        const blob = await res.blob();
        const filename = filenameFromDisposition(
          res.headers.get("Content-Disposition"),
          "Pricing-report.docx",
        );
        downloadBlob(blob, filename);
        setMessage("Word download started.");
        toast.success("Word download started");
      } catch (e) {
        const msg = toUserFacingError(e, "Could not download the Word report");
        setMessage(msg);
        toast.error(msg);
      }
    });
  }

  function openEmailDialog() {
    const report = reports.find((item) => item.id === reportId);
    setEmailTo("");
    setEmailSubject(report?.title?.trim() || "Pricing report");
    setEmailMessage(
      "Please find the attached pricing report. Let us know if you have any questions.",
    );
    setEmailNotice(null);
    setEmailOpen(true);
  }

  async function sendReportEmail() {
    if (!reportId) return;
    const recipients = emailTo
      .split(/[,;\n]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (!recipients.length) {
      const msg = "Enter at least one email address.";
      setEmailNotice(msg);
      toast.error(msg);
      return;
    }
    if (!emailSubject.trim() || !emailMessage.trim()) {
      const msg = "Enter a subject and a message.";
      setEmailNotice(msg);
      toast.error(msg);
      return;
    }
    await run(async () => {
      setEmailNotice(null);
      try {
        const res = await fetch(`/api/reports/${reportId}/email`, {
          method: "POST",
          headers: idempotentHeaders(newIdempotencyKey(), {
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({
            to: recipients,
            subject: emailSubject.trim(),
            message: emailMessage.trim(),
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(apiErrorMessage(json, "Could not email the report"));
        }
        const delivered = json.data?.delivered === true && json.data?.status === "sent";
        const notice =
          typeof json.data?.message === "string" && json.data.message.trim()
            ? json.data.message.trim()
            : delivered
              ? "Report emailed."
              : "The report email was not sent.";
        setEmailNotice(notice);
        setMessage(notice);
        if (delivered) {
          toast.success("Report emailed.");
          setEmailOpen(false);
          return;
        }
        if (json.data?.status === "blocked") toast.message(notice);
        else toast.error(notice);
      } catch (e) {
        const msg = toUserFacingError(e, "Could not email the report");
        setEmailNotice(msg);
        setMessage(msg);
        toast.error(msg);
      }
    });
  }

  async function transitionTo(toStatus: string) {
    const res = await fetch(`/api/reports/${reportId}/transition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toStatus }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      throw new Error(apiErrorMessage(json, "Could not update report status"));
    }
    return json;
  }

  async function saveToDrive() {
    if (!reportId) return;
    await run(async () => {
      setMessage(null);
      setDriveSaving(true);
      try {
        const res = await fetch(`/api/reports/${reportId}/drive`, {
          method: "POST",
          headers: idempotentHeaders(newIdempotencyKey()),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) {
          throw new Error(apiErrorMessage(json, "Could not save PDF to Google Drive"));
        }
        const backup = json.data.backup;
        const settled = await pollDriveUntilSettled();
        const outcome = driveBackupOutcomeMessage({
          folderConfigured: true,
          driveStatus:
            backup.status === "already_saved" || backup.replayed
              ? "already_saved"
              : "saved_to_drive",
          version: settled?.snapshotVersion ?? backup.version,
        });
        setMessage(
          backup.driveFileName
            ? `${outcome} ${backup.driveFileName}`
            : outcome,
        );
        toast.success(
          backup.status === "already_saved" || backup.replayed
            ? "Report is up to date and backed up."
            : "PDF saved and backed up to Google Drive.",
        );
        setStatusTick((n) => n + 1);
      } catch (e) {
        const msg = toUserFacingError(e, "Could not save PDF to Google Drive");
        setMessage(`PDF ready — Drive backup failed. ${msg}`);
        toast.error(msg);
        setDriveSaving(false);
        await refreshDrive();
      }
    });
  }

  if (error) {
    return (
      <div>
        <Topbar title="Reports" />
        <div className="px-6 py-5">
          <EmptyState
            icon={Building2}
            title="Could not load reports"
            description={error}
            actionLabel="Retry"
            onAction={() => router.refresh()}
          />
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div>
        <Topbar title="Weekly report" subtitle={propertyName} />
        <div className="px-6 py-5">
          <PageSkeleton rows={3} />
          <p className="mt-2 text-sm text-ink-muted">Loading report workspace…</p>
        </div>
      </div>
    );
  }

  const startReportForm = (
    <Card className="mb-5" id="start-report-form">
      <CardHeader>
        <CardTitle>
          {reports.length === 0 ? "Start your first weekly report" : "Start another report"}
        </CardTitle>
        <CardDescription>
          Choose the unit type and reporting period, then create the report to open guided upload.
          Suggested dates are a starting point — change them for a historical week.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2 space-y-1">
          <Label htmlFor="report-title">Title</Label>
          <Input
            id="report-title"
            value={createForm.title}
            onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
            placeholder="Property — 1BR weekly"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-unit-type">Unit type</Label>
          <select
            id="report-unit-type"
            className="h-10 w-full cursor-pointer rounded-md border border-border bg-white px-3 text-sm"
            value={createForm.unitTypeId}
            onChange={(e) => setCreateForm((f) => ({ ...f, unitTypeId: e.target.value }))}
          >
            {unitTypes.length === 0 ? (
              <option value="">Add a unit type on the property first</option>
            ) : (
              unitTypes.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                  {u.beds != null ? ` (${u.beds} bed)` : ""}
                </option>
              ))
            )}
          </select>
          {unitTypes.length === 0 ? (
            <div className="space-y-1 text-xs text-amber-900">
              <p>
                Add a unit type on the property page before starting a report.{" "}
                <a className="font-medium underline" href={`/buildings/${propertyId}`}>
                  Open property setup
                </a>
              </p>
              <button
                type="button"
                className="font-medium text-navy underline underline-offset-2"
                onClick={() => {
                  void fetch(`/api/properties/${propertyId}/unit-types`)
                    .then((r) => r.json().then((json) => ({ ok: r.ok, json })))
                    .then((res) => {
                      if (!res.ok) {
                        toast.error("Could not refresh unit types");
                        return;
                      }
                      const uts = (res.json.data?.unitTypes ?? []) as UnitTypeOption[];
                      setUnitTypes(uts);
                      if (uts[0]?.id) {
                        setCreateForm((f) => ({
                          ...f,
                          unitTypeId: uts[0]!.id,
                          title:
                            f.title.includes("Unit weekly") || !f.title.trim()
                              ? `${propertyName} — ${uts[0]!.label} weekly`
                              : f.title,
                        }));
                        toast.success(`Found ${uts.length} unit type${uts.length === 1 ? "" : "s"}`);
                      } else {
                        toast.message("No unit types saved yet — add one on property setup");
                      }
                    });
                }}
              >
                I already saved a unit type — refresh list
              </button>
            </div>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-prepared-by">Prepared by (optional)</Label>
          <Input
            id="report-prepared-by"
            value={createForm.preparedBy}
            onChange={(e) => setCreateForm((f) => ({ ...f, preparedBy: e.target.value }))}
            placeholder="Agent name"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-period-start">Period start</Label>
          <Input
            id="report-period-start"
            type="date"
            value={createForm.periodStart}
            onChange={(e) => setCreateForm((f) => ({ ...f, periodStart: e.target.value }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="report-period-end">Period end</Label>
          <Input
            id="report-period-end"
            type="date"
            value={createForm.periodEnd}
            onChange={(e) => setCreateForm((f) => ({ ...f, periodEnd: e.target.value }))}
          />
        </div>
        <p className="md:col-span-2 text-xs text-ink-muted">
          Selected period: {createForm.periodStart || "—"} → {createForm.periodEnd || "—"}. These
          dates are saved on the report and used for weekly performance and the PDF.
        </p>
        <div className="md:col-span-2 flex flex-wrap gap-2">
          <Button
            variant="gold"
            pending={pending}
            disabled={
              !createForm.unitTypeId ||
              !createForm.title.trim() ||
              !createForm.periodStart ||
              !createForm.periodEnd
            }
            onClick={() => void createReport()}
          >
            Create report and open Step 1
          </Button>
          {reports.length > 0 && showStartReport ? (
            <Button variant="ghost" onClick={() => setShowStartReport(false)}>
              Cancel
            </Button>
          ) : null}
        </div>
        {message ? (
          <p className="md:col-span-2 text-sm text-rose-700" role="alert">
            {message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );

  return (
    <div>
      <Topbar
        title={showDownloadWorkspace ? "Download and save" : "Weekly report"}
        subtitle={propertyName}
      />
      <div className="px-6 py-5">
        <Breadcrumbs
          items={[
            { label: "Portfolio", href: "/" },
            { label: "Buildings", href: "/buildings" },
            { label: propertyName, href: `/buildings/${propertyId}` },
            { label: "Reports" },
          ]}
        />

        {showDownloadWorkspace ? (
          <GuidedReportChrome propertyId={propertyId} defaultStep="download" />
        ) : null}

        {showHub ? (
          <div className="space-y-5">
            <div className="rounded-lg border border-border bg-white p-4 shadow-sm">
              <h2 className="text-base font-semibold text-navy">Report workspace</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Start a new weekly report or continue an in-progress draft. Final PDF tools appear
                only on the Download step after you work through the guided journey.
              </p>
            </div>

            {drafts.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Continue a draft</CardTitle>
                  <CardDescription>
                    Choose the exact report to resume — drafts are never switched automatically.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {drafts.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                    >
                      <div>
                        <div className="font-medium text-navy">{r.title}</div>
                        <div className="text-xs text-ink-muted">
                          {r.period_start} → {r.period_end} · {labelReportStatus(r.status ?? "in_progress")}
                        </div>
                      </div>
                      <Button size="sm" variant="gold" onClick={() => openGuidedReport(r, "upload")}>
                        Continue report
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            {finalized.length > 0 ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Completed reports</CardTitle>
                  <CardDescription>View download and Drive options for finished runs.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {finalized.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"
                    >
                      <div>
                        <div className="font-medium text-navy">{r.title}</div>
                        <div className="text-xs text-ink-muted">
                          {r.period_start} → {r.period_end} · {labelReportStatus(r.status ?? "sent")}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openGuidedReport(r, "download")}
                      >
                        Open download
                      </Button>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            {/* Create form: always for first report; otherwise only when staff expands it. */}
            {(reports.length === 0 || showStartReport) && startReportForm}

            {!showStartReport && reports.length > 0 ? (
              <Button
                variant="outline"
                onClick={() => {
                  setShowStartReport(true);
                  queueMicrotask(() => {
                    document.getElementById("start-report-form")?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  });
                }}
              >
                Start another report
              </Button>
            ) : null}
          </div>
        ) : null}

        {showDownloadWorkspace ? (
          <div className="space-y-5">
            {reportId ? (
              <GuidedStepNav
                propertyId={propertyId}
                reportRunId={reportId}
                unitTypeId={urlUnitTypeId}
                activeStep={urlStep === "preview" ? "preview" : "download"}
                continueLabel={
                  urlStep === "preview" ? "Continue to download" : "Return to property"
                }
              />
            ) : null}
            <Card>
              <CardHeader>
                <div>
                  <CardTitle>Download and save</CardTitle>
                  <CardDescription>
                    Generate the final PDF when ready. If a Google Drive folder is set up, backup
                    runs automatically.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="report">Selected report</Label>
                  <select
                    id="report"
                    className="h-10 w-full max-w-xl cursor-pointer rounded-md border border-border bg-white px-3 text-sm"
                    value={reportId ?? ""}
                    onChange={(e) => {
                      const next = reports.find((r) => r.id === e.target.value);
                      if (!next) return;
                      setAckedWarningKeys({});
                      openGuidedReport(next, "download");
                    }}
                  >
                    {reports.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.title} ({r.period_start} → {r.period_end})
                      </option>
                    ))}
                  </select>
                </div>

                {(() => {
                  const pendingAckKeys = status?.finalization?.acknowledgeableKeys ?? [];
                  const allPendingAcked =
                    pendingAckKeys.length === 0 ||
                    pendingAckKeys.every((key) => ackedWarningKeys[key]);
                  const blockers = status?.finalization?.blockers ?? [];
                  const hardBlocked = blockers.length > 0;
                  const narrativeStale =
                    status?.narrativeStatus === "stale" ||
                    Boolean(
                      status?.finalization?.blockers?.some((b) =>
                        /stale|changed after/i.test(b),
                      ),
                    );
                  const ui = resolveDownloadSaveUiState({
                    readiness: status
                      ? {
                          finalizationOk: Boolean(status.finalization?.ok),
                          readyAfterAck: Boolean(status.finalization?.readyAfterAck),
                          allPendingAcked,
                          hardBlocked,
                          narrativeStatus: status.narrativeStatus,
                          narrativeStale,
                          eligibleGroupedCount: status.eligibleGroupedCount,
                          assemblyStatus: status.assemblyStatus,
                        }
                      : null,
                    drive,
                  });
                  const waitingOnAck =
                    !ui.primaryEnabled &&
                    !hardBlocked &&
                    Boolean(status?.finalization?.readyAfterAck) &&
                    pendingAckKeys.length > 0 &&
                    !allPendingAcked;

                  return (
                    <>
                {statusLoading && !status ? (
                  <div className="rounded-lg border border-border bg-surface-muted/50 p-3 text-sm text-ink-muted" aria-live="polite">
                    Checking whether this report is ready…
                  </div>
                ) : statusError && !status ? (
                  <div
                    className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900"
                    role="alert"
                  >
                    <p className="font-medium">Could not check readiness</p>
                    <p className="mt-1 text-rose-800">{statusError}</p>
                    <Button
                      className="mt-2"
                      size="sm"
                      variant="outline"
                      pending={statusLoading}
                      onClick={() => setStatusTick((n) => n + 1)}
                    >
                      Retry status check
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3" aria-live="polite">
                    <div className="rounded-lg border border-border bg-surface-muted/50 p-3 text-sm space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-navy">{ui.statusHeadline}</span>
                        <Badge
                          variant={
                            drive?.reportStatus === "saved_to_drive" &&
                            !drive.inputsChangedSinceBackup
                              ? "success"
                              : ui.primaryEnabled
                                ? "success"
                                : "warning"
                          }
                        >
                          {drive?.reportStatus
                            ? labelReportStatus(drive.reportStatus)
                            : "Checking"}
                        </Badge>
                      </div>
                      <div className="space-y-1 text-ink-muted">
                        <div>
                          Report data:{" "}
                          {status?.assemblyStatus
                            ? labelAssemblyStatus(status.assemblyStatus)
                            : "—"}
                        </div>
                        <div>
                          Approved buildings: {status?.eligibleGroupedCount ?? "—"}
                        </div>
                        <div>
                          Narrative:{" "}
                          {status?.narrativeStatus
                            ? labelNarrativeStatus(status.narrativeStatus)
                            : "Not started"}
                        </div>
                        <div>
                          Finalized version:{" "}
                          {drive?.snapshotVersion != null
                            ? `v${drive.snapshotVersion}`
                            : "—"}
                          {drive?.finalPdfStored ? " · PDF stored" : ""}
                        </div>
                        <div>
                          Google Drive:{" "}
                          {labelDriveFolderStatus(
                            Boolean(drive?.propertyFolderAssigned),
                            drive?.propertyFolderName ?? null,
                          )}
                        </div>
                        {drive?.savedToDriveAt ? (
                          <div>
                            Last successful backup:{" "}
                            {new Date(drive.savedToDriveAt).toLocaleString()}
                            {drive.driveFileName ? ` · ${drive.driveFileName}` : ""}
                          </div>
                        ) : null}
                        {ui.statusDetail ? <div>{ui.statusDetail}</div> : null}
                      </div>
                      {drive?.driveWebViewLink ? (
                        <a
                          href={drive.driveWebViewLink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-sm text-navy underline-offset-2 hover:underline"
                        >
                          Open in Google Drive
                        </a>
                      ) : null}
                    </div>

                    {hardBlocked ? (
                      <div
                        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
                        role="alert"
                      >
                        <div className="flex items-start gap-2">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />
                          <div className="min-w-0 space-y-2">
                            <p className="font-semibold">
                              Finish these items before generating the final PDF
                            </p>
                            <ul className="space-y-2">
                              {blockers.map((b) => {
                                const text = toUserFacingError(b, b);
                                const step = stepForFinalizationBlocker(b);
                                const href = step
                                  ? hrefForReportStep({
                                      propertyId,
                                      stepId: step.stepId,
                                      reportRunId: reportId,
                                      unitTypeId: urlUnitTypeId,
                                    })
                                  : null;
                                return (
                                  <li
                                    key={b}
                                    className="rounded-md border border-amber-200 bg-white/70 px-3 py-2"
                                  >
                                    <p className="font-medium text-amber-950">{text}</p>
                                    {href && step ? (
                                      <Link
                                        href={href}
                                        className="mt-1 inline-block text-sm font-medium text-navy underline-offset-2 hover:underline"
                                      >
                                        Go to {step.label} →
                                      </Link>
                                    ) : null}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    {pendingAckKeys.length > 0 ? (
                      <div
                        className={`rounded-lg border p-3 text-sm ${
                          waitingOnAck
                            ? "border-amber-300 bg-amber-50 text-amber-950"
                            : "border-border bg-white text-ink"
                        }`}
                        role={waitingOnAck ? "alert" : undefined}
                      >
                        <p className="font-semibold mb-2">
                          Confirm each item below to unlock the final PDF
                        </p>
                        {pendingAckKeys.map((key) => (
                          <label key={key} className="flex items-start gap-2 mb-2 last:mb-0">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={Boolean(ackedWarningKeys[key])}
                              onChange={(e) =>
                                setAckedWarningKeys((prev) => ({
                                  ...prev,
                                  [key]: e.target.checked,
                                }))
                              }
                            />
                            <span>{labelAckWarningKey(key)}</span>
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}

                {driveSaving ? (
                  <div
                    className="rounded-lg border border-border bg-surface-muted/50 p-3 text-sm"
                    aria-live="polite"
                  >
                    PDF generated. Saving to Google Drive…
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="gold"
                    onClick={() => void generateFinalAndSave()}
                    pending={pending || driveSaving}
                    disabled={!reportId || !ui.primaryEnabled}
                    title={ui.primaryTitle}
                  >
                    <Download className="h-4 w-4" />
                    {ui.primaryLabel}
                  </Button>
                  {ui.showPreview ? (
                    <Button
                      variant="outline"
                      onClick={() => void generateDraft()}
                      pending={pending}
                      disabled={!reportId}
                    >
                      Preview PDF
                    </Button>
                  ) : null}
                  {ui.showDownloadLatest ? (
                    <Button
                      variant="outline"
                      onClick={() => void downloadFinalPdf()}
                      pending={pending}
                      disabled={!reportId}
                    >
                      Download latest PDF
                    </Button>
                  ) : null}
                  {ui.showDownloadLatest ? (
                    <Button
                      variant="outline"
                      onClick={() => void downloadWord()}
                      pending={pending}
                      disabled={!reportId}
                    >
                      <FileText className="h-4 w-4" />
                      Download Word
                    </Button>
                  ) : null}
                  {ui.showDownloadLatest ? (
                    <Button
                      variant="outline"
                      onClick={openEmailDialog}
                      pending={pending}
                      disabled={!reportId}
                    >
                      <Mail className="h-4 w-4" />
                      Email Report
                    </Button>
                  ) : null}
                  {ui.showRetryDrive ? (
                    <Button
                      variant="outline"
                      onClick={() => void saveToDrive()}
                      pending={pending || driveSaving}
                      disabled={!reportId}
                    >
                      Retry Drive backup
                    </Button>
                  ) : null}
                  {ui.showStartUpdateReport ? (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setShowStartReport(true);
                        toast.message(
                          "Create an update report to review new source data and generate the next PDF version.",
                        );
                      }}
                    >
                      Start update report
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      router.push(`/buildings/${propertyId}#property-drive-folder`)
                    }
                  >
                    {drive?.propertyFolderAssigned
                      ? "Drive folder settings"
                      : "Configure Google Drive backup"}
                  </Button>
                </div>
                {message ? (
                  <p className="text-xs text-ink-muted" role="status">
                    {message}
                  </p>
                ) : null}
                <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Email report</DialogTitle>
                      <DialogDescription>
                        Sends the stored PDF from the connected workspace mailbox
                        (dev@pklmanagement.com). Delivery is confirmed only after the message is accepted.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <Label htmlFor="email-to">To</Label>
                        <Input
                          id="email-to"
                          value={emailTo}
                          onChange={(e) => setEmailTo(e.target.value)}
                          placeholder="name@company.com, another@company.com"
                          autoComplete="off"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="email-subject">Subject</Label>
                        <Input
                          id="email-subject"
                          value={emailSubject}
                          onChange={(e) => setEmailSubject(e.target.value)}
                          maxLength={200}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="email-message">Message</Label>
                        <Textarea
                          id="email-message"
                          value={emailMessage}
                          onChange={(e) => setEmailMessage(e.target.value)}
                          rows={5}
                          maxLength={8000}
                        />
                      </div>
                      {emailNotice ? (
                        <p className="text-sm text-ink-muted" role="status">
                          {emailNotice}
                        </p>
                      ) : null}
                    </div>
                    <DialogFooter>
                      <Button
                        variant="outline"
                        onClick={() => setEmailOpen(false)}
                        disabled={pending}
                      >
                        Cancel
                      </Button>
                      <Button variant="gold" pending={pending} onClick={() => void sendReportEmail()}>
                        Send
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
                {drive?.driveBackupError && ui.showRetryDrive ? (
                  <p className="text-sm text-rose-800" role="status">
                    {toUserFacingError(
                      drive.driveBackupError,
                      "PDF ready — Drive backup failed. Retry uses the same stored PDF.",
                    )}
                  </p>
                ) : null}
                {drive?.blockers.length &&
                drive.reportStatus !== "saved_to_drive" &&
                !ui.showRetryDrive ? (
                  <ul className="list-disc pl-5 text-xs text-ink-muted">
                    {drive.blockers.map((b) => (
                      <li key={b}>{labelDriveBackupBlocker(b)}</li>
                    ))}
                  </ul>
                ) : null}
                    </>
                  );
                })()}
              </CardContent>
            </Card>

          </div>
        ) : null}
      </div>
    </div>
  );
}
