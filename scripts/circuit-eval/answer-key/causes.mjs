// Groups the answer-key errors by root cause, by rule: every error case of errors.json and every pin of the key that was
// not read gets one cause, from what the reader decided on that page (probeReader.mjs) and from the key.
// usage: node scripts/circuit-eval/answer-key/causes.mjs --pdf <file.pdf> --key <key.json> --reading <folder> --errors <errors.json> --out <folder>
//   writes causes.json (totals, per case, per unread pin) and causes-counts.md into <folder>; probes are kept in <folder>/probes-all.
// The rules only describe what was seen in the cases looked at by eye; they change no reading and no score.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { openPdf, parseArgs, exists, loadReader } from "./readPdf.mjs";
import { probePage, summarise } from "./probeReader.mjs";
import { keyBySheet, loadReading, OPEN_NET } from "./score.mjs";

const upper = text => String(text).toUpperCase();
export const CAUSES = {
  "pin-letters": "Pin numbers that are letters only (G / D / S, K / A, C / B / E) are never read as pin numbers",
  "pin-shape": "Pin numbers of other shapes (three letters and digits, with a dash or an underscore) are not read as pin numbers",
  "pinword-as-ref": "A pin's own word shaped like a Ref Des (a pin number that was not accepted, or a pin name) takes the part as its Ref Des; the real Ref Des stays without a part",
  "ref-size": "The sheet's real Ref Des are dropped as too small when larger words shaped like Ref Des (block titles) outnumber them",
  "ref-joined": "Ref Des and value come as one string from the text layer and are not taken apart",
  "ref-shape": "A Ref Des of five letters or more is not taken as a Ref Des",
  "ref-inside": "A Ref Des printed within the box of its own symbol (three pins or more) is taken as a pin name",
  "ref-swapped": "Two neighbouring parts get each other's Ref Des",
  "symbol-unseen": "No pins are seen at the part (its pins are not drawn in the pin ink)",
  "pin-unseen": "A pin of a part that was formed is not seen, or its number is not put on it",
  "name-slash": "A line name with a slash is taken as a pin name, never as a line name",
  "name-plain": "A line name that is a plain word is a name only in the one name colour voted for the sheet",
  "name-refshaped": "A line name shaped like a Ref Des is not a name; at a power symbol it loses its last letter",
  "name-vertical": "A name printed beside a vertical line is not read as that line's: it goes to a free line end near it, or is lost",
  "name-stub": "A name longer than the short piece of line it sits on is not put on it",
  "name-as-part-label": "A name on a line is taken as the label block of the Ref Des printed next to it",
  "name-sentence": "A name with a pin letter right after it on its baseline is dropped as a sentence",
  "power-on-pin": "The name of a power symbol placed straight on a pin goes to a free line end near it",
  "alias": "Not an error: the drawing prints a second name on the same net",
  "other": "Not explained by a rule",
};

// (`likeRef`: the product's own circuitTokenType calls the word a Ref Des.)
const shapeOf = (number, likeRef) => /^\d+$/.test(number) ? "digits" : /^[A-Z]+$/.test(number) ? "letters only" : /[-_]/.test(number) ? "with dash or underscore"
  : /^[A-Z]{1,2}\d{1,2}$/.test(number) ? "1-2 letters + 1-2 digits" : likeRef ? "shaped like a Ref Des, longer (3 letters and digits)" : "letters and digits, not shaped like a Ref Des";
const boxToSegment = (box, wire) => {
  const [x1, y1, x2, y2] = wire, xa = Math.min(x1, x2), xb = Math.max(x1, x2), ya = Math.min(y1, y2), yb = Math.max(y1, y2);
  return Math.hypot(Math.max(0, box[0] - xb, xa - box[2]), Math.max(0, box[1] - yb, ya - box[3]));
};
const boxToPoint = (box, x, y) => Math.hypot(Math.max(0, box[0] - x, x - box[2]), Math.max(0, box[1] - y, y - box[3]));
const boxGap = (a, b) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));

