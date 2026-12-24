// Before/after sweep, step 1: reads every page of the given schematic PDFs with one build of the product's reader and
// keeps what matters for comparing two builds: which parts were read, each part's pins and the line each pin is on, the
// names on the lines, and what the reader said it could not read.
//
// usage: node scripts/circuit-eval/sweep/read.mjs --out <folder> [--reader <bundle.mjs>] <pdf or folder of PDFs>...
//   --reader  a bundle made by answer-key/buildReader.mjs (default: build the reader from the working tree now)
//   <folder>  must be under tmp/codex-circuit-eval/ (git-ignored); one <pdf name>.json per PDF.
// To compare with the reader of the last commit: build that one first (stash the reader's source, run
// `node scripts/circuit-eval/answer-key/buildReader.mjs tmp/codex-circuit-eval/sweep/build-old`, restore), then read
// with --reader for the old one and without it for the new one, and run diff.mjs on the two folders.
// The PDFs never leave this computer; nothing but the output folder is written.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { buildReader, repoRoot } from "../answer-key/buildReader.mjs";
import { openPdf } from "../answer-key/readPdf.mjs";

const args = { files: [] };
for (let i = 2; i < process.argv.length; i++) {
  const word = process.argv[i];
  if (word === "--out" || word === "--reader") args[word.slice(2)] = process.argv[++i];
  else args.files.push(word);
}
if (!args.out || !args.files.length) { console.error("usage: read.mjs --out <folder> [--reader <bundle.mjs>] <pdf or folder>..."); process.exit(2); }
const out = path.resolve(args.out);
if (!out.replaceAll("\\", "/").startsWith(path.join(repoRoot, "tmp/codex-circuit-eval").replaceAll("\\", "/"))) { console.error("--out must be under tmp/codex-circuit-eval/"); process.exit(2); }
await mkdir(out, { recursive: true });

const bundle = args.reader ? path.resolve(args.reader) : await buildReader(path.join(repoRoot, "tmp/codex-circuit-eval/sweep/build-new"));
const reader = await import(`${pathToFileURL(bundle).href}?t=${Date.now()}`);

const pdfs = [];
for (const given of args.files) {
  const file = path.resolve(given), info = await stat(file);
  if (info.isDirectory()) for (const name of (await readdir(file)).sort()) { if (/\.pdf$/i.test(name)) pdfs.push(path.join(file, name)); }
  else pdfs.push(file);
}

let pagesRead = 0;
for (const file of pdfs) {
  const pdf = await openPdf(file), pages = [];
  for (let number = 1; number <= pdf.numPages; number++) {
    try {
      const netlist = await reader.readCircuitPdfNetlist(pdf, number);
      const parts = {};
      for (const pin of netlist.pins) { const key = pin.copy ? `${pin.ref}#${pin.copy}` : pin.ref; (parts[key] ??= []).push([pin.pin, pin.net, pin.guessed ? 1 : 0, pin.noConnect ? 1 : 0]); }
      pages.push({ page: number, ok: true, parts, drawn: (netlist.drawn ?? []).map(part => [part.copy ? `${part.ref}#${part.copy}` : part.ref, part.pins]),
        names: netlist.names.map(entry => [entry.net, [...entry.names].sort()]), stats: netlist.stats, problems: reader.circuitReadingProblems(netlist) });
    } catch (error) { pages.push({ page: number, ok: false, error: String(error?.message ?? error) }); }
    pagesRead++;
  }
  await pdf.destroy();
  await writeFile(path.join(out, `${path.basename(file)}.json`), JSON.stringify({ file: path.basename(file), pages }));
  console.log(`${path.basename(file)}: ${pages.length} pages`);
}
console.log(`read ${pagesRead} pages of ${pdfs.length} PDFs with ${path.relative(repoRoot, bundle)}`);
