/**
 * Map API / library errors to short professional user-facing copy.
 * Never surface infrastructure providers, HTTP codes, SQL, UUIDs, env vars, or stack traces.
 */

const TECHNICAL_PATTERNS: Array<{ re: RegExp; message: string }> = [
  {
    re: /invalid (login|credentials)|wrong password|email not confirmed|user not found|Invalid email or password/i,
    message: "Unable to sign in. Please check your email and password.",
  },
  {
    re: /JWT|session expired|not authenticated|unauthorized|Auth session|sign.?in required/i,
    message: "Please sign in again to continue.",
  },
  {
    re: /forbidden|403|not a member|organization boundary|RLS|row.?level security|permission denied for/i,
    message: "You do not have permission to access this item.",
  },
  {
    re: /ANTHROPIC|Claude|narrative.*(unavailable|not configured)/i,
    message: "AI-assisted writing is currently unavailable.",
  },
  {
    re: /geocod|GOOGLE_GEOCODING|distance calculation/i,
    message: "Distance calculation is currently unavailable.",
  },
  {
    re: /RESEND|EMAIL_FROM|api\.resend\.com|email delivery is not set up|gmail\.send|Gmail is not enabled|Google email access needs to be reconnected/i,
    message:
      "Email delivery is not set up for this workspace. Download the PDF and send it from your own mailbox.",
  },
  {
    re: /report_email_sends|could not record send/i,
    message:
      "This report could not be emailed right now. Download the PDF and send it from your own mailbox.",
  },
  {
    re: /storage bucket|storage upload|generated-reports|source-documents|Failed to upload|upload failed/i,
    message: "Unable to upload your file. Please try again.",
  },
  {
    re: /No approved immutable snapshot|create a snapshot after narrative|Lock a snapshot after approving/i,
    message: "Approve the narrative and lock a snapshot before storing the final PDF.",
  },
  {
    re: /already saved to Google Drive|saved to Drive cannot be edited|already saved to Drive — PDF is locked/i,
    message:
      "This report version is locked and backed up. Start an update report to review changes and create the next version.",
  },
  {
    re: /recommended rent range|Set the recommended rent range/i,
    message: "Set and save the recommended rent range before approving.",
  },
  {
    re: /No narrative draft|Generate a narrative draft before/i,
    message: "Generate a narrative draft before approving.",
  },
  {
    re: /Narrative is stale|data changed after this draft|regenerate or edit the narrative/i,
    message:
      "Report data changed after this draft was written. Regenerate or edit the narrative, then approve again.",
  },
  {
    re: /snapshot.*(validation|immutable|required)|finalization blocked|Final PDF blocked|complete all required/i,
    message: "Please complete all required report details before finalizing.",
  },
  {
    re: /Acknowledge remaining item:\s*missing_weekly/i,
    message:
      "Confirm that weekly marketing figures are missing before generating the final PDF.",
  },
  {
    re: /Acknowledge remaining item:\s*distant_comps/i,
    message:
      "Confirm distant comparables (over 10 miles) before generating the final PDF.",
  },
  {
    re: /Acknowledge remaining item:\s*suspicious_sqft/i,
    message:
      "Confirm unusual square-footage comps before generating the final PDF.",
  },
  {
    re: /Acknowledge remaining item:\s*defer_pending_comps/i,
    message:
      "Confirm leaving pending listings out of this report before generating the final PDF.",
  },
  {
    re: /Acknowledge remaining item:\s*multi_source_rent_gap/i,
    message:
      "Confirm same-building rent differences before generating the final PDF.",
  },
  {
    re: /Acknowledge remaining item:\s*\w+/i,
    message: "Confirm the remaining data warnings before generating the final PDF.",
  },
  {
    re: /PGRST|schema cache|postgrest|could not find the table|postgres|sqlstate|relation \"/i,
    message: "Something went wrong loading data. Please refresh and try again.",
  },
  {
    re: /foreign key|duplicate key|unique constraint|23505|23503|already exists/i,
    message: "This record already exists.",
  },
  {
    re: /invalid uuid|uuid|invalid input syntax/i,
    message: "The requested item could not be found.",
  },
  {
    re: /not found|404/i,
    message: "The requested item could not be found.",
  },
  {
    re: /live mode|demo mode|PKL_ALLOW_DEMO|sample (data|portfolio)|seeded|mock data/i,
    message: "This action isn’t available right now. Please try again later.",
  },
  {
    re: /configuration_error|not configured|SUPABASE|NEXT_PUBLIC_|SERVICE_ROLE|environment variable|Vercel|Railway|API key|access token/i,
    message: "The application isn’t fully set up. Please contact your administrator.",
  },
  {
    re: /Idempotency|fingerprint_mismatch|still processing/i,
    message: "That request is already in progress. Please wait a moment and try again.",
  },
  {
    re: /\b(500|502|503|504)\b|internal server error|unexpected error/i,
    message: "Something went wrong. Please try again.",
  },
  {
    re: /network|Failed to fetch|Load failed|ECONN|ETIMEDOUT|fetch failed/i,
    message: "Network problem. Check your connection and try again.",
  },
  {
    re: /image_only_pdf|image-only PDF|no extractable text|scanned PDF|OCR required|text-based PDF/i,
    message:
      "This looks like a scanned image PDF. If reading fails, try uploading a text-based PDF export.",
  },
  {
    re: /ai_text_recovery_failed|Could not read this (HelloData|MLS)?\s*PDF automatically|AI document reading/i,
    message: "Could not read this PDF automatically. Please try uploading again.",
  },
  {
    re: /No Google Drive folder|Assign a Google Drive folder|folder assigned to this property/i,
    message: "Choose a Google Drive folder for this property first.",
  },
  {
    re: /GOOGLE_DRIVE_|Gaxios|invalid_grant|Drive is not connected/i,
    message: "Google Drive is not connected. Ask an administrator to complete Drive setup.",
  },
  {
    re: /review_decisions are append-only|Could not delete property|Failed to delete property|Not authorized to delete/i,
    message: "Could not delete this property. Please try again, or contact your administrator.",
  },
];

