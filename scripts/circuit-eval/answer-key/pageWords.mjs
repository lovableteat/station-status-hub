// Prints how many words each page of a PDF carries and, for chosen pages, a sample of them (a quick look before a run).
// usage: node scripts/circuit-eval/answer-key/pageWords.mjs <file.pdf> [--pages 1-3] [--sample 40] [--match <regex>]
import path from "node:path";
import { openPdf, parseArgs, pageList } from "./readPdf.mjs";

const args = parseArgs(process.argv.slice(3));
const pdf = await openPdf(path.resolve(process.argv[2]));
const sample = Number(args.sample ?? 0), match = args.match ? new RegExp(args.match, "i") : null;
for (const number of pageList(args.pages, pdf.numPages)) {
  const page = await pdf.getPage(number);
  const items = (await page.getTextContent()).items.filter(item => "str" in item && item.str.trim());
  const list = await page.getOperatorList();
  console.log(`page ${number}: ${items.length} words, ${list.fnArray.length} drawing commands`);
  const words = items.map(item => item.str.trim()).filter(word => !match || match.test(word));
  if (sample) console.log(`  ${words.slice(0, sample).join(" | ")}`);
}
await pdf.destroy();
