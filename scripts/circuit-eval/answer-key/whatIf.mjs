// Tests a suspected cause: changes the words of a page the way the cause says would matter (never the reader), reads the
// page again with the product's reader, and saves the reading in the same form as readPdf.mjs, so score.mjs can score it
// and the two scores can be set side by side.
// usage: node scripts/circuit-eval/answer-key/whatIf.mjs --pdf <file.pdf> --out <folder> --pages 6,28
//          [--drop <regex>]            leave out the words that match (the whole word)
//          [--replace <regex>=<to>]    rewrite inside every word (to test a spelling the reader does not take)
//          [--split-joined]            a string of two words whose first is shaped like a Ref Des becomes two words
//          [--recolour <regex>]        print the matching words in the sheet's voted name colour
// The folder gets reading/page-NNN.json; only the pages named are written.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, writeFile, appendFile } from "node:fs/promises";
import { openPdf, parseArgs, pageList, pageFile, loadReader } from "./readPdf.mjs";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.out || !args.pages) { console.error("usage: see the top of whatIf.mjs"); process.exit(2); }
  const out = path.resolve(args.out), reader = await loadReader(), pdf = await openPdf(path.resolve(args.pdf));
  await mkdir(path.join(out, "reading"), { recursive: true });
  const drop = args.drop ? new RegExp(`^(?:${args.drop})$`) : null, recolour = args.recolour ? new RegExp(`^(?:${args.recolour})$`) : null;
  const replace = args.replace ? [new RegExp(String(args.replace).slice(0, String(args.replace).lastIndexOf("=")), "g"), String(args.replace).slice(String(args.replace).lastIndexOf("=") + 1)] : null;
  for (const number of pageList(args.pages, pdf.numPages)) {
    const vector = await reader.readCircuitVectorPage(pdf, number);
    const before = vector.texts.length;
    let texts = vector.texts;
    if (drop) texts = texts.filter(text => !drop.test(text.str.trim()));
    if (replace) texts = texts.map(text => ({ ...text, str: text.str.replace(replace[0], replace[1]) }));
    if (args["split-joined"]) texts = texts.flatMap(text => {
      const words = text.str.trim().split(/\s+/);
      if (words.length !== 2 || reader.circuitTokenType(words[0]) !== "refdes") return [text];
      // Each word keeps its share of the string's length, along the way the string runs.
      const share = words[0].length / (words[0].length + words[1].length + 1), rest = (words[0].length + 1) / (words[0].length + words[1].length + 1);
      return text.rotated
        ? [{ ...text, str: words[0], y0: text.y1 - (text.y1 - text.y0) * share }, { ...text, str: words[1], y1: text.y1 - (text.y1 - text.y0) * rest }]
        : [{ ...text, str: words[0], x1: text.x0 + (text.x1 - text.x0) * share }, { ...text, str: words[1], x0: text.x0 + (text.x1 - text.x0) * rest }];
    });
    if (recolour) { const voted = reader.circuitInkRoles({ ...vector, texts }).name; if (voted) texts = texts.map(text => recolour.test(text.str.trim()) ? { ...text, colour: voted } : text); }
    const changed = { ...vector, texts };
    // The same two steps readCircuitPdfNetlist takes after reading the page.
    const [page] = reader.nameCircuitPageParts([changed]);
    const netlist = reader.readCircuitPageNetlist(page, number), problems = reader.circuitReadingProblems(netlist);
    const record = { page: number, ok: true, whatIf: { drop: args.drop ?? null, replace: args.replace ?? null, splitJoined: Boolean(args["split-joined"]), recolour: args.recolour ?? null, wordsBefore: before, wordsAfter: texts.length }, width: vector.width, height: vector.height, netlist, problems,
      texts: texts.map(text => ({ str: text.str, x0: +text.x0.toFixed(2), y0: +text.y0.toFixed(2), x1: +text.x1.toFixed(2), y1: +text.y1.toFixed(2), size: +text.size.toFixed(2), rotated: text.rotated, colour: text.colour })) };
    await writeFile(pageFile(out, number), JSON.stringify(record));
    const line = `page ${number}: words ${before} -> ${texts.length}; ${netlist.pins.length} pins, ${netlist.stats.parts} parts (${netlist.stats.unnamedParts} without a Ref Des), ${netlist.names.length} named lines, ${netlist.stats.unnumberedPins} pins without a number, name colour ${netlist.roles.name}, problems ${problems.length}`;
    console.log(line);
    await appendFile(path.join(out, "run.log"), `${new Date().toISOString()} ${JSON.stringify(record.whatIf)} ${line}\n`);
  }
  await pdf.destroy();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
