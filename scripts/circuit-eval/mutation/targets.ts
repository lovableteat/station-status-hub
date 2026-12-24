/**
 * Mutation benchmark, the plan: which one thing to change on a page, and the truth of each change.
 *
 * Targets are taken from what the product's own reader read on the page (readCircuitPdfNetlistPair, readCircuitVectorPage):
 * its parts, pins, lines, line names, values and not-fitted marks. Each is found again in the page's commands (inject.ts
 * scanPage) so it can be changed. Where a change is made to the drawing (a wire, a pin number, a mark, a whole part), the
 * changed page is read once more by the product's reader and the change is kept only when the reader sees what was meant
 * (the pin open, the two pins exchanged, the part gone): the truth is then not in doubt, and a miss of the comparison is
 * a miss of comparing or reporting, not of reading. How many candidates the reader did not see is counted (`unseen`).
 *
 * Targets are picked by a seeded generator, so a run with the same seed plans the same changes.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import { readCircuitPdfNetlistPair, readCircuitVectorPage } from "../../../src/components/circuit-changes/circuitPdfNetlistReader";
import { readCircuitPageTexts } from "../../../src/components/circuit-changes/circuitPdfPageText";
import { circuitBusPartners, circuitPairPartners, type CircuitPageNetlist, type CircuitPinRead, type CircuitVectorPage, type CircuitVectorSegment } from "../../../src/components/circuit-changes/circuitPdfNetlist";
import { circuitLabelKey, circuitTokenType } from "../../../src/components/circuit-changes/circuitPdfLocalDiff";
import { circuitPartTails, plainCircuitNames } from "../../../src/components/circuit-changes/circuitPdfPartNames";
import { addedBox, buildInjection, editedBox, emptySpec, mutatedPdf, scanPage, unionBox, type Box, type MutationSpec, type RawItem, type RawPage } from "./inject";

export const KINDS = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "z"] as const;
export type Kind = typeof KINDS[number];
export const KIND_NAMES: Record<Kind, string> = {
  a: "位號改成沒用過的號碼", b: "相鄰兩顆同種零件位號互換", c: "電阻／電容數值改掉", d: "線名改成沒用過的新名字", e: "線名改成同頁另一條線的名字",
  f: "兩條線的線名互換", g: "拿掉接到零件腳的一段線（腳變空接）", h: "線頭從一條線改接到隔壁那條線", i: "兩腳零件旁加上不上件標示", j: "多腳零件的兩個腳號互換",
  k: "整顆零件拿掉（位號、數值、本體）", z: "對照組：換成一模一樣的字或線（不該有任何結果）",
};
/** The level the rulebook (circuitCheckRules.ts, 1.5) gives the change, as read by this tool's author; "" for the control. */
export const KIND_EXPECT: Record<Kind, string> = { a: "critical", b: "critical", c: "check", d: "reference", e: "critical", f: "critical", g: "critical", h: "critical", i: "check", j: "critical", k: "critical", z: "" };

export interface Truth {
  kind: Kind; what: string;
  /** Where the change is on the checked drawing and on the reference (fractions of the page). */
  boxes: Box[]; baseBoxes: Box[];
  refs: string[]; names: string[];
  /** The level the rulebook gives this change. */
  expect: string;
  detail: Record<string, unknown>;
}
export interface PlannedMutation { id: string; doc: string; page: number; kind: Kind; n: number; spec: MutationSpec; truth: Truth }
export interface PlanStats { kind: Kind; wanted: number; made: number; candidates: number; tried: number; unseen: number; note: string }

export interface DocContext {
  id: string; name: string; base: PDFDocumentProxy; work: PDFDocumentProxy; pages: number;
  /** What the reader read on every page (the checked side of the unchanged comparison). */
  netlists: Array<CircuitPageNetlist | null>;
  refWords: Set<string>; namePages: Map<string, number[]>;
  values: { R: Map<string, string>; C: Map<string, string> };
  marks?: Promise<MarkHabit[]>;
}
interface MarkHabit { page: number; word: string; anchor: "value" | "ref"; dx: number; dy: number }

const plain = (text: string) => plainCircuitNames(text);
const lettersOf = (ref: string) => /^[A-Z]+/.exec(ref)?.[0] ?? "";
const middle = (box: Box): [number, number] => [box.x + box.width / 2, box.y + box.height / 2];
const within = (point: readonly [number, number], box: Box, edge = 0) => point[0] >= box.x - edge && point[0] <= box.x + box.width + edge && point[1] >= box.y - edge && point[1] <= box.y + box.height + edge;
const overlap = (a: Box, b: Box, edge = 0) => a.x < b.x + b.width + edge && b.x < a.x + a.width + edge && a.y < b.y + b.height + edge && b.y < a.y + a.height + edge;

/** A small seeded generator (mulberry32) and a seed from words. */
function seeded(words: string) {
  let hash = 2166136261;
  for (let index = 0; index < words.length; index++) { hash ^= words.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  let state = hash >>> 0;
  return () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let index = out.length - 1; index > 0; index--) { const other = Math.floor(random() * (index + 1)); [out[index], out[other]] = [out[other], out[index]]; }
  return out;
}

/** Both pages of a pair read the way compareCircuitPdfPages reads them (one ruler, the tails of both sheets). */
export async function readPair(base: PDFDocumentProxy, work: PDFDocumentProxy, page: number) {
  const [baseTexts, workTexts] = await Promise.all([readCircuitPageTexts({ pdf: base, page }), readCircuitPageTexts({ pdf: work, page })]);
  const tails = new Set([...circuitPartTails(baseTexts), ...circuitPartTails(workTexts)]);
  return readCircuitPdfNetlistPair({ pdf: base, page }, { pdf: work, page }, undefined, tails);
}