const FORBIDDEN_TOKEN =
  /\b(Supabase|PostgreSQL|Postgres|PostgREST|PGRST\d*|Vercel|Railway|JWT|RLS|UUID|NEXT_PUBLIC_[A-Z0-9_]+|SUPABASE_[A-Z0-9_]+|ANTHROPIC_[A-Z0-9_]+|SERVICE_ROLE|schema cache|Idempotency-Key|storage bucket|demo mode|live mode|sample data|mock data|seeded)\b/i;

export function toUserFacingError(
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  let raw = "";
  if (typeof error === "string") raw = error;
  else if (error instanceof Error) raw = error.message;
  else if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === "string") raw = rec.message;
    else if (rec.error && typeof rec.error === "object") {
      const nested = rec.error as Record<string, unknown>;
      if (typeof nested.message === "string") raw = nested.message;
    }
  }

  if (!raw.trim()) return fallback;

  for (const { re, message } of TECHNICAL_PATTERNS) {
    if (re.test(raw)) return message;
  }

  // Strip lingering technical tokens from otherwise usable messages.
  const cleaned = raw
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "")
    .replace(/\bPGRST\d+\b/gi, "")
    .replace(/\b(401|403|404|409|422|429|500|502|503|504)\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (FORBIDDEN_TOKEN.test(cleaned)) return fallback;
  if (!cleaned || cleaned.length < 3) return fallback;
  if (/^[A-Z0-9_]+$/.test(cleaned)) return fallback;
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}…` : cleaned;
}

const FIELD_LABELS: Record<string, string> = {
  organizationId: "Organization",
  name: "Name",
  marketingName: "Marketing name",
  addressLine1: "Address",
  addressLine2: "Address line 2",
  city: "City",
  state: "State",
  postalCode: "Postal code",
  country: "Country",
  yearBuilt: "Year built",
  stories: "Stories",
  unitCount: "Unit count",
  amenities: "Amenities",
  externalLinks: "Listing links",
  label: "Unit type name",
  beds: "Bedrooms",
  baths: "Bathrooms",
  description: "Description",
  unitTypeId: "Unit type",
  title: "Report title",
  periodStart: "Period start",
  periodEnd: "Period end",
  preparedBy: "Prepared by",
  notes: "Notes",
  recommendedRentLow: "Minimum recommended rent",
  recommendedRentHigh: "Maximum recommended rent",
  narrativeDraft: "Narrative draft",
  narrativeApproved: "Approved narrative",
  folderIdOrUrl: "Google Drive folder",
  folderName: "Folder name",
  create: "Create folder",
  unitNumber: "Unit number",
  sqft: "Square footage",
  askingRent: "Asking rent",
  marketRent: "Market rent",
  status: "Status",
  availableDate: "Available date",
  floor: "Floor",
  email: "Email",
  to: "Recipients",
  subject: "Subject",
  message: "Message",
  password: "Password",
  matchTier: "Match strength",
  decision: "Review decision",
  reason: "Review reason",
};

function humanizeFieldKey(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatZodIssueMessage(raw: string): string {
  const msg = String(raw ?? "").trim();
  if (!msg) return "is invalid";
  if (/invalid input: expected string, received undefined/i.test(msg)) {
    return "is required";
  }
  if (/invalid input: expected number, received (nan|null|string|undefined)/i.test(msg)) {
    return "must be a number";
  }
  if (/invalid uuid|invalid input: expected string, received/i.test(msg) && /uuid/i.test(msg)) {
    return "is missing or invalid";
  }
  if (/too small|at least 1 character|string must contain at least/i.test(msg)) {
    return "is required";
  }
  if (/invalid url/i.test(msg)) return "must be a valid URL";
  if (/invalid date/i.test(msg)) return "must be a valid date (YYYY-MM-DD)";
  return msg.replace(/\.$/, "");
}

/** Turn Zod flatten() details into a short staff-facing sentence. */
export function formatValidationDetails(details: unknown): string | null {
  if (!details || typeof details !== "object") return null;
  const rec = details as {
    formErrors?: unknown[];
    fieldErrors?: Record<string, unknown>;
  };
  const parts: string[] = [];

  if (Array.isArray(rec.formErrors)) {
    for (const item of rec.formErrors) {
      if (typeof item === "string" && item.trim()) {
        parts.push(formatZodIssueMessage(item));
      }
    }
  }

  if (rec.fieldErrors && typeof rec.fieldErrors === "object") {
    for (const [key, value] of Object.entries(rec.fieldErrors)) {
      const messages = Array.isArray(value)
        ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : typeof value === "string" && value.trim()
          ? [value]
          : [];
      if (!messages.length) continue;
      const label = humanizeFieldKey(key);
      const detail = formatZodIssueMessage(messages[0]!);
      parts.push(`${label} ${detail}`);
    }
  }

  if (!parts.length) return null;
  // Keep toast readable — first two issues, then a count.
  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) return `${parts[0]}; ${parts[1]}`;
  return `${parts[0]}; ${parts[1]} (+${parts.length - 2} more)`;
}

export function apiErrorMessage(json: unknown, fallback?: string): string {
  if (json && typeof json === "object") {
    const err = (json as {
      error?: { message?: string; code?: string; details?: unknown };
    }).error;
    if (err) {
      const fromDetails = formatValidationDetails(err.details);
      if (fromDetails) {
        return toUserFacingError(fromDetails, fallback);
      }
      if (err.message) {
        // Generic Zod envelope — prefer fallback over opaque "Request validation failed".
        if (/request validation failed/i.test(err.message)) {
          return fallback ?? "Please check the highlighted fields and try again.";
        }
        return toUserFacingError(err.message, fallback);
      }
      if (err.code) return toUserFacingError(err.code, fallback);
    }
  }
  return toUserFacingError(null, fallback);
}
