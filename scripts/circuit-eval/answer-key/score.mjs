// Scores what the product's reader read from a schematic PDF against the netlist of the same design (the answer key).
// usage: node scripts/circuit-eval/answer-key/score.mjs --key <key.json> --reading <folder from readPdf.mjs> --out <folder>
//   writes scores.json, scores.md and errors.json into <folder> (keep it under tmp/codex-circuit-eval/).
// Nothing here reads a drawing: it only compares the saved reading (readPdf.mjs) with the key (parsePst.mjs).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { parseArgs } from "./readPdf.mjs";

const upper = text => String(text).toUpperCase();
/** A net whose pins are left open on purpose: the design ties them to one net of this name. */
export const OPEN_NET = "NC";
const unionBox = boxes => {
  const list = boxes.filter(Boolean);
  if (!list.length) return null;
  const x0 = Math.min(...list.map(box => box.x)), y0 = Math.min(...list.map(box => box.y)), x1 = Math.max(...list.map(box => box.x + box.width)), y1 = Math.max(...list.map(box => box.y + box.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};
const round = box => box && { x: +box.x.toFixed(4), y: +box.y.toFixed(4), width: +box.width.toFixed(4), height: +box.height.toFixed(4) };

export async function loadReading(folder) {
  const files = (await readdir(path.join(folder, "reading"))).filter(name => /^page-\d+\.json$/.test(name)).sort();
  const pages = [];
  for (const name of files) pages.push(JSON.parse(await readFile(path.join(folder, "reading", name), "utf8")));
  return pages;
}

/** The key seen sheet by sheet: which parts (sections) each sheet draws and which of their pins. */
export function keyBySheet(key) {
  const sheets = new Map();
  for (const [ref, part] of Object.entries(key.parts)) {
    for (const section of part.sections) {
      if (!sheets.has(section.page)) sheets.set(section.page, new Map());
      const sheet = sheets.get(section.page);
      if (!sheet.has(ref)) sheet.set(ref, { ref, sections: [], pins: [] });
      sheet.get(ref).sections.push(section);
    }
    for (const [number, pin] of Object.entries(part.pins)) {
      const section = part.sections.find(item => item.number === pin.section) ?? part.sections[0];
      sheets.get(section.page).get(ref).pins.push({ number, name: pin.name, net: pin.net });
    }
  }
  return sheets;
}

class Union {
  constructor() { this.parent = new Map(); }
  find(item) { let root = item; while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root); this.parent.set(item, root); return root; }
  join(a, b) { const one = this.find(a), two = this.find(b); if (one !== two) this.parent.set(one, two); }
}

export function scorePage(record, key, sheet, netNames) {
  const { netlist, texts, width, height } = record, page = record.page;
  const errors = [], add = (kind, detail) => errors.push({ page, kind, ...detail });
  const wordBoxes = new Map();
  for (const text of texts) for (const word of upper(text.str).split(/\s+/)) if (word && !wordBoxes.has(word)) wordBoxes.set(word, { x: text.x0 / width, y: text.y0 / height, width: (text.x1 - text.x0) / width, height: (text.y1 - text.y0) / height });
  // The part's own print of its number (a string of its own) before a title or a note that happens to hold it.
  const ownBoxes = new Map();
  for (const text of texts) { const word = upper(text.str.trim()); if (!/\s/.test(word) && !ownBoxes.has(word)) ownBoxes.set(word, { x: text.x0 / width, y: text.y0 / height, width: (text.x1 - text.x0) / width, height: (text.y1 - text.y0) / height }); }
  const placeOf = part => { for (const boxes of [ownBoxes, wordBoxes]) for (const section of part.sections) { const box = boxes.get(part.ref + section.letter) ?? boxes.get(part.ref); if (box) return box; } return null; };
  const keyParts = sheet ?? new Map();
  // What the reader formed.
  const drawn = new Map(), pinsOf = new Map();
  for (const item of netlist.drawn ?? []) drawn.set(item.ref, [...(drawn.get(item.ref) ?? []), item]);
  for (const pin of netlist.pins) pinsOf.set(pin.ref, [...(pinsOf.get(pin.ref) ?? []), pin]);
  const readRefs = new Set([...drawn.keys(), ...pinsOf.keys()]);
  const partBox = ref => unionBox([...(drawn.get(ref) ?? []).map(item => item.box), ...(pinsOf.get(ref) ?? []).map(pin => pin.box)]);
  const lineNames = new Map((netlist.names ?? []).map(item => [item.net, item.names]));
  const score = { page, problems: record.problems ?? [], stats: netlist.stats, roles: netlist.roles,
    parts: { key: keyParts.size, printed: 0, formed: 0, formedNoPins: 0 },
    wrongRefs: { notInKey: 0, otherSheet: 0, twice: 0, pinsDoNotFit: 0 },
    pins: { key: 0, read: 0, ofFormedParts: 0, readTwice: 0, numberNotInKey: 0, ofOtherSection: 0, guessed: 0, unnumbered: netlist.stats?.unnumberedPins ?? 0, readTotal: netlist.pins.length },
    lines: { withPins: 0, falseJoinLines: 0, falseJoinPins: 0, falseJoinPairs: 0, checkedPairs: 0 },
    nets: { withTwoPins: 0, oneLine: 0, joinedByName: 0, apart: 0, apartByWrongPin: 0, openNetSkipped: 0 },
    names: { linesNamed: 0, checked: 0, right: 0, otherNet: 0, unknown: 0, noPinsKnown: 0, noPinsUnknown: 0, missing: 0, notPrinted: 0 },
    noConnect: { marked: 0, markedRight: 0, markedWrong: 0, keyOpenRead: 0, keyOpenMarked: 0 } };

  // --- parts and pins ---
  const identity = new Map();   // "REF.PIN" -> the reader's pins carrying it on this sheet
  for (const part of keyParts.values()) {
    const printed = Boolean(placeOf(part)), formed = readRefs.has(part.ref), read = pinsOf.get(part.ref) ?? [];
    if (printed) score.parts.printed++;
    score.pins.key += part.pins.length;
    if (!formed) { add("part-not-formed", { ref: part.ref, key: { pins: part.pins.length, value: key.parts[part.ref].value, printed }, read: null, box: round(placeOf(part)) }); continue; }
    score.parts.formed++;
    score.pins.ofFormedParts += part.pins.length;
    if (!read.length) { score.parts.formedNoPins++; add("part-formed-no-pins", { ref: part.ref, key: { pins: part.pins.map(pin => pin.number) }, read: { pinsDrawn: (drawn.get(part.ref) ?? []).map(item => item.pins) }, box: round(partBox(part.ref) ?? placeOf(part)) }); }
    const numbers = new Map(part.pins.map(pin => [pin.number, pin])), all = key.parts[part.ref].pins, missing = [];
    for (const pin of part.pins) {
      const found = read.filter(item => item.pin === pin.number);
      if (found.length) { score.pins.read++; identity.set(`${part.ref}.${pin.number}`, found); if (found.length > 1) { score.pins.readTwice++; add("pin-read-twice", { ref: part.ref, pin: pin.number, read: { times: found.length, boxes: found.map(item => round(item.box)) }, key: { net: pin.net }, box: round(unionBox(found.map(item => item.box))) }); } }
      else missing.push(pin);
    }
    if (missing.length && read.length) add("pins-not-read", { ref: part.ref, pins: missing.map(pin => pin.number), key: { pins: part.pins.length, names: missing.slice(0, 12).map(pin => `${pin.number}:${pin.name}`) }, read: { pins: read.map(item => item.pin) }, box: round(partBox(part.ref)) });
    let misfit = false;
    for (const item of read) {
      if (item.guessed) score.pins.guessed++;
      if (numbers.has(item.pin)) continue;
      misfit = true;
      if (all[item.pin]) { score.pins.ofOtherSection++; add("pin-of-other-section", { ref: part.ref, pin: item.pin, read: { line: item.net }, key: { section: all[item.pin].section, net: all[item.pin].net }, box: round(item.box) }); }
      else { score.pins.numberNotInKey++; add("pin-number-not-in-key", { ref: part.ref, pin: item.pin, read: { line: item.net, names: lineNames.get(item.net) ?? [], guessed: Boolean(item.guessed) }, key: { numbers: part.pins.map(pin => pin.number).slice(0, 40) }, box: round(item.box) }); }
    }
    if (misfit) score.wrongRefs.pinsDoNotFit++;
    const copies = (drawn.get(part.ref) ?? []).length;
    if (copies > part.sections.length) { score.wrongRefs.twice++; add("ref-on-more-parts", { ref: part.ref, read: { parts: copies, pinsEach: (drawn.get(part.ref) ?? []).map(item => item.pins) }, key: { sections: part.sections.length }, box: round(partBox(part.ref)) }); }
  }
  // --- parts the reader named with something that is not a part of this sheet ---
  const pinWordOwner = new Map();
  for (const part of keyParts.values()) for (const pin of part.pins) { if (!pinWordOwner.has(upper(pin.number))) pinWordOwner.set(upper(pin.number), `number of ${part.ref}`); if (!pinWordOwner.has(upper(pin.name))) pinWordOwner.set(upper(pin.name), `pin name of ${part.ref}`); }
  for (const ref of readRefs) {
    if (keyParts.has(ref)) continue;
    const elsewhere = key.parts[ref], pins = pinsOf.get(ref) ?? [];
    const detail = { ref, read: { pins: pins.map(pin => pin.pin), partsDrawn: (drawn.get(ref) ?? []).length }, key: { is: pinWordOwner.get(ref) ?? (elsewhere ? `a part of sheet ${elsewhere.sections.map(section => section.page).join(",")}` : "nothing in the netlist") }, box: round(partBox(ref)) };
    if (elsewhere) { score.wrongRefs.otherSheet++; add("ref-of-another-sheet", detail); } else { score.wrongRefs.notInKey++; add("ref-not-in-key", detail); }
  }

  // --- lines: pins the reader joins although the key has them on different nets ---
  const lines = new Map();
  for (const pin of netlist.pins) {
    const net = key.pinNet[`${pin.ref}.${pin.pin}`];
    if (net === undefined || !keyParts.has(pin.ref)) continue;
    lines.set(pin.net, [...(lines.get(pin.net) ?? []), { ref: pin.ref, pin: pin.pin, net, box: pin.box, guessed: Boolean(pin.guessed) }]);
  }
  const majority = new Map();
  for (const [line, pins] of lines) {
    score.lines.withPins++;
    const groups = new Map();
    for (const pin of pins) groups.set(pin.net, [...(groups.get(pin.net) ?? []), pin]);
    const names = (lineNames.get(line) ?? []).map(upper);
    const ranked = [...groups].sort((a, b) => b[1].length - a[1].length || Number(names.includes(upper(b[0]))) - Number(names.includes(upper(a[0]))));
    majority.set(line, ranked[0][0]);
    score.lines.checkedPairs += pins.length * (pins.length - 1) / 2;
    if (groups.size < 2) continue;
    const pairs = (pins.length ** 2 - [...groups.values()].reduce((sum, group) => sum + group.length ** 2, 0)) / 2;
    score.lines.falseJoinLines++; score.lines.falseJoinPairs += pairs; score.lines.falseJoinPins += pins.length - ranked[0][1].length;
    for (const [net, group] of ranked.slice(1)) {
      // A pin numbered with its neighbour's number shows as a join too: does another pin of the part belong on this line?
      const hints = group.map(pin => { const other = Object.entries(key.parts[pin.ref].pins).find(([, item]) => item.net === ranked[0][0]); return other ? `${pin.ref}.${other[0]} is on ${ranked[0][0]} in the key` : null; }).filter(Boolean);
      add("false-join", { ref: group[0].ref, pin: group[0].pin, read: { line, names: lineNames.get(line) ?? [], pinsOnLine: pins.length, with: ranked[0][1].slice(0, 8).map(pin => `${pin.ref}.${pin.pin}`) },
        key: { thesePins: group.map(pin => `${pin.ref}.${pin.pin}`), areOn: net, restOfLineIsOn: ranked[0][0], tie: ranked[0][1].length === group.length }, hints, box: round(unionBox(group.map(pin => pin.box))), boxes: group.slice(0, 6).map(pin => round(pin.box)), otherBox: round(unionBox(ranked[0][1].slice(0, 6).map(pin => pin.box))) });
    }
  }
  // --- nets of the key with two read pins or more on this sheet: one line, joined by a shared name, or apart ---
  const byNet = new Map();
  for (const [line, pins] of lines) for (const pin of pins) { if (!byNet.has(pin.net)) byNet.set(pin.net, new Map()); const of = byNet.get(pin.net); of.set(line, [...(of.get(line) ?? []), pin]); }
  const printedWords = new Set(wordBoxes.keys());
  for (const [net, onLines] of byNet) {
    const count = [...onLines.values()].reduce((sum, pins) => sum + pins.length, 0);
    if (count < 2) continue;
    if (net === OPEN_NET) { score.nets.openNetSkipped++; continue; }
    score.nets.withTwoPins++;
    if (onLines.size === 1) { score.nets.oneLine++; continue; }
    const union = new Union();
    for (const line of onLines.keys()) for (const name of lineNames.get(line) ?? []) union.join(`line:${line}`, `name:${name}`);
    const groups = new Map();
    for (const line of onLines.keys()) { const root = union.find(`line:${line}`); groups.set(root, [...(groups.get(root) ?? []), line]); }
    if (groups.size === 1) { score.nets.joinedByName++; continue; }
    // Lines where this net is only a visitor (a wrongly numbered pin) are a by-product of that error, not a split of their own.
    const own = [...groups.values()].filter(group => group.some(line => majority.get(line) === net));
    if (own.length < 2) { score.nets.apartByWrongPin++; continue; }
    score.nets.apart++;
    const pieces = [...groups.values()].map(group => ({ lines: group, names: [...new Set(group.flatMap(line => lineNames.get(line) ?? []))], pins: group.flatMap(line => onLines.get(line)).slice(0, 8).map(pin => `${pin.ref}.${pin.pin}`), box: round(unionBox(group.flatMap(line => onLines.get(line)).slice(0, 8).map(pin => pin.box))) }));
    const unnamed = pieces.filter(piece => !piece.names.map(upper).includes(upper(net)));
    add("net-apart", { ref: unnamed[0]?.pins[0]?.split(".")[0] ?? pieces[0].pins[0].split(".")[0], read: { pieces: pieces.length, piecesWithoutTheName: unnamed.length, detail: pieces.slice(0, 8) }, key: { net, pinsReadHere: count, namePrintedOnSheet: printedWords.has(upper(net)) }, box: (unnamed[0] ?? pieces[0]).box });
  }
  // --- names ---
  const netNameSet = netNames;
  for (const [line, names] of lineNames) {
    score.names.linesNamed++;
    const pins = lines.get(line) ?? [], nets = new Set(pins.map(pin => upper(pin.net)));
    for (const name of names) {
      if (!pins.length) { if (netNameSet.has(upper(name))) score.names.noPinsKnown++; else { score.names.noPinsUnknown++; add("name-not-a-net", { ref: null, read: { line, name, pinsOnLine: 0 }, key: { net: null }, box: round(wordBoxes.get(upper(name)) ?? null) }); } continue; }
      score.names.checked++;
      if (nets.has(upper(name))) { score.names.right++; continue; }
      const detail = { ref: pins[0].ref, pin: pins[0].pin, read: { line, name, allNames: names, pins: pins.slice(0, 8).map(pin => `${pin.ref}.${pin.pin}`) }, key: { net: majority.get(line), nameIsAnotherNet: netNameSet.has(upper(name)) }, box: round(unionBox(pins.slice(0, 6).map(pin => pin.box))), nameBox: round(wordBoxes.get(upper(name)) ?? null) };
      if (netNameSet.has(upper(name))) { score.names.otherNet++; add("name-of-another-net", detail); } else { score.names.unknown++; add("name-unknown", detail); }
    }
  }
  for (const [line, pins] of lines) {
    const net = majority.get(line);
    if (net === OPEN_NET || (lineNames.get(line) ?? []).map(upper).includes(upper(net))) continue;
    if (!printedWords.has(upper(net))) { score.names.notPrinted++; continue; }
    score.names.missing++;
    add("name-missing", { ref: pins[0].ref, pin: pins[0].pin, read: { line, names: lineNames.get(line) ?? [], pins: pins.slice(0, 8).map(pin => `${pin.ref}.${pin.pin}`) }, key: { net }, box: round(unionBox(pins.slice(0, 6).map(pin => pin.box))), nameBox: round(wordBoxes.get(upper(net)) ?? null) });
  }
  // --- no-connect marks ---
  for (const pin of netlist.pins) {
    const net = key.pinNet[`${pin.ref}.${pin.pin}`];
    if (net === undefined || !keyParts.has(pin.ref)) continue;
    if (net === OPEN_NET) { score.noConnect.keyOpenRead++; if (pin.noConnect) score.noConnect.keyOpenMarked++; }
    if (!pin.noConnect) continue;
    score.noConnect.marked++;
    if (net === OPEN_NET) score.noConnect.markedRight++;
    else { score.noConnect.markedWrong++; add("no-connect-on-joined-pin", { ref: pin.ref, pin: pin.pin, read: { noConnect: true, line: pin.net }, key: { net, pinsOnNet: key.nets[net].length }, box: round(pin.box) }); }
  }
  return { score, errors };
}

const sum = (pages, pick) => pages.reduce((total, page) => total + (pick(page) ?? 0), 0);
const share = (part, whole) => whole ? `${(100 * part / whole).toFixed(1)}%` : "–";

export function totals(pages) {
  const total = {};
  for (const group of ["parts", "wrongRefs", "pins", "lines", "nets", "names", "noConnect"]) {
    total[group] = {};
    for (const field of Object.keys(pages[0][group])) total[group][field] = sum(pages, page => page[group][field]);
  }
  total.pages = { all: pages.length, withParts: pages.filter(page => page.parts.key).length, readerSaysUnreadable: pages.filter(page => page.problems.length).map(page => ({ page: page.page, problems: page.problems })) };
  return total;
}

export function markdown(pages, total, kinds) {
  const lines = ["# Answer-key reading score", "", `Sheets: ${total.pages.all} (with parts in the key: ${total.pages.withParts}); sheets the reader itself calls unreadable: ${total.pages.readerSaysUnreadable.length}`, "",
    "## Totals", "",
    `- Parts: ${total.parts.formed} of ${total.parts.key} formed (${share(total.parts.formed, total.parts.key)}); formed but no pin numbered: ${total.parts.formedNoPins}`,
    `- Wrong Ref Des: ${total.wrongRefs.notInKey} not in the key, ${total.wrongRefs.otherSheet} are parts of another sheet, ${total.wrongRefs.twice} given to more parts than the key draws, ${total.wrongRefs.pinsDoNotFit} parts with pin numbers the key does not have there`,
    `- Pins: ${total.pins.read} of ${total.pins.key} read with the right number (${share(total.pins.read, total.pins.key)}); of formed parts ${share(total.pins.read, total.pins.ofFormedParts)}; numbers not in the key ${total.pins.numberNotInKey}, of another section ${total.pins.ofOtherSection}, read twice ${total.pins.readTwice}, guessed ${total.pins.guessed}, left without a number ${total.pins.unnumbered}`,
    `- Lines: ${total.lines.falseJoinLines} of ${total.lines.withPins} lines join pins of different nets (${share(total.lines.falseJoinLines, total.lines.withPins)}): ${total.lines.falseJoinPins} pins, ${total.lines.falseJoinPairs} wrong pairs of ${total.lines.checkedPairs} pairs`,
    `- Nets with two read pins or more on a sheet: ${total.nets.withTwoPins}: one line ${total.nets.oneLine}, several lines joined by a shared name ${total.nets.joinedByName}, apart ${total.nets.apart} (and ${total.nets.apartByWrongPin} apart only because of a wrongly numbered pin)`,
    `- Names: ${total.names.right} of ${total.names.checked} names on lines with pins are the key's (${share(total.names.right, total.names.checked)}); name of another net ${total.names.otherNet}; not a net at all ${total.names.unknown}; lines whose name is printed on the sheet but not read onto them ${total.names.missing}; names on lines without pins: ${total.names.noPinsKnown} known, ${total.names.noPinsUnknown} not a net`,
    `- No-connect marks read: ${total.noConnect.marked} (on pins the key leaves open ${total.noConnect.markedRight}, on joined pins ${total.noConnect.markedWrong}); pins the key leaves open, read: ${total.noConnect.keyOpenRead}, of them marked ${total.noConnect.keyOpenMarked}`,
    "", "## Error cases by kind", "", ...Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([kind, count]) => `- ${kind}: ${count}`),
    "", "## Per sheet", "",
    "| sheet | parts formed/key | pins read/key | wrong refs | bad numbers | false-join lines (pins) | nets apart | names right/checked | other net | unknown | missing | reader says |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const page of pages) {
    if (!page.parts.key && !page.pins.readTotal && !page.names.linesNamed) continue;
    lines.push(`| ${page.page} | ${page.parts.formed}/${page.parts.key} | ${page.pins.read}/${page.pins.key} | ${page.wrongRefs.notInKey + page.wrongRefs.otherSheet + page.wrongRefs.twice} | ${page.pins.numberNotInKey + page.pins.ofOtherSection} | ${page.lines.falseJoinLines} (${page.lines.falseJoinPins}) | ${page.nets.apart} | ${page.names.right}/${page.names.checked} | ${page.names.otherNet} | ${page.names.unknown} | ${page.names.missing} | ${page.problems.length ? "unreadable" : ""} |`);
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.key || !args.reading || !args.out) { console.error("usage: score.mjs --key <key.json> --reading <folder> --out <folder>"); process.exit(2); }
  const key = JSON.parse(await readFile(path.resolve(args.key), "utf8")), records = await loadReading(path.resolve(args.reading));
  const sheets = keyBySheet(key), netNames = new Set(Object.keys(key.nets).map(upper));
  const pages = [], errors = [];
  for (const record of records) {
    if (!record.ok) { pages.push({ page: record.page, failed: true }); continue; }
    const result = scorePage(record, key, sheets.get(record.page), netNames);
    pages.push(result.score); errors.push(...result.errors);
  }
  errors.forEach((error, index) => { error.id = index + 1; });
  const good = pages.filter(page => !page.failed), total = totals(good), kinds = {};
  for (const error of errors) kinds[error.kind] = (kinds[error.kind] ?? 0) + 1;
  const out = path.resolve(args.out);
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, "scores.json"), JSON.stringify({ total, kinds, pages }, null, 1));
  await writeFile(path.join(out, "scores.md"), markdown(good, total, kinds));
  await writeFile(path.join(out, "errors.json"), JSON.stringify(errors, null, 1));
  console.log(markdown(good, total, kinds));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
