// Builds the answer key from a Cadence Allegro "pst" netlist (pstxnet.dat, pstxprt.dat, pstchip.dat):
// every Ref Des, the sheet each of its sections is drawn on, its pins, and the net of each pin.
// usage: node scripts/circuit-eval/answer-key/parsePst.mjs --netlist <folder with the three .dat files> --out <key.json>
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "./readPdf.mjs";

const unquote = text => text.trim().replace(/^'/, "").replace(/'$/, "").replace(/^\\(.*)\\$/, "$1");

/** pstchip.dat: each library part with its pins: name, the number it has in each section, and its use. */
export function parseChips(text) {
  const chips = new Map();
  let chip = null, pin = null, zone = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let match;
    if ((match = /^primitive '(.*)';$/.exec(line))) { chip = { name: match[1], pins: [], body: {} }; chips.set(chip.name, chip); zone = ""; pin = null; }
    else if (!chip) continue;
    else if (line === "pin") zone = "pin";
    else if (line === "end_pin;") { zone = ""; pin = null; }
    else if (line === "body") zone = "body";
    else if (line === "end_body;") zone = "";
    else if (line === "end_primitive;") chip = null;
    else if (zone === "pin" && (match = /^'(.*)':$/.exec(line))) { pin = { name: unquote(match[1]), numbers: [], use: "" }; chip.pins.push(pin); }
    else if (zone === "pin" && pin && (match = /^PIN_NUMBER='\((.*)\)';$/.exec(line))) pin.numbers = match[1].split(",").map(number => number.trim());
    else if (zone === "pin" && pin && (match = /^PINUSE='(.*)';$/.exec(line))) pin.use = match[1];
    else if (zone === "body" && (match = /^([A-Z_]+)='(.*)';$/.exec(line))) chip.body[match[1]] ??= match[2];
  }
  return chips;
}

/** pstxprt.dat: each Ref Des with its library part and, per section, the schematic page and place it is drawn at. */
export function parseParts(text) {
  const parts = new Map();
  let part = null, section = null, expectName = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let match;
    if (line === "PART_NAME") { expectName = true; section = null; continue; }
    if (expectName) {
      expectName = false;
      if ((match = /^(\S+) '(.*)':;?$/.exec(line))) { part = { ref: match[1], primitive: match[2], sections: [] }; parts.set(part.ref, part); }
      continue;
    }
    if (!part) continue;
    if ((match = /^SECTION_NUMBER (\d+)$/.exec(line))) { section = { number: Number(match[1]), page: null, pageName: "", xy: null, letter: "" }; part.sections.push(section); }
    else if (section && (match = /^P_PATH='.*:\\([^\\]*?)_ins\d+\\@/i.exec(line))) { section.pageName = match[1]; const digits = /(\d+)$/.exec(match[1]); section.page = digits ? Number(digits[1]) : null; }
    else if (section && (match = /^XY='\((-?\d+),(-?\d+)\)'/.exec(line))) section.xy = [Number(match[1]), Number(match[2])];
    else if (section && (match = /^SECTION='(.*)';$/.exec(line))) section.letter = match[1];
  }
  return parts;
}

/** pstxnet.dat: each net with its nodes (Ref Des, pin number, pin name). */
export function parseNets(text) {
  const nets = new Map();
  let net = null, expectName = false, node = null, afterNode = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let match;
    if (line === "NET_NAME") { expectName = true; node = null; continue; }
    if (expectName) { expectName = false; net = { name: unquote(line), nodes: [] }; nets.set(net.name, net); continue; }
    if (!net) continue;
    if ((match = /^NODE_NAME\s+(\S+)\s+(\S+)$/.exec(line))) { node = { ref: match[1], pin: match[2], pinName: "" }; net.nodes.push(node); afterNode = 0; continue; }
    if (node && ++afterNode === 2 && (match = /^'(.*)':/.exec(line))) node.pinName = unquote(match[1]);
  }
  return nets;
}

export function buildKey({ chips, parts, nets }) {
  const key = { counts: {}, parts: {}, nets: {}, pinNet: {} };
  for (const net of nets.values()) {
    key.nets[net.name] = net.nodes.map(node => `${node.ref}.${node.pin}`);
    for (const node of net.nodes) key.pinNet[`${node.ref}.${node.pin}`] = net.name;
  }
  let pinCount = 0, openPins = 0;
  for (const part of parts.values()) {
    const chip = chips.get(part.primitive);
    const pins = {};
    for (const pin of chip?.pins ?? []) pin.numbers.forEach((number, index) => {
      if (!number || number === "0") return;
      // Which drawn section carries this pin: the index in PIN_NUMBER is the section number less one.
      const net = key.pinNet[`${part.ref}.${number}`] ?? null;
      pins[number] = { name: pin.name, section: index + 1, use: pin.use, net };
      pinCount++; if (!net) openPins++;
    });
    key.parts[part.ref] = { primitive: part.primitive, value: chip?.body.VALUE ?? chip?.body.PART_NAME ?? "", partName: chip?.body.PART_NAME ?? "", jedec: chip?.body.JEDEC_TYPE ?? "",
      sections: part.sections.map(section => ({ number: section.number, letter: section.letter, page: section.page, pageName: section.pageName, xy: section.xy })), pins };
  }
  // Nodes the net file lists that the part file does not explain (should be none).
  const strays = Object.keys(key.pinNet).filter(node => { const [ref, pin] = [node.slice(0, node.lastIndexOf(".")), node.slice(node.lastIndexOf(".") + 1)]; return !key.parts[ref]?.pins[pin]; });
  key.counts = { parts: parts.size, primitives: chips.size, nets: nets.size, nodes: Object.keys(key.pinNet).length, pins: pinCount, pinsOnNoNet: openPins,
    netsOfOneNode: [...nets.values()].filter(net => net.nodes.length === 1).length, strayNodes: strays.length, sections: [...parts.values()].reduce((sum, part) => sum + part.sections.length, 0) };
  key.strayNodes = strays.slice(0, 200);
  return key;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.netlist || !args.out) { console.error("usage: parsePst.mjs --netlist <folder> --out <key.json>"); process.exit(2); }
  const folder = path.resolve(args.netlist), read = name => readFile(path.join(folder, name), "latin1");
  const key = buildKey({ chips: parseChips(await read("pstchip.dat")), parts: parseParts(await read("pstxprt.dat")), nets: parseNets(await read("pstxnet.dat")) });
  await mkdir(path.dirname(path.resolve(args.out)), { recursive: true });
  await writeFile(path.resolve(args.out), JSON.stringify(key));
  console.log(JSON.stringify(key.counts));
  const pages = new Map();
  for (const part of Object.values(key.parts)) for (const section of part.sections) pages.set(section.page, (pages.get(section.page) ?? 0) + 1);
  console.log(`sections per sheet: ${[...pages].sort((a, b) => a[0] - b[0]).map(([page, count]) => `${page}:${count}`).join(" ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