interface Wiring { net: Map<string, number>; pins: Map<number, string[]>; names: Map<number, string[]>; perPart: Map<string, number>; marked: Set<string> }
const pinName = (pin: CircuitPinRead) => `${plain(pin.ref)}${pin.copy ? `#${pin.copy}` : ""}.${pin.pin}`;
function wiringOf(netlist: CircuitPageNetlist): Wiring {
  const net = new Map<string, number>(), pins = new Map<number, string[]>(), perPart = new Map<string, number>();
  for (const pin of netlist.pins) {
    const name = pinName(pin), ref = plain(pin.ref);
    net.set(name, pin.net); pins.set(pin.net, [...(pins.get(pin.net) ?? []), name]); perPart.set(ref, (perPart.get(ref) ?? 0) + 1);
  }
  const marked = new Set(Object.entries(netlist.facts ?? {}).filter(([, fact]) => fact.notFitted).map(([ref]) => plain(ref)));
  return { net, pins, names: new Map(netlist.names.map(entry => [entry.net, entry.names.map(plain)])), perPart, marked };
}
const partnersOf = (wiring: Wiring, pin: string, without: readonly string[] = []) => (wiring.pins.get(wiring.net.get(pin) ?? -1) ?? []).filter(other => other !== pin && !without.includes(other));
const namesOf = (wiring: Wiring, pin: string) => wiring.names.get(wiring.net.get(pin) ?? -1) ?? [];
/** Two pins on one line: drawn joined, or on lines of one name (a name joins what it is written on, as two ground symbols do). */
const sameLine = (wiring: Wiring, a: string, b: string) => wiring.net.get(a) === wiring.net.get(b) || namesOf(wiring, a).some(name => namesOf(wiring, b).includes(name));
/** The line a pin is on, by name when it has one. */
const lineKey = (wiring: Wiring, pin: string) => { const names = namesOf(wiring, pin); return names.length ? [...names].sort().join("/") : "#" + wiring.net.get(pin); };
const signature = (wiring: Wiring, pin: string, without: readonly string[] = []) => `${[...namesOf(wiring, pin)].sort().join(",")}|${partnersOf(wiring, pin, without).sort().join(",")}`;
const sameParts = (before: Wiring, after: Wiring, except: readonly string[] = []) => [...before.perPart].every(([ref, count]) => except.includes(ref) || after.perPart.get(ref) === count) && [...after.perPart.keys()].every(ref => before.perPart.has(ref));

interface Part { ref: string; letters: string; box: Box; pins: CircuitPinRead[]; label: RawItem | null }
type Fact = NonNullable<CircuitPageNetlist["facts"]>[string];
interface PageContext {
  doc: DocContext; page: number; raw: RawPage; vector: CircuitVectorPage; netlist: CircuitPageNetlist; wiring: Wiring;
  /** What is printed at each part (value, not-fitted mark), by the Ref Des as the sheet prints it. */
  facts: Map<string, Fact>;
  byText: Map<string, RawItem[]>; parts: Part[]; random: () => number; read: (spec: MutationSpec) => Promise<CircuitPageNetlist | null>;
}
type Made = { spec: MutationSpec; truth: Omit<Truth, "kind" | "expect"> } | null | "unseen";
/** Why candidates were not used, counted for the kind being planned (said in the plan when a page gives too few changes). */
let whyNot = new Map<string, number>();
const no = (reason: string): null => { whyNot.set(reason, (whyNot.get(reason) ?? 0) + 1); return null; };
const unseen = (reason: string): "unseen" => { whyNot.set(reason, (whyNot.get(reason) ?? 0) + 1); return "unseen"; };

const usable = (item: RawItem | undefined | null): item is RawItem => Boolean(item && item.op !== null && !item.twin);
const onlyItem = (context: PageContext, text: string) => { const items = context.byText.get(text) ?? []; return items.length === 1 && usable(items[0]) ? items[0] : null; };
/** The word the reader gave a box to: the item printed there with that string. */
const itemAt = (context: PageContext, text: string, box: Box) => (context.byText.get(plain(text)) ?? []).filter(usable).find(item => within(middle(item.box), box, 0.002)) ?? null;
const pointsBox = (raw: RawPage, box: Box) => ({ x0: box.x * raw.width, y0: box.y * raw.height, x1: (box.x + box.width) * raw.width, y1: (box.y + box.height) * raw.height });
const fractionBox = (raw: RawPage, x0: number, y0: number, x1: number, y1: number): Box => ({ x: Math.min(x0, x1) / raw.width, y: Math.min(y0, y1) / raw.height, width: Math.abs(x1 - x0) / raw.width, height: Math.abs(y1 - y0) / raw.height });
const segmentBox = (raw: RawPage, s: { x1: number; y1: number; x2: number; y2: number }) => fractionBox(raw, s.x1, s.y1, s.x2, s.y2);

async function pageContext(doc: DocContext, page: number, seed: string): Promise<PageContext | null> {
  const raw = await scanPage(doc.work, page), vector = await readCircuitVectorPage(doc.work, page);
  const netlist = (await readPair(doc.base, doc.work, page)).work;
  if (!netlist) return null;
  const byText = new Map<string, RawItem[]>();
  for (const item of raw.items) { const text = item.str.trim(); byText.set(text, [...(byText.get(text) ?? []), item]); }
  const drawn = (netlist.drawn ?? []).filter(part => !part.copy), counts = new Map<string, number>();
  for (const part of netlist.drawn ?? []) counts.set(part.ref, (counts.get(part.ref) ?? 0) + 1);
  const context: PageContext = { doc, page, raw, vector, netlist, wiring: wiringOf(netlist), facts: new Map(Object.entries(netlist.facts ?? {}).map(([ref, fact]) => [plain(ref), fact])), byText, parts: [], random: seeded(seed),
    read: async spec => (await readPair(doc.base, mutatedPdf(doc.work, buildInjection(raw, spec)), page)).work };
  context.parts = drawn.filter(part => counts.get(part.ref) === 1).map(part => ({ ref: plain(part.ref), letters: lettersOf(part.ref), box: part.box, pins: netlist.pins.filter(pin => pin.ref === part.ref && !pin.copy), label: onlyItem(context, plain(part.ref)) }));
  return context;
}

