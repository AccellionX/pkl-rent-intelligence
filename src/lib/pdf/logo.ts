import { readFileSync } from "node:fs";
import { join } from "node:path";

let cachedDataUrl: string | null | undefined;

/** PKL logo as a data URL for PDF/HTML embeds (cached per process). */
export function getPklLogoDataUrl(): string | null {
  if (cachedDataUrl !== undefined) return cachedDataUrl;
  try {
    const path = join(process.cwd(), "public", "pkl-logo.png");
    const bytes = readFileSync(path);
    cachedDataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
    return cachedDataUrl;
  } catch {
    cachedDataUrl = null;
    return null;
  }
}
