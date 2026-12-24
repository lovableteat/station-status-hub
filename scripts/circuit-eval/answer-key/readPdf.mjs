// Reads every page of one schematic PDF with the product's reader, in plain Node, and saves what it read.
// usage: node scripts/circuit-eval/answer-key/readPdf.mjs --pdf <file.pdf> --out <folder> [--pages 3-9,12] [--force]
//   <folder> should be under tmp/codex-circuit-eval/ (git-ignored): one reading/page-NNN.json per page, plus pages.json.
// Resumable: pages already written are skipped unless --force.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdir, readFile, writeFile, access, appendFile } from "node:fs/promises";
import { buildReader, repoRoot } from "./buildReader.mjs";

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (!word.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) args[word.slice(2)] = true; else { args[word.slice(2)] = next; i++; }
  }
  return args;
}

export function pageList(spec, total) {
  if (!spec || spec === true) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set();
  for (const part of String(spec).split(",")) {
    const [from, to] = part.split("-").map(Number);
    for (let page = from; page <= (to || from); page++) if (page >= 1 && page <= total) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

/** Opens a PDF the way the site does (pdfRender.ts openCircuitPdf), with the library's own fonts and CMaps from disk. */
export async function openPdf(file) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const assets = path.join(repoRoot, "node_modules/pdfjs-dist").replaceAll("\\", "/");
  const data = new Uint8Array(await readFile(file));
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, useWorkerFetch: false, verbosity: 0,
    standardFontDataUrl: `${assets}/standard_fonts/`, cMapUrl: `${assets}/cmaps/`, cMapPacked: true,
    wasmUrl: `${assets}/wasm/`, isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
  return task.promise;
}

export const exists = file => access(file).then(() => true, () => false);
export const pageFile = (folder, page) => path.join(folder, "reading", `page-${String(page).padStart(3, "0")}.json`);

export async function loadReader() {
  const outfile = await buildReader();
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.out) { console.error("usage: readPdf.mjs --pdf <file.pdf> --out <folder> [--pages 3-9,12] [--force]"); process.exit(2); }
  const out = path.resolve(args.out);
  await mkdir(path.join(out, "reading"), { recursive: true });
  const log = path.join(out, "run.log"), say = async line => { console.log(line); await appendFile(log, `${new Date().toISOString()} ${line}\n`); };
  const reader = await loadReader();
  const pdf = await openPdf(path.resolve(args.pdf));
  const pages = pageList(args.pages, pdf.numPages);
  await say(`read ${pages.length} of ${pdf.numPages} pages`);
  for (const number of pages) {
    const file = pageFile(out, number);
    if (!args.force && await exists(file)) continue;
    const started = Date.now();
    let record;
    try {
      // The product's own single-page path (readCircuitPdfNetlist), and the raw page it read from, for looking at cases.
      const netlist = await reader.readCircuitPdfNetlist(pdf, number);
      const vector = await reader.readCircuitVectorPage(pdf, number);
      const problems = reader.circuitReadingProblems(netlist);
      record = { page: number, ok: true, ms: Date.now() - started, width: vector.width, height: vector.height, netlist, problems,
        texts: vector.texts.map(text => ({ str: text.str, x0: +text.x0.toFixed(2), y0: +text.y0.toFixed(2), x1: +text.x1.toFixed(2), y1: +text.y1.toFixed(2), size: +text.size.toFixed(2), rotated: text.rotated, colour: text.colour })),
        counts: { segments: vector.segments.length, dots: vector.dots.length, rings: vector.rings?.length ?? 0, texts: vector.texts.length, pictures: vector.pictures?.length ?? 0 } };
    } catch (error) {
      record = { page: number, ok: false, ms: Date.now() - started, error: String(error?.stack ?? error) };
    }
    await writeFile(file, JSON.stringify(record));
    await say(`page ${number}: ${record.ok ? `${record.netlist.pins.length} pins, ${record.netlist.stats.parts} parts, ${record.netlist.names.length} named lines, problems ${record.problems.length}` : "FAILED"} (${record.ms} ms)`);
  }
  await writeFile(path.join(out, "pages.json"), JSON.stringify({ pages: pdf.numPages }));
  await pdf.destroy();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