async function probes(pdfFile, folder, pages) {
  const all = new Map();
  await mkdir(folder, { recursive: true });
  let pdf = null;
  for (const page of pages) {
    const file = path.join(folder, `page-${String(page).padStart(3, "0")}.json`);
    if (!await exists(file)) {
      pdf ??= await openPdf(pdfFile);
      await writeFile(file, JSON.stringify(summarise(await probePage(pdf, page))));
    }
    all.set(page, JSON.parse(await readFile(file, "utf8")));
  }
  await pdf?.destroy();
  return all;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.pdf || !args.key || !args.reading || !args.errors || !args.out) { console.error("usage: see the top of causes.mjs"); process.exit(2); }
  const key = JSON.parse(await readFile(path.resolve(args.key), "utf8")), records = (await loadReading(path.resolve(args.reading))).filter(record => record.ok);
  const errors = JSON.parse(await readFile(path.resolve(args.errors), "utf8")), out = path.resolve(args.out);
  const reader = await loadReader(), sheets = keyBySheet(key);
  const probed = await probes(path.resolve(args.pdf), path.join(out, "probes-all"), records.map(record => record.page));
  const refKey = word => reader.circuitNameKey(word)?.key ?? upper(word);
  const cases = [], unreadPins = [], shapes = {}, partCause = new Map();

  // --- why a part of the key was not formed ---
  const whyNotFormed = (record, probe, part) => {
    const words = (probe.words ?? []).filter(word => upper(word.str).split(/\s+/).some(piece => piece === part.ref || part.sections.some(section => piece === part.ref + section.letter)));
    const exact = words.filter(word => !/\s/.test(word.str.trim()));
    if (!exact.length) return words.length ? "ref-joined" : "other";
    if (exact.every(word => reader.circuitTokenType(word.str) !== "refdes")) return "ref-shape";
    const dropped = new Set((probe.refWords?.shapedButDropped ?? []).map(text => text.split("@")[0]));
    // A title that happens to hold the number (larger letters) is not the part's own print of it.
    const own = exact.filter(word => !/_|\s/.test(word.str)).sort((a, b) => a.size - b.size)[0];
    if (dropped.has(own.str)) return "ref-size";
    const pinWords = new Set(part.pins.flatMap(pin => [upper(pin.number), upper(pin.name)]));
    const near = (probe.parts ?? []).map(symbol => ({ symbol, gap: boxGap(own.at, symbol.box) })).filter(item => item.gap <= 6).sort((a, b) => a.gap - b.gap);
    if (near.some(item => item.symbol.ref && pinWords.has(upper(item.symbol.ref)))) return "pinword-as-ref";
    const [cx, cy] = [(own.at[0] + own.at[2]) / 2, (own.at[1] + own.at[3]) / 2];
    if (near.some(item => !item.symbol.ref && item.symbol.pins.length >= 3 && cx > item.symbol.outline[0] && cx < item.symbol.outline[2] && cy > item.symbol.outline[1] && cy < item.symbol.outline[3])) return "ref-inside";
    if (near.some(item => item.symbol.ref && key.parts[refKey(item.symbol.ref)] && refKey(item.symbol.ref) !== part.ref)) return "ref-swapped";
    if (!near.some(item => item.symbol.pins.length)) return "symbol-unseen";
    return "other";
  };

  for (const record of records) {
    const sheet = sheets.get(record.page), probe = probed.get(record.page);
    if (!sheet) continue;
    const pinsOf = new Map(), drawn = new Set((record.netlist.drawn ?? []).map(item => item.ref));
    for (const pin of record.netlist.pins) pinsOf.set(pin.ref, [...(pinsOf.get(pin.ref) ?? []), pin]);
    for (const part of sheet.values()) {
      const formed = drawn.has(part.ref) || pinsOf.has(part.ref), read = new Set((pinsOf.get(part.ref) ?? []).map(pin => pin.pin));
      let cause = null;
      if (!formed) { cause = whyNotFormed(record, probe, part); partCause.set(`${record.page}:${part.ref}`, cause); }
      const symbol = (probe.parts ?? []).find(item => item.ref && refKey(item.ref) === part.ref);
      for (const pin of part.pins) {
        const shape = shapeOf(upper(pin.number), reader.circuitTokenType(pin.number) === "refdes"), entry = shapes[shape] ??= { key: 0, read: 0 };
        entry.key++;
        if (read.has(pin.number)) { entry.read++; continue; }
        const why = shape === "letters only" ? "pin-letters" : shape.startsWith("shaped like a Ref Des") || shape === "with dash or underscore" ? "pin-shape" : cause ?? "pin-unseen";
        unreadPins.push({ page: record.page, ref: part.ref, pin: pin.number, name: pin.name, net: pin.net, shape, partFormed: formed, cause: why, unnumberedPinsOfPart: symbol ? symbol.pins.filter(item => !item.number).length : null });
      }
    }
  }

  // --- names: where the word is printed, relative to the line that should carry it ---
  const lineRoots = (record, probe) => {
    const roots = new Map(), byPin = new Map();
    for (const symbol of probe.parts ?? []) if (symbol.ref) for (const pin of symbol.pins) if (pin.number) byPin.set(`${refKey(symbol.ref)}.${pin.number}`, pin);
    for (const pin of record.netlist.pins) { const at = byPin.get(`${pin.ref}.${pin.pin}`); if (at && !roots.has(pin.net)) roots.set(pin.net, { root: at.line, pins: [] }); if (at) roots.get(pin.net).pins.push(at); }
    return roots;
  };
  const whyNameMissing = (record, probe, item, roots) => {
    const net = item.key.net, wanted = upper(net);
    if (/[/()]/.test(net)) return "name-slash";
    const type = reader.circuitTokenType(net);
    if (type === "refdes") return "name-refshaped";
    const line = roots.get(item.read.line), wires = line ? (probe.wires ?? []).filter(wire => wire[4] === line.root) : [];
    const words = (probe.words ?? []).filter(word => upper(word.str) === wanted && !word.symbolName);
    // A plain word is a name only in the sheet's name colour: printed in another colour it was never a candidate.
    if (type !== "net" && !words.some(word => word.colour === probe.roles?.name)) return "name-plain";
    const gapTo = word => Math.min(...wires.map(wire => boxToSegment(word.at, wire)), ...(line?.pins ?? []).map(pin => boxToPoint(word.at, pin.outer[0], pin.outer[1])), Infinity);
    const word = words.map(entry => ({ entry, gap: gapTo(entry) })).sort((a, b) => a.gap - b.gap)[0];
    if (!word || word.gap > 30) {
      // A plain word in another colour than the sheet's name colour stands on this line: the second name of the net, which would have joined it to the piece that carries the key's name.
      const plain = (probe.words ?? []).some(entry => !entry.symbolName && !entry.usedAsPinNumber && !entry.rotated && reader.circuitTokenType(entry.str) === "other" && entry.colour !== probe.roles?.name
        && wires.some(wire => Math.abs(wire[1] - wire[3]) < 0.05 && wire[1] >= entry.at[1] - 4.5 && wire[1] <= entry.at[3] + 4.5 && (entry.at[0] + entry.at[2]) / 2 >= Math.min(wire[0], wire[2]) - 1 && (entry.at[0] + entry.at[2]) / 2 <= Math.max(wire[0], wire[2]) + 1));
      if (!item.read.names.length && plain) return "name-plain";
      // The line already has a name and the key's name stands elsewhere on the sheet: two names of one net.
      if (item.read.names.length) return "alias";
      // The key's name stands at a power symbol somewhere, and this line's pin has one placed straight on it.
      const power = (probe.words ?? []).filter(entry => upper(entry.str) === wanted && !entry.symbolName && !entry.partLabel).map(entry => Math.min(...(line?.pins ?? []).map(pin => boxToPoint(entry.at, pin.outer[0], pin.outer[1])), Infinity)).sort((a, b) => a - b)[0];
      return power !== undefined && power <= 22 && !wires.length ? "power-on-pin" : "other";
    }
    const text = word.entry;
    if (text.partLabel) return "name-as-part-label";
    if (!wires.length && word.gap <= 22) return "power-on-pin";
    const size = text.size, sentence = (probe.words ?? []).some(other => other !== text && /^[A-Z]$/.test(other.str.trim()) && !other.usedAsPinNumber && other.rotated === text.rotated && Math.abs(other.at[3] - text.at[3]) <= size * 0.3
      && Math.max(other.at[0] - text.at[2], text.at[0] - other.at[2]) >= -0.5 && Math.max(other.at[0] - text.at[2], text.at[0] - other.at[2]) <= size * 0.8);
    if (sentence) return "name-sentence";
    const cx = (text.at[0] + text.at[2]) / 2, cy = (text.at[1] + text.at[3]) / 2;
    const level = wires.filter(wire => Math.abs(wire[1] - wire[3]) < 0.05 && !text.rotated && wire[1] >= text.at[1] - 4.5 && wire[1] <= text.at[3] + 4.5);
    const under = level.filter(wire => cx >= Math.min(wire[0], wire[2]) - 1 && cx <= Math.max(wire[0], wire[2]) + 1);
    if (under.length) return item.read.names.length ? "alias" : "other";
    if (level.some(wire => Math.min(wire[0], wire[2]) <= text.at[2] && Math.max(wire[0], wire[2]) >= text.at[0])) return "name-stub";
    const upright = wires.filter(wire => Math.abs(wire[0] - wire[2]) < 0.05 && !text.rotated && cy >= Math.min(wire[1], wire[3]) - 2 && cy <= Math.max(wire[1], wire[3]) + 2 && boxToSegment(text.at, wire) <= 8);
    if (upright.length) return "name-vertical";
    return item.read.names.length ? "alias" : "other";
  };

  const byPageNet = new Map();
  for (const record of records) {
    const probe = probed.get(record.page), roots = lineRoots(record, probe), sheet = sheets.get(record.page) ?? new Map();
    const mine = errors.filter(error => error.page === record.page);
    const pinNumbers = new Set([...sheet.values()].flatMap(part => part.pins.map(pin => upper(pin.number).replace(/-/g, "_"))));
    for (const item of mine.filter(error => error.kind === "name-missing")) { const cause = whyNameMissing(record, probe, item, roots); cases.push({ id: item.id, page: item.page, kind: item.kind, cause, what: `${item.key.net} on ${item.read.pins.slice(0, 3).join(",")}` }); const list = byPageNet.get(`${item.page}:${upper(item.key.net)}`) ?? []; list.push(cause); byPageNet.set(`${item.page}:${upper(item.key.net)}`, list); }
    const firstReal = list => list?.find(cause => cause !== "alias" && cause !== "other") ?? list?.[0];
    for (const item of mine) {
      if (item.kind === "name-missing") continue;
      let cause = "other", what = item.ref ?? "";
      if (item.kind === "part-not-formed") { cause = partCause.get(`${item.page}:${item.ref}`) ?? "other"; what = `${item.ref} (${item.key.pins} pins)`; }
      else if (item.kind === "part-formed-no-pins") { cause = item.key.pins.every(number => /^[A-Z]+$/.test(number)) ? "pin-letters" : "pin-shape"; what = `${item.ref} pins ${item.key.pins.join("/")}`; }
      else if (item.kind === "ref-not-in-key") { cause = "pinword-as-ref"; what = `${item.ref}: ${item.key.is}`; }
      else if (item.kind === "pins-not-read") { const kinds = new Set(item.pins.map(number => shapeOf(upper(number), reader.circuitTokenType(number) === "refdes"))); cause = kinds.has("letters only") ? "pin-letters" : kinds.has("with dash or underscore") || [...kinds].some(kind => kind.startsWith("shaped like a Ref Des")) ? "pin-shape" : "pin-unseen"; what = `${item.ref} pins ${item.pins.join(",")}`; }
      else if (item.kind === "pin-number-not-in-key") { cause = "pin-letters"; what = `${item.ref}.${item.pin} guessed`; }
      else if (item.kind === "false-join") {
        const others = mine.filter(other => other.kind === "false-join" && other !== item);
        const swapped = others.some(other => key.pinNet[`${other.ref}.${item.pin}`] === item.key.restOfLineIsOn || key.pinNet[`${other.ref}.${other.pin}`] === item.key.areOn);
        cause = swapped ? "ref-swapped" : "other"; what = `${item.key.thesePins.join(",")} with ${item.read.with.join(",")}`;
      }
      else if (item.kind === "net-apart") { cause = firstReal(byPageNet.get(`${item.page}:${upper(item.key.net)}`)) ?? "other"; what = item.key.net; }
      else if (item.kind === "name-unknown" || item.kind === "name-not-a-net") {
        const name = upper(item.read.name), net = upper(item.key.net ?? "");
        cause = net && net.startsWith(name) && net.length === name.length + 1 ? "name-refshaped" : pinNumbers.has(name) ? "pin-shape" : "alias";
        what = `${item.read.name} (key: ${item.key.net ?? "no pins"})`;
      }
      else if (item.kind === "name-of-another-net") { cause = firstReal(byPageNet.get(`${item.page}:${upper(item.read.name)}`)) ?? "other"; what = `${item.read.name} on the line of ${item.key.net}`; }
      cases.push({ id: item.id, page: item.page, kind: item.kind, cause, what });
    }
  }
  cases.sort((a, b) => a.id - b.id);
  const totals = {};
  for (const cause of Object.keys(CAUSES)) totals[cause] = { title: CAUSES[cause], cases: 0, byKind: {}, unreadPins: 0, examples: [] };
  for (const item of cases) { const total = totals[item.cause]; total.cases++; total.byKind[item.kind] = (total.byKind[item.kind] ?? 0) + 1; if (total.examples.length < 6 && !total.examples.some(example => example.page === item.page && example.kind === item.kind)) total.examples.push({ id: item.id, page: item.page, kind: item.kind, what: item.what }); }
  for (const pin of unreadPins) totals[pin.cause].unreadPins++;
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "causes.json"), JSON.stringify({ pinNumberShapes: shapes, totals, cases, unreadPins }, null, 1));
  const lines = ["# Errors by root cause (counted by rule)", "", "| cause | error cases | pins of the key not read | by kind |", "|---|---|---|---|",
    ...Object.entries(totals).filter(([, total]) => total.cases || total.unreadPins).sort((a, b) => (b[1].unreadPins + b[1].cases) - (a[1].unreadPins + a[1].cases)).map(([cause, total]) => `| ${cause}: ${total.title} | ${total.cases} | ${total.unreadPins} | ${Object.entries(total.byKind).map(([kind, count]) => `${kind} ${count}`).join(", ")} |`),
    "", "## Pin numbers of the key by shape", "", "| shape | pins in the key | read | share |", "|---|---|---|---|",
    ...Object.entries(shapes).map(([shape, entry]) => `| ${shape} | ${entry.key} | ${entry.read} | ${(100 * entry.read / entry.key).toFixed(1)}% |`), ""];
  await writeFile(path.join(out, "causes-counts.md"), lines.join("\n"));
  console.log(lines.join("\n"));
  console.log(`open net "${OPEN_NET}" is left out of the split and name counts`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
