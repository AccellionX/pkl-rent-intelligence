/**
 * Detect PDFs that look like scanned/image exports with little real text.
 * Newer HelloData / MLS packages sometimes ship image-only pages; unpdf then
 * returns control characters or ToUnicode-garbled letter soup with zero listings.
 */

const ENGLISHISH_KEYWORDS =
  /\b(the|and|this|report|listing|listings|address|price|bedroom|bedrooms|bath|market|sunday|monday|tuesday|wednesday|thursday|friday|saturday|january|february|march|april|june|july|august|september|october|november|december|apartment|active|rent|square|comparable|summary|hellodata|trailing|month|mls|cma|dom|sqft|psf|asking|effective|compared|brief|status|type)\b/gi;

function printableRatio(text: string): { letters: number; printable: number; ratio: number } {
  const sample = text.slice(0, 20_000);
  let letters = 0;
  let printable = 0;
  for (const ch of sample) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code !== 127) printable += 1;
    if (/[A-Za-z]/.test(ch)) letters += 1;
  }
  const ratio = sample.length ? letters / sample.length : 0;
  return { letters, printable, ratio };
}

export function assessExtractedPdfText(text: string): {
  usable: boolean;
  letterCount: number;
  letterRatio: number;
  keywordHits: number;
} {
  const cleaned = String(text ?? "").replace(/\u0000/g, "");
  const { letters, ratio } = printableRatio(cleaned);
  const keywordHits = (cleaned.match(ENGLISHISH_KEYWORDS) || []).length;
  // Real HelloData/MLS text exports have hundreds of letters and readable words.
  // Image-only dumps are short/control-heavy; CID/ToUnicode garble can look letter-dense
  // but still has essentially zero English keywords.
  const usable = letters >= 200 && ratio >= 0.2 && keywordHits >= 3;
  return { usable, letterCount: letters, letterRatio: ratio, keywordHits };
}