// ---- a: one Ref Des changed to an unused number of the same letter ----------------------------------------------------

function unusedRef(context: PageContext, printed: string, taken: ReadonlySet<string>) {
  const match = /^([A-Z]+)(\d+)(.*)$/.exec(printed);
  if (!match) return null;
  for (let digits = match[2].length; digits <= match[2].length + 1; digits++) {
    const low = digits === 1 ? 1 : 10 ** (digits - 1), high = 10 ** digits - 1;
    for (let attempt = 0; attempt < 300; attempt++) {
      const candidate = `${match[1]}${low + Math.floor(context.random() * (high - low + 1))}${match[3]}`;
      if (candidate !== printed && !taken.has(candidate) && !context.doc.refWords.has(candidate) && !context.byText.has(candidate) && circuitTokenType(candidate) === circuitTokenType(printed)) return candidate;
    }
  }
  return null;
}
function planA(context: PageContext): Array<() => Made> {
  const taken = new Set<string>();
  return shuffled(context.parts.filter(part => part.label && part.pins.length), context.random).map(part => () => {
    const label = part.label!, next = unusedRef(context, part.ref, taken);
    if (!next) return null;
    taken.add(next);
    return { spec: { ...emptySpec(), textEdits: [{ item: label.index, str: next }] },
      truth: { what: `位號 ${part.ref} 改成 ${next}（零件與接線都沒動）`, boxes: [editedBox(context.raw, label, next)], baseBoxes: [label.box], refs: [part.ref], names: [part.ref, next], detail: { from: part.ref, to: next, pins: part.pins.length } } };
  });
}

// ---- b: the Ref Des of two neighbouring parts of the same kind swapped -------------------------------------------------

function planB(context: PageContext): Array<() => Made> {
  const { wiring } = context, labelled = context.parts.filter(part => part.label && part.pins.length), used = new Set<string>();
  const lines = (part: Part) => part.pins.map(pin => lineKey(wiring, pinName(pin))).sort().join(",");
  const value = (part: Part) => context.facts.get(part.ref)?.value?.key ?? "";
  return shuffled(labelled, context.random).map(part => () => {
    if (used.has(part.ref)) return null;
    const [cx, cy] = middle(part.box), aspect = context.raw.height / context.raw.width;
    const others = labelled.filter(other => other !== part && !used.has(other.ref) && other.letters === part.letters && other.pins.length === part.pins.length)
      .map(other => { const [ox, oy] = middle(other.box); return { other, distance: Math.hypot(ox - cx, (oy - cy) * aspect), same: lines(other) === lines(part) && value(other) === value(part) }; })
      .filter(entry => entry.distance <= 0.15).sort((a, b) => Number(a.same) - Number(b.same) || a.distance - b.distance);
    const chosen = others[0];
    if (!chosen) return null;
    const { other } = chosen, one = part.label!, two = other.label!;
    used.add(part.ref); used.add(other.ref);
    return { spec: { ...emptySpec(), textEdits: [{ item: one.index, str: other.ref }, { item: two.index, str: part.ref }] },
      truth: { what: `${part.ref} 和旁邊的 ${other.ref} 位號互換（兩顆零件本身沒動）`, boxes: [editedBox(context.raw, one, other.ref), editedBox(context.raw, two, part.ref)], baseBoxes: [one.box, two.box], refs: [part.ref, other.ref], names: [part.ref, other.ref],
        detail: { equivalent: chosen.same, sameLines: lines(other) === lines(part), distance: Number(chosen.distance.toFixed(4)), pins: part.pins.length, values: [value(part), value(other)] } } };
  });
}

// ---- c: a resistor or capacitor value changed, in the sheet's own notation ---------------------------------------------

function otherValue(context: PageContext, kind: "R" | "C", text: string, key: string) {
  const known = shuffled([...context.doc.values[kind]].filter(([other]) => other !== key), context.random)[0];
  if (known) return known[1];
  // The drawing prints one value only for this kind of part: the same notation with another number.
  for (const factor of [10, 2, 0.1, 3.3]) {
    const next = text.replace(/\d+(?:\.\d+)?/, digits => String(Number((Number(digits) * factor || 47).toPrecision(3))));
    const nextKey = circuitLabelKey(next);
    if (next !== text && nextKey !== key && nextKey.startsWith(`${kind}:`)) return next;
  }
  return null;
}
function planC(context: PageContext): Array<() => Made> {
  const valued = context.parts.flatMap(part => {
    const value = context.facts.get(part.ref)?.value;
    const kind = value?.key.startsWith("R:") ? "R" as const : value?.key.startsWith("C:") ? "C" as const : null;
    const item = value && kind ? itemAt(context, value.text, value.box) : null;
    return value && kind && item && item.str.trim() === plain(value.text) ? [{ part, value, kind, item }] : [];
  });
  return shuffled(valued, context.random).map(({ part, value, kind, item }) => () => {
    const next = otherValue(context, kind, plain(value.text), value.key);
    if (!next) return null;
    return { spec: { ...emptySpec(), textEdits: [{ item: item.index, str: next }] },
      truth: { what: `${part.ref} 的數值從 ${plain(value.text)} 改成 ${next}`, boxes: [editedBox(context.raw, item, next)], baseBoxes: [item.box], refs: [part.ref], names: [part.ref, plain(value.text), next],
        detail: { from: plain(value.text), to: next, fromKey: value.key, toKey: circuitLabelKey(next), partKind: kind, notFitted: context.wiring.marked.has(part.ref) } } };
  });
}

// ---- d, e, f: line names ---------------------------------------------------------------------------------------------------

