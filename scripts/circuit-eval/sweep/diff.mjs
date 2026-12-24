// Before/after sweep, step 2: what one build of the reader read differently from another, page by page.
//
// usage: node scripts/circuit-eval/sweep/diff.mjs <old folder> <new folder> [--show <n>] [--only <text in the PDF's name>]
// Both folders come from read.mjs. Prints, per page that differs: parts only one build read, parts whose pin numbers
// differ, pins that moved to a line with other company (the wiring read differently), line names gained or lost, line
// names given to other lines, and the reading problems that changed. Ends with the totals over every page.
import path from "node:path";
import { readdir, readFile } from "node:fs/promises";

const folders = [], options = { show: 12, only: "" };
for (let i = 2; i < process.argv.length; i++) {
  const word = process.argv[i];
  if (word === "--show") options.show = Number(process.argv[++i]);
  else if (word === "--only") options.only = process.argv[++i];
  else folders.push(path.resolve(word));
}
if (folders.length !== 2) { console.error("usage: diff.mjs <old folder> <new folder> [--show <n>] [--only <text>]"); process.exit(2); }

const load = async folder => {
  const files = new Map();
  for (const name of (await readdir(folder)).sort()) if (name.endsWith(".json") && (!options.only || name.includes(options.only))) files.set(name, JSON.parse(await readFile(path.join(folder, name), "utf8")));
  return files;
};
const [before, after] = await Promise.all(folders.map(load));
const few = list => list.length > options.show ? `${list.slice(0, options.show).join(", ")} … (${list.length})` : list.join(", ");

// The company each pin keeps on its line, among the pins both builds read: the same wiring gives the same company.
const company = (page, common) => {
  const lines = new Map();
  for (const [ref, pins] of Object.entries(page.parts)) for (const [pin, net] of pins) { const key = `${ref}.${pin}`; if (common.has(key)) lines.set(net, [...(lines.get(net) ?? []), key]); }
  const of = new Map();
  for (const list of lines.values()) { const label = list.sort().join(" "); for (const key of list) of.set(key, label); }
  return of;
};
// The pins on the lines each name is given to, among the pins both builds read: a name that went from one line to another
// is on the page in both builds, and only shows here.
const holders = (page, common) => {
  const onLine = new Map();
  for (const [ref, pins] of Object.entries(page.parts)) for (const [pin, net] of pins) { const key = `${ref}.${pin}`; if (common.has(key)) onLine.set(net, [...(onLine.get(net) ?? []), key]); }
  const of = new Map();
  for (const [net, names] of page.names) for (const name of names) of.set(name, [...(of.get(name) ?? []), ...(onLine.get(net) ?? [])].sort());
  return of;
};
const pinKeys = page => new Set(Object.entries(page.parts).flatMap(([ref, pins]) => pins.map(([pin]) => `${ref}.${pin}`)));
const nameSet = page => new Set(page.names.flatMap(([, names]) => names));

const totals = { pdfs: 0, pages: 0, differ: 0, partsLost: 0, partsGained: 0, pinsLost: 0, pinsGained: 0, rewired: 0, namesLost: 0, namesGained: 0, namesMoved: 0, problemsBefore: 0, problemsAfter: 0, failed: 0 };
for (const [name, old] of before) {
  const now = after.get(name);
  if (!now) { console.log(`${name}: only in the old folder`); continue; }
  totals.pdfs++;
  for (const [index, a] of old.pages.entries()) {
    const b = now.pages[index];
    totals.pages++;
    if (!a.ok || !b?.ok) { totals.failed++; console.log(`${name} p${a.page}: ${a.ok ? "" : `old failed: ${a.error}`} ${b?.ok ? "" : `new failed: ${b?.error}`}`); continue; }
    const lines = [];
    const oldParts = new Set(Object.keys(a.parts)), newParts = new Set(Object.keys(b.parts));
    const lost = [...oldParts].filter(ref => !newParts.has(ref)), gained = [...newParts].filter(ref => !oldParts.has(ref));
    totals.partsLost += lost.length; totals.partsGained += gained.length;
    if (lost.length) lines.push(`  parts only the old build read: ${few(lost.map(ref => `${ref}(${a.parts[ref].length})`))}`);
    if (gained.length) lines.push(`  parts only the new build read: ${few(gained.map(ref => `${ref}(${b.parts[ref].length})`))}`);
    const oldPins = pinKeys(a), newPins = pinKeys(b);
    const pinsLost = [...oldPins].filter(key => !newPins.has(key)), pinsGained = [...newPins].filter(key => !oldPins.has(key));
    totals.pinsLost += pinsLost.length; totals.pinsGained += pinsGained.length;
    const shared = pin => !lost.includes(pin.split(".")[0]) && !gained.includes(pin.split(".")[0]);
    if (pinsLost.filter(shared).length) lines.push(`  pins of parts both read, only in the old: ${few(pinsLost.filter(shared))}`);
    if (pinsGained.filter(shared).length) lines.push(`  pins of parts both read, only in the new: ${few(pinsGained.filter(shared))}`);
    const common = new Set([...oldPins].filter(key => newPins.has(key))), wasWith = company(a, common), isWith = company(b, common);
    const rewired = [...common].filter(key => wasWith.get(key) !== isWith.get(key));
    totals.rewired += rewired.length;
    if (rewired.length) lines.push(`  pins on a line with other company: ${few(rewired.map(key => `${key} [${wasWith.get(key)}] → [${isWith.get(key)}]`))}`);
    const oldNames = nameSet(a), newNames = nameSet(b);
    const namesLost = [...oldNames].filter(word => !newNames.has(word)), namesGained = [...newNames].filter(word => !oldNames.has(word));
    totals.namesLost += namesLost.length; totals.namesGained += namesGained.length;
    if (namesLost.length) lines.push(`  line names only in the old: ${few(namesLost)}`);
    if (namesGained.length) lines.push(`  line names only in the new: ${few(namesGained)}`);
    const wasOn = holders(a, common), isOn = holders(b, common);
    const namesMoved = [...oldNames].filter(word => newNames.has(word) && wasOn.get(word).join(" ") !== isOn.get(word).join(" "));
    totals.namesMoved += namesMoved.length;
    if (namesMoved.length) lines.push(`  line names on other lines: ${few(namesMoved.map(word => `${word} [${wasOn.get(word).join(" ") || "no pin"}] → [${isOn.get(word).join(" ") || "no pin"}]`))}`);
    totals.problemsBefore += a.problems.length; totals.problemsAfter += b.problems.length;
    if (JSON.stringify(a.problems) !== JSON.stringify(b.problems)) lines.push(`  reading problems: ${JSON.stringify(a.problems).slice(0, 300)} → ${JSON.stringify(b.problems).slice(0, 300)}`);
    if (a.stats.unnamedParts !== b.stats.unnamedParts || a.stats.unnumberedPins !== b.stats.unnumberedPins) lines.push(`  parts without a number ${a.stats.unnamedParts} → ${b.stats.unnamedParts}; pins without a number ${a.stats.unnumberedPins} → ${b.stats.unnumberedPins}`);
    if (lines.length) { totals.differ++; console.log(`${name} p${a.page}:`); for (const line of lines) console.log(line); }
  }
}
console.log(`\ntotals: ${JSON.stringify(totals)}`);
