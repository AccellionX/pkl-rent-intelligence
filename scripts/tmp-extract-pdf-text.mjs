import { readFileSync, writeFileSync } from "fs";
import { extractText, getDocumentProxy } from "unpdf";

async function dump(path, out) {
  const bytes = new Uint8Array(readFileSync(path));
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [String(text)];
  let full = "";
  pages.forEach((p, i) => {
    full += `\n\n===== PAGE ${i + 1} =====\n` + String(p);
  });
  writeFileSync(out, full);
  console.log(path.split("/").pop(), "pages", pages.length, "chars", full.length);
  console.log(full.slice(0, 3000));
}

await dump(
  "/Users/mushi/Downloads/The Residences at Bold Point-12-03-2026 Hello Data.pdf",
  "/tmp/hello-text.txt",
);
console.log("\n==== MLS ====\n");
await dump(
  "/Users/mushi/Downloads/Report6914Dec03-30 vet 1 bed RI MLS.pdf",
  "/tmp/mls-text.txt",
);
