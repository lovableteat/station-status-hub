// Prints the page count and page sizes of a PDF (a quick look before a run).
// usage: node scripts/circuit-eval/answer-key/pdfInfo.mjs <file.pdf>
import path from "node:path";
import { openPdf } from "./readPdf.mjs";

const pdf = await openPdf(path.resolve(process.argv[2]));
console.log(`pages: ${pdf.numPages}`);
const sizes = new Map();
for (let number = 1; number <= pdf.numPages; number++) {
  const page = await pdf.getPage(number), viewport = page.getViewport({ scale: 1 });
  const key = `${viewport.width.toFixed(0)}x${viewport.height.toFixed(0)} rotate ${page.rotate}`;
  sizes.set(key, [...(sizes.get(key) ?? []), number]);
}
for (const [key, pages] of sizes) console.log(`${key}: ${pages.length} pages (${pages.slice(0, 12).join(",")}${pages.length > 12 ? "…" : ""})`);
await pdf.destroy();