interface LineLabel { net: number; name: string; item: RawItem; pins: string[]; power: boolean }
const POWER_NAME = /^(?:[APD]?GND\w*|VSS\w*|VCC\w*|VDD\w*|VBAT\w*|[+-]?P?\d+V\w*|P\d+V\w*|V\d\w*)$/i;
function lineLabels(context: PageContext): LineLabel[] {
  const round = new Set((context.netlist.roundPower ?? []).map(mark => plain(mark.name)));
  return context.netlist.names.flatMap(entry => entry.names.flatMap((name, index) => {
    const text = plain(name), item = onlyItem(context, text), pins = context.wiring.pins.get(entry.net) ?? [];
    // The word the reading itself took for this line's name, where it stands (names[].at). A line called by its symbol
    // (GND by its ground bars) has no word, and the only "GND" of the page is then a pin's name inside a chip: rewriting
    // that changes no line, and 39 such changes of the first benchmark were counted as line names the check got wrong.
    const at = entry.at?.[index];
    if (item && pins.length && circuitTokenType(text) === "net" && !(at && within(middle(item.box), at, 0.002))) no("線名不是讀圖程式從這個字讀到的（由符號命名，或那個字是別的東西）");
    return item && at && within(middle(item.box), at, 0.002) && pins.length && circuitTokenType(text) === "net" ? [{ net: entry.net, name: text, item, pins, power: round.has(text) || POWER_NAME.test(text) }] : [];
  }));
}
const elsewhere = (context: PageContext, name: string) => (context.doc.namePages.get(name) ?? []).filter(page => page !== context.page);

function planD(context: PageContext): Array<() => Made> {
  return shuffled(lineLabels(context), context.random).map(label => () => {
    let next = "";
    for (let digit = 1; digit <= 9 && !next; digit++) { const candidate = `${label.name}_QA${digit}`; if (!context.doc.namePages.has(candidate) && !context.byText.has(candidate) && circuitTokenType(candidate) === "net") next = candidate; }
    if (!next) return null;
    const pages = elsewhere(context, label.name);
    return { spec: { ...emptySpec(), textEdits: [{ item: label.item.index, str: next }] },
      truth: { what: `線名 ${label.name} 改成新名字 ${next}${pages.length ? `（這個線名在第 ${pages.slice(0, 6).join("、")} 頁也有，改了就不再相連）` : "（只有這一頁有這個線名）"}`, boxes: [editedBox(context.raw, label.item, next)], baseBoxes: [label.item.box], refs: [], names: [label.name, next],
        detail: { from: label.name, to: next, crossPage: pages.length > 0, otherPages: pages, pinsOnLine: label.pins.length, power: label.power } } };
  });
}
function planE(context: PageContext): Array<() => Made> {
  const labels = lineLabels(context), named = context.netlist.names.flatMap(entry => (context.wiring.pins.get(entry.net) ?? []).length ? entry.names.map(name => ({ net: entry.net, name: plain(name) })) : []);
  return shuffled(labels, context.random).map(label => () => {
    const others = named.filter(other => other.net !== label.net && other.name !== label.name && circuitTokenType(other.name) === "net" && !(context.wiring.names.get(label.net) ?? []).includes(other.name));
    const signals = others.filter(other => !POWER_NAME.test(other.name)), pool = signals.length ? signals : others;
    const target = shuffled(pool, context.random)[0];
    if (!target) return null;
    return { spec: { ...emptySpec(), textEdits: [{ item: label.item.index, str: target.name }] },
      truth: { what: `線名 ${label.name} 改成同頁另一條線的名字 ${target.name}（兩條線變成同名、等於接在一起）`, boxes: [editedBox(context.raw, label.item, target.name)], baseBoxes: [label.item.box], refs: [], names: [label.name, target.name],
        detail: { from: label.name, to: target.name, crossPage: elsewhere(context, label.name).length > 0, pinsOnLine: label.pins.length, pinsOnOther: (context.wiring.pins.get(target.net) ?? []).length, toPower: POWER_NAME.test(target.name) } } };
  });
}
function planF(context: PageContext): Array<() => Made> {
  const labels = lineLabels(context), byName = new Map(labels.map(label => [label.name, label])), used = new Set<string>(), aspect = context.raw.height / context.raw.width;
  const paired = labels.flatMap(label => [...circuitPairPartners(label.name).map(name => ({ name, how: "差動對" })), ...circuitBusPartners(label.name).map(name => ({ name, how: "匯流排" }))]
    .flatMap(({ name, how }) => { const other = byName.get(name); return other && other.net !== label.net && label.name < other.name ? [{ one: label, two: other, how }] : []; }));
  const loose = shuffled(labels.filter(label => !label.power), context.random).flatMap(label => {
    const [cx, cy] = middle(label.item.box);
    const near = labels.filter(other => other !== label && !other.power && other.net !== label.net).map(other => { const [ox, oy] = middle(other.item.box); return { other, distance: Math.hypot(ox - cx, (oy - cy) * aspect) }; }).sort((a, b) => a.distance - b.distance)[0];
    return near ? [{ one: label, two: near.other, how: "相鄰" }] : [];
  });
  return [...shuffled(paired, context.random), ...loose].map(({ one, two, how }) => () => {
    if (used.has(one.name) || used.has(two.name)) return null;
    used.add(one.name); used.add(two.name);
    return { spec: { ...emptySpec(), textEdits: [{ item: one.item.index, str: two.name }, { item: two.item.index, str: one.name }] },
      truth: { what: `${one.name} 和 ${two.name} 兩條線的線名互換（${how}）`, boxes: [editedBox(context.raw, one.item, two.name), editedBox(context.raw, two.item, one.name)], baseBoxes: [one.item.box, two.item.box], refs: [], names: [one.name, two.name],
        detail: { pair: how, crossPage: elsewhere(context, one.name).length > 0 || elsewhere(context, two.name).length > 0, pinsOnLines: [one.pins.length, two.pins.length] } } };
  });
}

// ---- g, h: wires ----------------------------------------------------------------------------------------------------------

