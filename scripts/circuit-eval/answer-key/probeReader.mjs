// For finding causes only (never for scores): the product's reader bundled with two observation points, so the
// decisions it makes on a page can be looked at (which words it takes as Ref Des, which part each goes to, each pin with
// the number it was given). src/ is not changed: the two lines are added to the text of circuitPdfNetlist.ts while bundling.
// usage: node scripts/circuit-eval/answer-key/probeReader.mjs --pdf <file.pdf> --page 6 --out <probe.json> [--near x,y,radius] [--drop <regex of words to leave out>]
//   x, y, radius in PDF points from the top left of the page: only parts, pins and words there are written.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { defaultBuildDir } from "./buildReader.mjs";
import { openPdf, parseArgs } from "./readPdf.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PROBES = [
  { after: "const owners = assignRefs(page.texts, refTexts, symbols, blocks, reach, groundShapes), takenRefs = new Set(owners.keys());",
    add: " globalThis.__circuitProbe?.(\"refs\", { typeWords, refTexts, refShaped, refSize, printedTimes, series, owners, symbols, blocks });" },
  { after: "for (const [shape, ref] of label) symbols.get(shape)!.ref = texts[ref].str;",
    add: " globalThis.__circuitProbe?.(\"assign\", { pairs, label, owner, texts });" },
  { after: "const structure = structureOf(page, { wire: roles.wire, pin: roles.pin, body: roles.body });",
    add: " globalThis.__circuitProbe?.(\"structure\", { page, structure, roles });" },
];

export async function buildProbeReader(outDir = defaultBuildDir) {
  await mkdir(outDir, { recursive: true });
  const outfile = path.join(outDir, "reader-probe.mjs");
  await build({
    entryPoints: [path.join(here, "productEntry.ts")], outfile, bundle: true, format: "esm", platform: "node", target: "node22", logLevel: "warning",
    alias: { "pdfjs-dist": "pdfjs-dist/legacy/build/pdf.mjs" }, external: ["pdfjs-dist/legacy/build/pdf.mjs"],
    plugins: [{ name: "probes", setup(builder) {
      builder.onLoad({ filter: /circuitPdfNetlist\.ts$/ }, async args => {
        let text = await readFile(args.path, "utf8");
        for (const probe of PROBES) {
          if (text.split(probe.after).length !== 2) throw new Error(`probe anchor not found exactly once: ${probe.after.slice(0, 60)}`);
          text = text.replace(probe.after, probe.after + probe.add);
        }
        return { contents: text, loader: "ts" };
      });
    } }],
  });
  return outfile;
}

const fix = number => +number.toFixed(2);

/** `drop`: a pattern of words to leave out before the page is read (to test what a word does to the reading). */
export async function probePage(pdf, pageNumber, drop) {
  const reader = await import(`${pathToFileURL(await buildProbeReader()).href}?t=${Date.now()}`);
  const seen = {};
  globalThis.__circuitProbe = (name, value) => { seen[name] = value; };
  let netlist;
  if (drop) {
    // The same steps readCircuitPdfNetlist takes, with the words left out in between.
    const vector = await reader.readCircuitVectorPage(pdf, pageNumber), [page] = reader.nameCircuitPageParts([{ ...vector, texts: vector.texts.filter(text => !drop.test(text.str.trim())) }]);
    netlist = reader.readCircuitPageNetlist(page, pageNumber);
  } else netlist = await reader.readCircuitPdfNetlist(pdf, pageNumber);
  globalThis.__circuitProbe = undefined;
  return { netlist, seen };
}

