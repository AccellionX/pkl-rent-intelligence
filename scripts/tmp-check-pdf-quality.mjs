import { readFileSync } from "fs";
import { extractText, getDocumentProxy } from "unpdf";
import { assessExtractedPdfText } from "../src/lib/extraction/pdf-text-quality.ts";

async function check(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: true });
  const joined = Array.isArray(text) ? text.join("\n") : String(text ?? "");
  const q = assessExtractedPdfText(joined);
  const letters = (joined.match(/[A-Za-z]/g) || []).length;
  const mlsHits = (joined.match(/MLS|CMA|List Price|DOM|SqFt|Bedroom/gi) || []).length;
  console.log(path.split("/").pop());
  console.log({
    len: joined.length,
    letters,
    mlsHits,
    quality: q,
    excerpt: joined.slice(0, 350).replace(/\s+/g, " "),
  });
  console.log("---");
}

await check(
  "/Users/mushi/Downloads/Report6914Dec03-30 vet 1 bed RI MLS.pdf",
);
await check(
  "/Users/mushi/Downloads/The Residences at Bold Point-12-03-2026 Hello Data.pdf",
);
await check(
  "/Users/mushi/Downloads/30 Veterans 1BR report - source files/05 RI MLS CMA report 11-01-2026.pdf",
);