interface Stub { pin: CircuitPinRead; name: string; segment: number; outer: [number, number]; part: Part }
function pinStubs(context: PageContext): Stub[] {
  const { raw, vector } = context, stubs: Stub[] = [];
  for (const part of context.parts) for (const pin of part.pins) {
    const box = pointsBox(raw, pin.box);
    const segment = vector.segments.findIndex(s => Math.abs(Math.min(s.x1, s.x2) - 2 - box.x0) <= 0.35 && Math.abs(Math.max(s.x1, s.x2) + 2 - box.x1) <= 0.35 && Math.abs(Math.min(s.y1, s.y2) - 2 - box.y0) <= 0.35 && Math.abs(Math.max(s.y1, s.y2) + 2 - box.y1) <= 0.35);
    if (segment < 0) continue;
    const s = vector.segments[segment], [cx, cy] = middle(part.box), far = (x: number, y: number) => Math.hypot(x - cx * raw.width, y - cy * raw.height);
    stubs.push({ pin, name: pinName(pin), segment, outer: far(s.x1, s.y1) >= far(s.x2, s.y2) ? [s.x1, s.y1] : [s.x2, s.y2], part });
  }
  return stubs;
}
/** The one wire leaving a pin's free end: a single straight stroke of its own command that ends there and runs away from the part. */
function wireAt(context: PageContext, stub: Stub, stubSegments: ReadonlySet<number>): CircuitVectorSegment | null {
  const { raw, vector } = context, [ex, ey] = stub.outer, box = pointsBox(raw, stub.part.box);
  const inside = (x: number, y: number) => x >= box.x0 - 0.5 && x <= box.x1 + 0.5 && y >= box.y0 - 0.5 && y <= box.y1 + 0.5;
  const touching = vector.segments.filter((s, index) => {
    if (index === stub.segment || stubSegments.has(index) || s.curved || !raw.pathAt.get(s.path)?.single) return false;
    const first = Math.hypot(s.x1 - ex, s.y1 - ey) <= 0.6, second = Math.hypot(s.x2 - ex, s.y2 - ey) <= 0.6;
    return first !== second && !(first ? inside(s.x2, s.y2) : inside(s.x1, s.y1));
  });
  return touching.length === 1 ? touching[0] : null;
}
const partKind = (ref: string) => /^P?[RC]\d/.test(ref) ? "電阻電容" : /^(P?L|FB|F|D|LED|ZD|TP|Q|PQ)\d/.test(ref) ? "其他小零件" : "晶片或連接器";

function planG(context: PageContext): Array<() => Promise<Made>> {
  const stubs = pinStubs(context), stubSegments = new Set(stubs.map(stub => stub.segment)), before = context.wiring;
  const joined = stubs.filter(stub => partnersOf(before, stub.name).length || namesOf(before, stub.name).length);
  return shuffled(joined, context.random).map(stub => async () => {
    const wire = wireAt(context, stub, stubSegments);
    if (!wire) return no("這支腳的末端不是剛好接一段獨立的直線");
    const spec = { ...emptySpec(), pathRemovals: [wire.path] }, read = await context.read(spec);
    const after = read ? wiringOf(read) : null, was = partnersOf(before, stub.name), names = namesOf(before, stub.name);
    // The wire was this pin's connection unless the changed page still reads the pin on its old line. A pin the reader no
    // longer reads at all (it tells a pin by the wire on its end) is kept: that is what the comparison then has to cope with.
    const still = after?.net.has(stub.name) && (partnersOf(after, stub.name).some(pin => was.includes(pin)) || namesOf(after, stub.name).some(name => names.includes(name)));
    if (still) return unseen("拿掉那段線以後，讀取器還是把這支腳讀在原來的線上");
    const reading = !after ? "整頁讀不出來" : !after.net.has(stub.name) ? (after.perPart.has(stub.part.ref) ? "這支腳讀不到了" : "整顆零件讀不到了") : "腳還在、變成沒接";
    return { spec, truth: { what: `${stub.part.ref} 第 ${stub.pin.pin} 腳接出去的那一段線拿掉，這支腳變成沒接（原本接 ${names.join("／") || "沒有線名的線"}，同線還有 ${was.slice(0, 4).join("、") || "沒有別的腳"}）`,
      boxes: [segmentBox(context.raw, wire), stub.pin.box], baseBoxes: [segmentBox(context.raw, wire), stub.pin.box], refs: [stub.part.ref], names: [stub.part.ref],
      detail: { pin: stub.pin.pin, lineNames: names, partners: was.length, partKind: partKind(stub.part.ref), guessedPinNumber: Boolean(stub.pin.guessed), length: Number(Math.hypot(wire.x2 - wire.x1, wire.y2 - wire.y1).toFixed(1)), readerAfter: reading } } };
  });
}
function planH(context: PageContext): Array<() => Promise<Made>> {
  const stubs = pinStubs(context), stubSegments = new Set(stubs.map(stub => stub.segment)), before = context.wiring;
  const joined = stubs.filter(stub => partnersOf(before, stub.name).length || namesOf(before, stub.name).length);
  return shuffled(joined, context.random).map(stub => async () => {
    const wire = wireAt(context, stub, stubSegments);
    if (!wire) return no("這支腳的末端不是剛好接一段獨立的直線");
    const [ex, ey] = stub.outer;
    const neighbour = joined.filter(other => other !== stub && !sameLine(before, other.name, stub.name) && (Math.abs(other.outer[0] - ex) <= 0.3 || Math.abs(other.outer[1] - ey) <= 0.3))
      .map(other => ({ other, distance: Math.hypot(other.outer[0] - ex, other.outer[1] - ey) })).filter(entry => entry.distance >= 3 && entry.distance <= 30).sort((a, b) => a.distance - b.distance)[0]?.other;
    if (!neighbour) return no("旁邊 3–30 點內沒有另一條線的腳可以改接");
    const [nx, ny] = neighbour.outer, spec = { ...emptySpec(), pathEdits: [{ op: wire.path, x1: ex, y1: ey, x2: nx, y2: ny }] }, read = await context.read(spec);
    if (!read) return unseen("改接以後整頁讀不出來");
    const after = wiringOf(read), was = partnersOf(before, stub.name), kept = partnersOf(before, neighbour.name);
    const moved = after.net.has(stub.name) && after.net.get(stub.name) === after.net.get(neighbour.name) && kept.every(pin => partnersOf(after, neighbour.name).includes(pin)) && !partnersOf(after, stub.name).some(pin => was.includes(pin) && !kept.includes(pin));
    if (!moved || !sameParts(before, after)) return unseen("改接以後，讀取器讀到的不是「這支腳改接到隔壁那條線」");
    const added = fractionBox(context.raw, ex, ey, nx, ny), from = namesOf(before, stub.name), to = namesOf(before, neighbour.name);
    return { spec, truth: { what: `${stub.part.ref} 第 ${stub.pin.pin} 腳的線頭改接到隔壁 ${neighbour.part.ref} 第 ${neighbour.pin.pin} 腳那條線（${from.join("／") || "無線名"} → ${to.join("／") || "無線名"}）`,
      boxes: [added, stub.pin.box, segmentBox(context.raw, wire)], baseBoxes: [segmentBox(context.raw, wire), stub.pin.box], refs: [stub.part.ref], names: [stub.part.ref],
      detail: { pin: stub.pin.pin, toPart: neighbour.part.ref, toPin: neighbour.pin.pin, fromNames: from, toNames: to, partKind: partKind(stub.part.ref), samePart: neighbour.part.ref === stub.part.ref } } };
  });
}