/** The probe's findings written plainly: parts with their pins, the Ref Des words and who took them. */
export function summarise({ netlist, seen }, near) {
  const { structure, page, roles } = seen.structure ?? {}, refs = seen.refs ?? {};
  if (!structure) return { netlist: { stats: netlist.stats, roles: netlist.roles }, note: "the reader stopped before reading the page's structure" };
  const inside = (x, y) => !near || Math.hypot(x - near[0], y - near[1]) <= near[2];
  const boxNear = box => !near || (box.x0 - near[2] <= near[0] && box.x1 + near[2] >= near[0] && box.y0 - near[2] <= near[1] && box.y1 + near[2] >= near[1]);
  const parts = [...structure.symbols].filter(([, symbol]) => boxNear(symbol)).map(([shape, symbol]) => ({ shape, ref: symbol.ref, box: [fix(symbol.x0), fix(symbol.y0), fix(symbol.x1), fix(symbol.y1)], outline: [fix(symbol.outline.x0), fix(symbol.outline.y0), fix(symbol.outline.x1), fix(symbol.outline.y1)],
    pins: symbol.pins.map(pin => ({ number: pin.number, outer: pin.outer.map(fix), inner: pin.inner.map(fix), line: structure.nets.find(pin.key), noConnect: structure.noConnect.has(pin) })) }));
  const loosePins = structure.pins.filter(pin => !pin.shape && inside(pin.outer[0], pin.outer[1])).map(pin => ({ number: pin.number, outer: pin.outer.map(fix), inner: pin.inner.map(fix) }));
  const words = page.texts.map((text, index) => ({ index, str: text.str, at: [fix(text.x0), fix(text.y0), fix(text.x1), fix(text.y1)], size: fix(text.size), colour: text.colour, rotated: text.rotated,
    usedAsPinNumber: structure.usedTexts.has(index), takenAsRef: structure.takenRefs.has(index), partLabel: structure.partLabels.has(index), symbolName: structure.symbolNames.has(text) })).filter(word => inside((word.at[0] + word.at[2]) / 2, (word.at[1] + word.at[3]) / 2));
  return { roles, scale: structure.scale, stats: netlist.stats, counts: { wires: structure.wires.length, pins: structure.pins.length, pinsWithoutPart: structure.pins.filter(pin => !pin.shape).length, parts: structure.symbols.size, grounds: structure.grounds.length, triangles: structure.triangles.length, freeEnds: structure.freeEnds.length },
    refWords: { usualSize: refs.refSize, typeWords: [...(refs.typeWords ?? [])], printedTimes: [...(refs.printedTimes ?? [])].filter(([, times]) => times > 1), taken: (refs.refTexts ?? []).length, shaped: (refs.refShaped ?? []).length,
      shapedButDropped: (refs.refShaped ?? []).filter(item => !(refs.refTexts ?? []).includes(item)).map(item => `${item.text.str}@${fix(item.text.x0)},${fix(item.text.y0)} size ${fix(item.text.size)}`).slice(0, 60),
      withoutPart: (refs.refTexts ?? []).filter(item => !refs.owners.has(item.index)).map(item => `${item.text.str}@${fix(item.text.x0)},${fix(item.text.y0)}`).slice(0, 80) },
    // How each Ref Des word was scored against the parts within reach (the lowest score takes the part first).
    refScores: (seen.assign?.pairs ?? []).map(pair => ({ word: seen.assign.texts[pair.ref].str, shape: pair.shape, gap: fix(pair.gap), score: fix(pair.score), side: pair.side, kind: pair.kind, won: seen.assign.label.get(pair.shape) === pair.ref })),
    parts, loosePins, words,
    // Every wire with the line it is on ("w" + its place in the list is how the reader keys a wire).
    wires: near ? undefined : structure.wires.map((wire, index) => [fix(wire.x1), fix(wire.y1), fix(wire.x2), fix(wire.y2), structure.nets.find(`w${index}`)]),
    freeEnds: near ? undefined : structure.freeEnds.map(end => [fix(end.x), fix(end.y), structure.nets.find(`w${end.wire}`)]) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.page || !args.out) { console.error("usage: probeReader.mjs --pdf <file.pdf> --page N --out <probe.json> [--near x,y,radius] [--drop <regex of words to leave out>]"); process.exit(2); }
  const pdf = await openPdf(path.resolve(args.pdf));
  const result = summarise(await probePage(pdf, Number(args.page), args.drop ? new RegExp(`^(?:${args.drop})$`) : undefined), args.near ? String(args.near).split(",").map(Number) : null);
  await mkdir(path.dirname(path.resolve(args.out)), { recursive: true });
  await writeFile(path.resolve(args.out), JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ counts: result.counts, stats: result.stats, refWords: result.refWords, parts: result.parts?.length, words: result.words?.length }, null, 1));
  await pdf.destroy();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
