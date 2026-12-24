// Second measurement: the whole reading of one drawing against the key, by what is joined with what, never by names.
// Two pins are together in the key when they are on one net; in the reading when they are on one line, or on lines that
// share a name (on any page of the drawing). Every pin whose company differs is listed with both sides, so that a person
// can look at the drawing and say: a real difference of the drawing, or a misreading.
// usage: node scripts/circuit-eval/answer-key/ownVsKey.mjs --key <key.json> --reading <folder written by readPdf.mjs> --out <own-vs-key.json>
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "./readPdf.mjs";
import { loadReading, OPEN_NET } from "./score.mjs";

const SAMPLE = 8;
const round = value => +value.toFixed(4);

/** Lines of the whole drawing joined into groups: one line, or lines that share a name. */
export function joinDrawing(records) {
  const parent = new Map();
  const find = key => { let root = key; while (parent.get(root) !== root) root = parent.get(root); let at = key; while (parent.get(at) !== root) { const next = parent.get(at); parent.set(at, root); at = next; } return root; };
  const add = key => { if (!parent.has(key)) parent.set(key, key); return key; };
  const union = (a, b) => { const [x, y] = [find(add(a)), find(add(b))]; if (x !== y) parent.set(x, y); };
  const namesOf = new Map();
  for (const record of records) {
    for (const pin of record.netlist.pins) add(`${record.page}:${pin.net}`);
    for (const line of record.netlist.names) for (const name of line.names) { union(`${record.page}:${line.net}`, `name:${String(name).toUpperCase()}`); }
  }
  for (const record of records) for (const line of record.netlist.names) { const root = find(`${record.page}:${line.net}`), names = namesOf.get(root) ?? new Set(); for (const name of line.names) names.add(String(name)); namesOf.set(root, names); }
  return { groupOf: (page, line) => find(add(`${page}:${line}`)), namesOf: root => [...(namesOf.get(root) ?? [])].sort() };
}