// ---- i: a not-fitted mark added by a two-pin part ----------------------------------------------------------------------------

function marksOn(context: PageContext): MarkHabit[] {
  const found: MarkHabit[] = [];
  for (const part of context.parts) {
    const fact = context.facts.get(part.ref), mark = fact?.notFitted;
    if (!mark || mark.text === "X" || circuitLabelKey(plain(mark.text)) !== "DNP") continue;
    const item = itemAt(context, mark.text, mark.box), value = fact.value ? itemAt(context, fact.value.text, fact.value.box) : null, anchor = value ?? part.label;
    if (!item || !anchor || Math.abs(item.ux) < 0.9 || Math.abs(anchor.ux) < 0.9) continue;
    found.push({ page: context.page, word: item.str.trim(), anchor: value ? "value" : "ref", dx: item.ox - anchor.ox, dy: item.oy - anchor.oy });
  }
  return found;
}
/** How the drawing prints a not-fitted mark: on this page, else on the other pages that have one (the first six of them). */
async function markHabits(context: PageContext, seed: string): Promise<{ habits: MarkHabit[]; from: "page" | "document" | "" }> {
  const own = marksOn(context);
  if (own.length) return { habits: own, from: "page" };
  context.doc.marks ??= (async () => {
    const pages = context.doc.netlists.flatMap((netlist, index) => netlist && Object.values(netlist.facts ?? {}).some(fact => fact.notFitted && fact.notFitted.text !== "X") ? [index + 1] : []).slice(0, 6), all: MarkHabit[] = [];
    for (const page of pages) { const other = await pageContext(context.doc, page, `${seed}|marks`); if (other) all.push(...marksOn(other)); }
    return all;
  })();
  const elsewhere = await context.doc.marks;
  return { habits: elsewhere, from: elsewhere.length ? "document" : "" };
}
async function planI(context: PageContext, seed: string): Promise<{ note: string; candidates: Array<() => Promise<Made>> }> {
  const { habits, from } = await markHabits(context, seed);
  if (!habits.length) return { note: "這份圖沒有讀到任何不上件標示，照規定略過", candidates: [] };
  // The usual word and place: the most common word, and for each anchor the middle offset.
  const count = new Map<string, number>();
  for (const habit of habits) count.set(habit.word, (count.get(habit.word) ?? 0) + 1);
  const word = [...count].sort((a, b) => b[1] - a[1])[0][0];
  // Where the mark stands from the word it is printed by: every place the drawing uses, the most used first.
  const places = (anchor: "value" | "ref") => {
    const seen = new Map<string, { habit: MarkHabit; count: number }>();
    for (const habit of habits.filter(entry => entry.word === word && entry.anchor === anchor)) { const key = Math.round(habit.dx) + "," + Math.round(habit.dy), entry = seen.get(key) ?? { habit, count: 0 }; entry.count++; seen.set(key, entry); }
    return [...seen.values()].sort((a, b) => b.count - a.count).map(entry => entry.habit);
  };
  const before = context.wiring;
  const targets = context.parts.filter(part => part.pins.length === 2 && !/^(TP|VS|NT)\d/.test(part.ref) && !before.marked.has(part.ref));
  const candidates = shuffled(targets, context.random).map(part => async (): Promise<Made> => {
    const fact = context.facts.get(part.ref), value = fact?.value ? itemAt(context, fact.value.text, fact.value.box) : null;
    const options = [...(value ? places("value").map(habit => ({ habit, anchor: value })) : []), ...(part.label ? places("ref").map(habit => ({ habit, anchor: part.label! })) : [])].filter(option => Math.abs(option.anchor.ux) >= 0.9);
    if (!options.length) return no("這顆零件旁沒有可以照著放標示的字（數值或位號是直的，或這份圖的標示不是跟著這種字放）");
    const free = options.map(option => ({ ...option, box: addedBox(context.raw, option.anchor, word, option.habit.dx, option.habit.dy) }))
      .find(option => option.box.x >= 0.01 && option.box.y >= 0.01 && option.box.x + option.box.width <= 0.99 && option.box.y + option.box.height <= 0.99 && !context.raw.items.some(item => overlap(item.box, option.box, 0.0006)));
    if (!free) return no("照這份圖的習慣放標示會壓到別的字");
    const { habit, anchor, box } = free;
    const spec = { ...emptySpec(), textAdds: [{ like: anchor.index, str: word, dx: habit.dx, dy: habit.dy }] }, read = await context.read(spec);
    if (!read) return unseen("加了標示以後整頁讀不出來");
    const after = wiringOf(read);
    if (!after.marked.has(part.ref)) return unseen("讀取器沒有把加上的標示算給這顆零件");
    if (after.marked.size !== before.marked.size + 1 || !sameParts(before, after)) return unseen("加了標示以後別的零件的讀法也變了");
    return { spec, truth: { what: `${part.ref} 旁邊加上不上件標示 ${word}（寫法和位置照${from === "page" ? "這一頁" : "這份圖其他頁"}原有的標示）`, boxes: [box], baseBoxes: [box], refs: [part.ref], names: [part.ref],
      detail: { word, markFrom: from, anchor: habit.anchor, partKind: partKind(part.ref) } } };
  });
  return { note: from === "document" ? "這一頁沒有不上件標示，寫法取自同一份圖的其他頁" : "", candidates };
}

