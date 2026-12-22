/**
 * Google Maps Static API — roadmap/street map for owner-facing reports.
 * Server-only. Never fabricates coordinates. Never exposes the API key to the browser.
 *
 * Licensing: Static Maps images include Google attribution/logo; retain them when
 * embedding in PDF/DOCX. See https://developers.google.com/maps/documentation/maps-static/policies
 */

export type StaticMapPoint = {
  id: string;
  kind: "subject" | "comparable";
  latitude: number;
  longitude: number;
  /** 1-based comparable number for approved comps (ignored for subject). */
  markerNumber?: number;
};

export type GoogleStaticMapResult =
  | {
      ok: true;
      bytes: Uint8Array;
      contentType: "image/png" | "image/jpeg";
      width: number;
      height: number;
      maptype: "roadmap";
      attribution: string;
      plottedCount: number;
    }
  | {
      ok: false;
      reason: string;
      /** Machine-readable cause for UI / tests. */
      code:
        | "no_key"
        | "no_points"
        | "api_disabled"
        | "quota"
        | "http_error"
        | "invalid_image"
        | "timeout";
    };

const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 420;
const DEFAULT_SCALE = 2; // high-DPI for print (up to 1280×840)

function getStaticMapsKey(): string | null {
  const key =
    process.env.GOOGLE_MAPS_STATIC_API_KEY?.trim() ||
    process.env.GOOGLE_GEOCODING_API_KEY?.trim() ||
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    null;
  return key && key.length > 10 ? key : null;
}

/** Single-character Static Maps label: 1–9 then A–Z. */
export function staticMapMarkerLabel(n: number): string {
  if (n >= 1 && n <= 9) return String(n);
  if (n >= 10 && n <= 35) return String.fromCharCode(65 + (n - 10)); // A…
  return "";
}

function isValidCoord(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

/**
 * Fetch a roadmap Static Maps image for verified subject + approved comparable coords.
 */
export async function fetchGoogleRoadmapStaticMap(
  points: StaticMapPoint[],
  opts?: {
    width?: number;
    height?: number;
    scale?: 1 | 2;
    signal?: AbortSignal;
  },
): Promise<GoogleStaticMapResult> {
  const key = getStaticMapsKey();
  if (!key) {
    return {
      ok: false,
      code: "no_key",
      reason:
        "Road map unavailable — Maps Static API key is not configured on the server.",
    };
  }

  const valid = points.filter((p) => isValidCoord(p.latitude, p.longitude));
  if (!valid.length) {
    return {
      ok: false,
      code: "no_points",
      reason:
        "Road map unavailable — no verified coordinates for the subject or approved comparables.",
    };
  }

  const width = opts?.width ?? DEFAULT_WIDTH;
  const height = opts?.height ?? DEFAULT_HEIGHT;
  const scale = opts?.scale ?? DEFAULT_SCALE;

  const url = new URL("https://maps.googleapis.com/maps/api/staticmap");
  url.searchParams.set("size", `${width}x${height}`);
  url.searchParams.set("scale", String(scale));
  url.searchParams.set("maptype", "roadmap");
  url.searchParams.set("format", "png");
  url.searchParams.append("style", "feature:poi|visibility:off");
  // Auto-fit all markers (do not invent a zoom that cuts points off).
  url.searchParams.append(
    "visible",
    valid.map((p) => `${p.latitude},${p.longitude}`).join("|"),
  );

  // Subject — gold marker with S (labels require mid size)
  const subject = valid.find((p) => p.kind === "subject");
  if (subject) {
    url.searchParams.append(
      "markers",
      `color:0xC4A35A|size:mid|label:S|${subject.latitude},${subject.longitude}`,
    );
  }

  // Numbered approved comparables — high-contrast navy
  let compOrdinal = 0;
  for (const p of valid) {
    if (p.kind !== "comparable") continue;
    compOrdinal += 1;
    const n = p.markerNumber ?? compOrdinal;
    const label = staticMapMarkerLabel(n);
    const marker = label
      ? `color:0x15224B|size:mid|label:${label}|${p.latitude},${p.longitude}`
      : `color:0x15224B|size:mid|${p.latitude},${p.longitude}`;
    url.searchParams.append("markers", marker);
  }

  url.searchParams.set("key", key);

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: "GET",
      signal: opts?.signal,
      // Never cache map tiles with keys in logs — callers handle bytes.
      cache: "no-store",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "fetch failed";
    const timedOut = /abort|timeout/i.test(msg);
    return {
      ok: false,
      code: timedOut ? "timeout" : "http_error",
      reason: timedOut
        ? "Road map unavailable — Maps Static API request timed out."
        : "Road map unavailable — could not reach Maps Static API.",
    };
  }

  const buf = new Uint8Array(await res.arrayBuffer());
  const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50;
  const isJpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8;

  if (!res.ok || (!isPng && !isJpeg)) {
    const text = new TextDecoder().decode(buf.slice(0, 400));
    const lower = text.toLowerCase();
    if (
      res.status === 403 ||
      lower.includes("not activated") ||
      lower.includes("api is not activated") ||
      lower.includes("legacy api")
    ) {
      return {
        ok: false,
        code: "api_disabled",
        reason:
          "Road map unavailable — Maps Static API is not enabled on the Google Cloud project.",
      };
    }
    if (lower.includes("quota") || res.status === 429) {
      return {
        ok: false,
        code: "quota",
        reason: "Road map unavailable — Maps Static API quota exceeded.",
      };
    }
    return {
      ok: false,
      code: "http_error",
      reason: `Road map unavailable — Maps Static API returned HTTP ${res.status}.`,
    };
  }

  if (!isPng && !isJpeg) {
    return {
      ok: false,
      code: "invalid_image",
      reason: "Road map unavailable — Maps Static API returned an invalid image.",
    };
  }

  return {
    ok: true,
    bytes: buf,
    contentType: isJpeg ? "image/jpeg" : "image/png",
    width: width * scale,
    height: height * scale,
    maptype: "roadmap",
    attribution: "Map data © Google",
    plottedCount: valid.length,
  };
}

/** @deprecated Use fetchGoogleRoadmapStaticMap — kept for existing imports. */
export const fetchGoogleHybridStaticMap = fetchGoogleRoadmapStaticMap;

export function staticMapBytesToDataUrl(
  bytes: Uint8Array,
  contentType: "image/png" | "image/jpeg",
): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** Exported for tests / diagnostics without leaking the key. */
export function hasGoogleStaticMapsKeyConfigured(): boolean {
  return Boolean(getStaticMapsKey());
}
