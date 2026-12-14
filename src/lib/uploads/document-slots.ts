import type { UploadableSourceType } from "@/lib/extraction/source-types";

/**
 * Weekly upload pack — five staff-facing slots matching the client sample.
 * MLS is one slot; dialect (RI vs CT) is chosen by dropdown or auto-detect.
 */
export type DocumentSlotId =
  | "rentometer"
  | "hellodata"
  | "mls"
  | "zillow"
  | "apartments";

export type DocumentSlotDef = {
  id: DocumentSlotId;
  label: string;
  description: string;
  /** Concrete API source types this slot covers. */
  sourceTypes: UploadableSourceType[];
  /** File input accept attribute. */
  accept: string;
  /** Default when format cannot be inferred. */
  defaultSourceType: UploadableSourceType;
};

export const DOCUMENT_SLOTS: DocumentSlotDef[] = [
  {
    id: "rentometer",
    label: "Rentometer",
    description: "PDF export (CSV/Excel also accepted)",
    sourceTypes: ["rentometer_csv", "rentometer_xlsx", "rentometer_pdf"],
    accept: ".csv,.xlsx,.xls,.pdf",
    defaultSourceType: "rentometer_pdf",
  },
  {
    id: "hellodata",
    label: "HelloData",
    description: "PDF export",
    sourceTypes: ["hellodata_pdf"],
    accept: ".pdf",
    defaultSourceType: "hellodata_pdf",
  },
  {
    id: "mls",
    label: "MLS",
    description: "PDF export — MLS for this property’s state",
    sourceTypes: ["mls_ri_pdf", "mls_ct_pdf"],
    accept: ".pdf",
    defaultSourceType: "mls_ri_pdf",
  },
  {
    id: "zillow",
    label: "Zillow Rental Manager",
    description: "Excel export",
    sourceTypes: ["zillow_xlsx"],
    accept: ".xlsx,.xls",
    defaultSourceType: "zillow_xlsx",
  },
  {
    id: "apartments",
    label: "Apartments.com",
    description: "Excel export",
    sourceTypes: ["apartments_xlsx"],
    accept: ".xlsx,.xls",
    defaultSourceType: "apartments_xlsx",
  },
];

export const MLS_DIALECT_OPTIONS: Array<{
  value: "mls_ri_pdf" | "mls_ct_pdf";
  label: string;
  /** US state codes this dialect belongs to (one MLS per property by state). */
  states: string[];
}> = [
  { value: "mls_ri_pdf", label: "RI State-Wide MLS", states: ["RI"] },
  { value: "mls_ct_pdf", label: "CT connectMLS", states: ["CT"] },
];

/** MLS dialects allowed for a property state — one MLS per property by state. */
export function mlsDialectOptionsForState(
  state: string | null | undefined,
): typeof MLS_DIALECT_OPTIONS {
  const normalized = String(state ?? "")
    .trim()
    .toUpperCase();
  if (!normalized) return MLS_DIALECT_OPTIONS;
  const matched = MLS_DIALECT_OPTIONS.filter((opt) =>
    opt.states.includes(normalized),
  );
  // Known Phase 1 states: only that state's MLS. Unknown states keep both so
  // staff can still pick — never invent a third MLS format.
  return matched.length > 0 ? matched : MLS_DIALECT_OPTIONS;
}

export function defaultMlsDialectForState(
  state: string | null | undefined,
): "mls_ri_pdf" | "mls_ct_pdf" {
  return mlsDialectOptionsForState(state)[0]?.value ?? "mls_ri_pdf";
}

/** Staff-facing MLS slot label — one MLS name per property state. */
export function mlsSlotLabelForState(
  state: string | null | undefined,
): string {
  const opts = mlsDialectOptionsForState(state);
  if (opts.length === 1) return opts[0]!.label;
  return "MLS";
}

export function getDocumentSlot(id: DocumentSlotId): DocumentSlotDef {
  const slot = DOCUMENT_SLOTS.find((s) => s.id === id);
  if (!slot) throw new Error(`Unknown document slot: ${id}`);
  return slot;
}

export function slotIdForSourceType(sourceType: string): DocumentSlotId | null {
  for (const slot of DOCUMENT_SLOTS) {
    if (slot.sourceTypes.includes(sourceType as UploadableSourceType)) {
      return slot.id;
    }
  }
  return null;
}

function extensionOf(filename: string): string | null {
  const base = filename.split(/[/\\]/).pop() ?? "";
  const parts = base.toLowerCase().split(".");
  if (parts.length < 2) return null;
  return parts.at(-1) ?? null;
}

/**
 * Pick the concrete API source type for a slot from the chosen file.
 * Rentometer maps by extension; MLS uses the selected dialect; others use default.
 */
export function resolveSourceTypeForSlot(
  slotId: DocumentSlotId,
  filename: string,
  opts?: { mlsDialect?: "mls_ri_pdf" | "mls_ct_pdf" },
): UploadableSourceType {
  const slot = getDocumentSlot(slotId);
  if (slotId === "mls") {
    return opts?.mlsDialect ?? slot.defaultSourceType;
  }
  if (slotId !== "rentometer") return slot.defaultSourceType;

  const ext = extensionOf(filename);
  if (ext === "pdf") return "rentometer_pdf";
  if (ext === "xlsx" || ext === "xls") return "rentometer_xlsx";
  return "rentometer_csv";
}

export type SlotDocumentRef = {
  id: string;
  originalFilename: string;
  sourceType: string;
  parseStatus: string;
  reportRunId?: string | null;
  uploadedAt: string;
};

export type SlotUploadStatus = {
  slotId: DocumentSlotId;
  uploaded: boolean;
  failed: boolean;
  document: SlotDocumentRef | null;
};

/**
 * Match the latest useful document to each slot.
 * When reportRunId is set, prefer docs on that report, then property-level.
 */
export function summarizeSlotUploads(opts: {
  documents: SlotDocumentRef[];
  reportRunId?: string | null;
}): SlotUploadStatus[] {
  const reportId = String(opts.reportRunId ?? "").trim() || null;

  const sorted = [...opts.documents].sort(
    (a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
  );

  return DOCUMENT_SLOTS.map((slot) => {
    const candidates = sorted.filter((d) =>
      slot.sourceTypes.includes(d.sourceType as UploadableSourceType),
    );
    const reportScoped = reportId
      ? candidates.filter((d) => String(d.reportRunId ?? "") === reportId)
      : [];
    const propertyLevel = candidates.filter((d) => !d.reportRunId);
    const pool =
      reportScoped.length > 0
        ? reportScoped
        : reportId
          ? propertyLevel.length > 0
            ? propertyLevel
            : candidates
          : candidates;

    const document = pool[0] ?? null;
    const failed = Boolean(document && document.parseStatus === "failed");
    const uploaded = Boolean(document && document.parseStatus !== "failed");

    return {
      slotId: slot.id,
      uploaded,
      failed,
      document,
    };
  });
}