// ---- j: two pin numbers of a multi-pin part swapped --------------------------------------------------------------------------

function planJ(context: PageContext): Array<() => Promise<Made>> {
  const { raw } = context, before = context.wiring, used = new Set<string>();
  const numberOf = (pin: CircuitPinRead) => {
    const [cx, cy] = middle(pin.box), reach = 4 / raw.width;
    const near = (context.byText.get(pin.pin) ?? []).filter(usable).filter(item => within(middle(item.box), pin.box, reach))
      .map(item => ({ item, distance: Math.hypot((middle(item.box)[0] - cx) * raw.width, (middle(item.box)[1] - cy) * raw.height) })).sort((a, b) => a.distance - b.distance);
    return near.length && (near.length === 1 || near[1].distance - near[0].distance > 1) ? near[0].item : null;
  };
  const pairs = context.parts.filter(part => part.pins.length >= 3).flatMap(part => {
    const numbered = part.pins.filter(pin => !pin.guessed).map(pin => ({ pin, item: numberOf(pin) })).filter((entry): entry is { pin: CircuitPinRead; item: RawItem } => entry.item !== null);
    return numbered.flatMap(one => {
      const [cx, cy] = middle(one.pin.box);
      const other = numbered.filter(two => two !== one && two.item !== one.item && !sameLine(before, pinName(two.pin), pinName(one.pin)))
        .map(two => ({ two, distance: Math.hypot((middle(two.pin.box)[0] - cx) * raw.width, (middle(two.pin.box)[1] - cy) * raw.height) })).sort((a, b) => a.distance - b.distance)[0]?.two;
      return other ? [{ part, one, two: other }] : [];
    });
  });
  return shuffled(pairs, context.random).map(({ part, one, two }) => async () => {
    const a = pinName(one.pin), b = pinName(two.pin);
    if (used.has(a) || used.has(b) || signature(before, a, [a, b]) === signature(before, b, [a, b])) return no("兩支腳接的線一樣，或已經用過");
    const spec = { ...emptySpec(), textEdits: [{ item: one.item.index, str: two.pin.pin }, { item: two.item.index, str: one.pin.pin }] }, read = await context.read(spec);
    if (!read) return unseen("互換腳號以後整頁讀不出來");
    const after = wiringOf(read);
    if (signature(after, a, [a, b]) !== signature(before, b, [a, b]) || signature(after, b, [a, b]) !== signature(before, a, [a, b]) || !sameParts(before, after)) return unseen("互換腳號以後，讀取器讀到的不是兩支腳接的線對調");
    used.add(a); used.add(b);
    return { spec, truth: { what: `${part.ref} 的第 ${one.pin.pin} 腳和第 ${two.pin.pin} 腳腳號互換（線沒動，等於兩支腳接的線對調）`, boxes: [editedBox(raw, one.item, two.pin.pin), editedBox(raw, two.item, one.pin.pin)], baseBoxes: [one.item.box, two.item.box], refs: [part.ref], names: [part.ref],
      detail: { pins: [one.pin.pin, two.pin.pin], lines: [namesOf(before, a), namesOf(before, b)], partPins: part.pins.length, partKind: partKind(part.ref) } } };
  });
}

// ---- k: one part removed ---------------------------------------------------------------------------------------------------

function planK(context: PageContext): Array<() => Promise<Made>> {
  const { raw } = context, before = context.wiring, partWords = new Set((context.netlist.partWords ?? []).map(plain));
  const lineNames = new Set(context.netlist.names.flatMap(entry => entry.names.map(plain))), labels = new Set(context.parts.flatMap(part => part.label ? [part.label] : []));
  return shuffled(context.parts.filter(part => part.label && part.pins.length >= 2 && part.pins.length <= 8), context.random).map(part => async () => {
    const box = pointsBox(raw, part.box), fact = context.facts.get(part.ref);
    const inBox = (x0: number, y0: number, x1: number, y1: number, edge: number) => x0 >= box.x0 - edge && x1 <= box.x1 + edge && y0 >= box.y0 - edge && y1 <= box.y1 + edge;
    // Strokes and fills wholly inside the part (body and pins). A junction dot sitting on a pin's free end is the wire's, and stays.
    const paths = raw.paths.filter(path => inBox(path.x0, path.y0, path.x1, path.y1, 0.4) && !(path.fill && path.x1 - path.x0 <= 6 && path.y1 - path.y0 <= 6 && !inBox(path.x0, path.y0, path.x1, path.y1, -2.2)));
    const own = [part.label!, ...(fact?.value ? [itemAt(context, fact.value.text, fact.value.box)] : []), ...(fact?.notFitted && fact.notFitted.text !== "X" ? [itemAt(context, fact.notFitted.text, fact.notFitted.box)] : [])].filter((item): item is RawItem => item !== null);
    const texts = new Set<RawItem>([...own, ...raw.items.filter(item => usable(item) && within(middle(item.box), part.box, 0.0005) && !labels.has(item) && !lineNames.has(item.str.trim()))]);
    // The part's other words (package, part number, tolerance): printed in one column with its number and value.
    for (let grew = true; grew;) {
      grew = false;
      for (const item of raw.items) {
        if (texts.has(item) || !usable(item) || labels.has(item) || lineNames.has(item.str.trim()) || !partWords.has(item.str.trim())) continue;
        if (own.some(anchor => Math.abs(anchor.box.x - item.box.x) <= 1 / raw.width) && [...texts].some(other => own.some(anchor => Math.abs(anchor.box.x - other.box.x) <= 1 / raw.width) && Math.abs(middle(other.box)[1] - middle(item.box)[1]) <= 1.7 * Math.max(other.box.height, item.box.height))) { texts.add(item); grew = true; }
      }
    }
    if (!paths.length || [...texts].some(item => !usable(item))) return no("這顆零件的本體線條或文字認不出來");
    const spec = { ...emptySpec(), pathRemovals: paths.map(path => path.op), textRemovals: [...texts].map(item => item.index) }, read = await context.read(spec);
    if (!read) return unseen("拿掉零件以後整頁讀不出來");
    const after = wiringOf(read);
    if (after.perPart.has(part.ref) || !sameParts(before, after, [part.ref])) return unseen("拿掉以後讀取器還讀得到這顆，或別的零件的讀法也變了");
    const whole = unionBox([part.box, ...[...texts].map(item => item.box)]);
    return { spec, truth: { what: `整顆 ${part.ref} 拿掉：位號、數值、本體與腳都刪掉（${part.pins.length} 支腳；接到它的線留著）`, boxes: [whole, part.box, ...[...texts].map(item => item.box)], baseBoxes: [whole, part.box, ...[...texts].map(item => item.box)], refs: [part.ref], names: [part.ref],
      detail: { pins: part.pins.length, strokesRemoved: paths.length, wordsRemoved: [...texts].map(item => item.str.trim()), value: fact?.value ? plain(fact.value.text) : "", partKind: partKind(part.ref) } } };
  });
}