export function compareWithKey(key, records) {
  const { groupOf, namesOf } = joinDrawing(records);
  // Every pin read whose Ref Des and number the key has too (the first reading of a pin, should one be read twice).
  const read = new Map(), skipped = { refNotInKey: 0, pinNotInKey: 0, readTwice: 0 };
  for (const record of records) for (const pin of record.netlist.pins) {
    const id = `${pin.ref}.${pin.pin}`;
    if (!key.parts[pin.ref]) { skipped.refNotInKey++; continue; }
    if (!key.pinNet[id]) { skipped.pinNotInKey++; continue; }
    if (read.has(id)) { skipped.readTwice++; continue; }
    read.set(id, { id, ref: pin.ref, pin: pin.pin, page: record.page, group: groupOf(record.page, pin.net), line: pin.net, net: key.pinNet[id], guessed: Boolean(pin.guessed), markedOpen: Boolean(pin.noConnect),
      place: { x: round(pin.box.x), y: round(pin.box.y), width: round(pin.box.width), height: round(pin.box.height) } });
  }
  const byGroup = new Map(), byNet = new Map();
  for (const pin of read.values()) {
    byGroup.set(pin.group, [...(byGroup.get(pin.group) ?? []), pin]);
    // A pin the key leaves open is on no net: it is together with nothing.
    if (pin.net !== OPEN_NET) byNet.set(pin.net, [...(byNet.get(pin.net) ?? []), pin]);
  }
  const sample = pins => pins.slice(0, SAMPLE).map(pin => `${pin.id} (p${pin.page})`);
  const pins = [];
  for (const pin of read.values()) {
    const inReading = byGroup.get(pin.group).filter(other => other !== pin), inKey = pin.net === OPEN_NET ? [] : byNet.get(pin.net).filter(other => other !== pin);
    const keySet = new Set(inKey), readingSet = new Set(inReading);
    const onlyInReading = inReading.filter(other => !keySet.has(other)), onlyInKey = inKey.filter(other => !readingSet.has(other));
    if (!onlyInReading.length && !onlyInKey.length) continue;
    pins.push({ page: pin.page, ref: pin.ref, pin: pin.pin, place: pin.place, guessedNumber: pin.guessed, markedOpen: pin.markedOpen,
      kind: onlyInReading.length && onlyInKey.length ? "both" : onlyInReading.length ? "joined-only-in-the-reading" : "together-only-in-the-key",
      key: { net: pin.net, togetherWith: inKey.length, sample: sample(inKey) },
      reading: { line: pin.line, namesOnItsLines: namesOf(pin.group), togetherWith: inReading.length, sample: sample(inReading) },
      joinedOnlyInTheReading: { count: onlyInReading.length, netsOfThose: [...new Set(onlyInReading.map(other => other.net))].slice(0, SAMPLE), sample: sample(onlyInReading) },
      togetherOnlyInTheKey: { count: onlyInKey.length, sample: sample(onlyInKey) } });
  }
  // The same differences seen from the two sides, which is how a person checks them.
  const mixedGroups = [...byGroup].map(([group, members]) => ({ group, members, nets: [...new Set(members.map(pin => pin.net === OPEN_NET ? `${OPEN_NET} (${pin.id})` : pin.net))] })).filter(item => item.nets.length > 1)
    .map(item => ({ namesOnItsLines: namesOf(item.group), pins: item.members.length, pages: [...new Set(item.members.map(pin => pin.page))].sort((a, b) => a - b),
      netsOfTheKey: item.nets.map(net => { const of = item.members.filter(pin => (pin.net === OPEN_NET ? `${OPEN_NET} (${pin.id})` : pin.net) === net); return { net, pins: of.length, sample: sample(of) }; }).sort((a, b) => b.pins - a.pins) }))
    .sort((a, b) => b.pins - a.pins);
  const splitNets = [...byNet].map(([net, members]) => ({ net, members, groups: [...new Set(members.map(pin => pin.group))] })).filter(item => item.groups.length > 1)
    .map(item => ({ net: item.net, pinsRead: item.members.length, pieces: item.groups.map(group => { const of = item.members.filter(pin => pin.group === group); return { pins: of.length, namesOnItsLines: namesOf(group), pages: [...new Set(of.map(pin => pin.page))].sort((a, b) => a - b), sample: sample(of) }; }).sort((a, b) => b.pins - a.pins) }))
    .sort((a, b) => b.pieces.length - a.pieces.length);
  // The fewest pins to look at: in a group that holds several nets, the pins that are not of its largest net; of a net
  // in several pieces, the pins outside its largest piece. One such pin makes every pin of a large net "differ".
  const odd = new Map();
  for (const [group, members] of byGroup) {
    const size = new Map(); for (const pin of members) if (pin.net !== OPEN_NET) size.set(pin.net, (size.get(pin.net) ?? 0) + 1);
    const largest = [...size].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (members.length > 1) for (const pin of members) if (pin.net !== largest) odd.set(pin.id, { pin, why: "joined in the reading with pins of another net", group });
  }
  for (const members of byNet.values()) {
    const size = new Map(); for (const pin of members) size.set(pin.group, (size.get(pin.group) ?? 0) + 1);
    const largest = [...size].sort((a, b) => b[1] - a[1])[0][0];
    for (const pin of members) if (pin.group !== largest && !odd.has(pin.id)) odd.set(pin.id, { pin, why: "apart in the reading from the rest of its net", group: pin.group });
  }
  const pinsToCheck = [...odd.values()].map(({ pin, why }) => ({ page: pin.page, ref: pin.ref, pin: pin.pin, place: pin.place, why, key: { net: pin.net, pinsReadOnIt: pin.net === OPEN_NET ? 1 : byNet.get(pin.net).length },
    reading: { namesOnItsLines: namesOf(pin.group), pinsOnIt: byGroup.get(pin.group).length, sample: sample(byGroup.get(pin.group).filter(other => other !== pin)) } })).sort((a, b) => a.page - b.page || a.ref.localeCompare(b.ref));
  const refs = new Set([...read.values()].map(pin => pin.ref)), refsWithDifference = new Set(pins.map(pin => pin.ref));
  const count = kind => pins.filter(pin => pin.kind === kind).length;
  return {
    how: "together in the key = on one net; together in the reading = on one line, or on lines that share a name on any page; pins the key leaves open are together with nothing",
    counts: { pagesRead: records.length, refDesInBoth: refs.size, refDesOfTheKey: Object.keys(key.parts).length, pinsCompared: read.size, pinsOfTheKey: Object.keys(key.pinNet).length, skipped,
      pinsToCheck: pinsToCheck.length, pinsToCheckJoinedWithAnotherNet: pinsToCheck.filter(pin => pin.why.startsWith("joined")).length, pinsToCheckApartFromTheirNet: pinsToCheck.filter(pin => pin.why.startsWith("apart")).length,
      pinsWhoseCompanyDiffers: pins.length, joinedOnlyInTheReading: count("joined-only-in-the-reading"), togetherOnlyInTheKey: count("together-only-in-the-key"), both: count("both"),
      refDesWithADifference: refsWithDifference.size, groupsOfTheReadingHoldingSeveralNets: mixedGroups.length, netsOfTheKeyInSeveralPieces: splitNets.length, netsOfTheKeyWithTwoPinsRead: [...byNet.values()].filter(list => list.length > 1).length },
    pinsToCheck, groupsOfTheReadingHoldingSeveralNets: mixedGroups, netsOfTheKeyInSeveralPieces: splitNets, pins };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.key || !args.reading || !args.out) { console.error("usage: ownVsKey.mjs --key <key.json> --reading <folder> --out <own-vs-key.json>"); process.exit(2); }
  const key = JSON.parse(await readFile(path.resolve(args.key), "utf8")), records = (await loadReading(path.resolve(args.reading))).filter(record => record.ok);
  const result = compareWithKey(key, records);
  await mkdir(path.dirname(path.resolve(args.out)), { recursive: true });
  await writeFile(path.resolve(args.out), JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result.counts, null, 1));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