// ---- z: the control ---------------------------------------------------------------------------------------------------------

function planZ(context: PageContext): Array<() => Made> {
  const words = shuffled(context.raw.items.filter(item => usable(item) && item.str.trim().length >= 2), context.random).slice(0, 40).map(item => (): Made => ({ spec: { ...emptySpec(), textEdits: [{ item: item.index, str: item.str.trim() }] },
    truth: { what: `對照組：「${item.str.trim()}」換成一模一樣的字（由這個工具重畫）`, boxes: [item.box], baseBoxes: [item.box], refs: [], names: [], detail: { control: "word" } } }));
  const strokes = shuffled(context.raw.paths.filter(path => path.single && !path.dashed && Math.hypot(path.single.x2 - path.single.x1, path.single.y2 - path.single.y1) >= 6), context.random).slice(0, 40).map(path => (): Made => ({ spec: { ...emptySpec(), pathEdits: [{ op: path.op, ...path.single! }] },
    truth: { what: "對照組：一段線換成一模一樣的線（由這個工具重畫）", boxes: [segmentBox(context.raw, path.single!)], baseBoxes: [segmentBox(context.raw, path.single!)], refs: [], names: [], detail: { control: "stroke" } } }));
  // Words and strokes in turn.
  return words.flatMap((word, index) => strokes[index] ? [word, strokes[index]] : [word]);
}

/** The changes planned for one page: up to `per` of every kind asked for. */
export async function planPage(doc: DocContext, page: number, kinds: readonly Kind[], per: number, seed: string): Promise<{ mutations: PlannedMutation[]; stats: PlanStats[] }> {
  const mutations: PlannedMutation[] = [], stats: PlanStats[] = [];
  const read = await pageContext(doc, page, seed);
  for (const kind of kinds) {
    if (!read) { stats.push({ kind, wanted: per, made: 0, candidates: 0, tried: 0, unseen: 0, note: "這一頁的接線讀不出來" }); continue; }
    // Each kind draws its random numbers by itself, so asking for fewer kinds plans the same changes for those asked.
    const context: PageContext = { ...read, random: seeded(`${seed}|${doc.id}|${page}|${kind}`) };
    let note = "", candidates: Array<() => Made | Promise<Made>> = [];
    whyNot = new Map();
    if (kind === "a") candidates = planA(context);
    else if (kind === "b") candidates = planB(context);
    else if (kind === "c") candidates = planC(context);
    else if (kind === "d") candidates = planD(context);
    else if (kind === "e") candidates = planE(context);
    else if (kind === "f") candidates = planF(context);
    else if (kind === "g") candidates = planG(context);
    else if (kind === "h") candidates = planH(context);
    else if (kind === "i") ({ note, candidates } = await planI(context, seed));
    else if (kind === "j") candidates = planJ(context);
    else if (kind === "k") candidates = planK(context);
    else candidates = planZ(context);
    // Kinds checked by reading the changed page again are read a limited number of times: a dense page reads slowly.
    const limit = Math.max(per * 8, 40);
    let made = 0, tried = 0, lost = 0;
    for (const candidate of candidates) {
      if (made >= per || made + lost >= limit) break;
      tried++;
      let result: Made;
      try { result = await candidate(); } catch (failure) { result = null; note ||= `一個候選改不成：${String((failure as Error)?.message ?? failure).slice(0, 120)}`; }
      if (result === "unseen") { lost++; continue; }
      if (!result) continue;
      made++;
      mutations.push({ id: `${doc.id}-p${String(page).padStart(3, "0")}-${kind}${made}`, doc: doc.id, page, kind, n: made, spec: result.spec, truth: { kind, expect: KIND_EXPECT[kind], ...result.truth } });
    }
    if (!candidates.length && !note) note = "這一頁沒有這種目標";
    if (made < per && whyNot.size) note = [note, "沒用上的候選：" + [...whyNot].sort((a, b) => b[1] - a[1]).map(([reason, count]) => reason + " ×" + count).join("；")].filter(Boolean).join("；");
    stats.push({ kind, wanted: per, made, candidates: candidates.length, tried, unseen: lost, note });
  }
  return { mutations, stats };
}
