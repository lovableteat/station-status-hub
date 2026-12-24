import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// 依腳位比對 (2026-12-01): two drawings compared by which pins each line joins, not by the names printed on the lines.
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const service = () => loader()("src/components/circuit-changes/circuitPdfNetlist.ts");
const plain = value => JSON.parse(JSON.stringify(value));

const REFERENCE = { wire: "#4200ff", pin: "#aa8844", body: "#cc8006", name: "#ff0000", text: "#000000", dot: "#ff0000" };
const OWN = { wire: "#000080", pin: "#800000", body: "#800000", name: "#008000", text: "#000000", dot: "#000080" };

/** A schematic sheet drawn the way OrCAD prints one: rectangles with pins, numbered pins, Ref Des, wires and names. */
function sheet(ink = REFERENCE) {
  const page = { width: 800, height: 600, segments: [], dots: [], texts: [] };
  let path = 0;
  const line = (x1, y1, x2, y2, colour, id = path++) => page.segments.push({ x1, y1, x2, y2, colour, width: 0.5, path: id });
  const text = (str, cx, cy, colour, size = 5) => { const width = str.length * size * 0.55; page.texts.push({ str, colour, size, rotated: false, x0: cx - width / 2, x1: cx + width / 2, y0: cy - size / 2, y1: cy + size / 2 }); };
  return {
    page,
    /** A part with `left` and `right` pin numbers (top to bottom); returns where each pin's free end is. */
    part(ref, x, y, { left = [], right = [], numbers = true } = {}) {
      const rows = Math.max(left.length, right.length, 1), height = rows * 14 + 8, width = 40, id = path++;
      line(x, y, x + width, y, ink.body, id); line(x + width, y, x + width, y + height, ink.body, id);
      line(x + width, y + height, x, y + height, ink.body, id); line(x, y + height, x, y, ink.body, id);
      text(ref, x + 10, y - 6, ink.text, 7);
      const ends = {};
      left.forEach((number, index) => { const py = y + 11 + index * 14; line(x, py, x - 14, py, ink.pin); if (numbers) text(number, x - 7, py - 4, ink.text); ends[number] = [x - 14, py]; });
      right.forEach((number, index) => { const py = y + 11 + index * 14; line(x + width, py, x + width + 14, py, ink.pin); if (numbers) text(number, x + width + 7, py - 4, ink.text); ends[number] = [x + width + 14, py]; });
      return ends;
    },
    wire(...points) { for (let i = 1; i < points.length; i++) line(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], ink.wire); },
    /** A name printed just above a horizontal wire whose middle is at (x, y). */
    name(str, x, y) { text(str, x, y - 4.5, ink.name, 6); },
    dot(x, y) { page.dots.push({ x, y, size: 3.6, colour: ink.dot }); },
    /** Words centred at (cx, cy), in the Ref Des colour and size by default (a part number printed beside its Ref Des). */
    label(str, cx, cy, colour = ink.text, size = 7) { text(str, cx, cy, colour, size); },
    /** A no-connect mark on a pin's free end: a small cross, strokes about 4.5 pt as OrCAD prints them (`half` 1.6). */
    noConnect([x, y], colour = "#804000", half = 1.6) { line(x - half, y - half, x + half, y + half, colour); line(x - half, y + half, x + half, y - half, colour); },
  };
}

/** U1 pin 1 → R1 and on to U2 pin 3, U1 pin 2 → U2 pin 4, with a dot where a branch to C1 leaves the first line. */
function circuit(ink, names, { swapR1 = false, moveU2pin4 = false, extra, series = "R1", numbered = false } = {}) {
  const s = sheet(ink);
  const u1 = s.part("U1", 100, 100, { right: ["1", "2"] });
  // `series`: the Ref Des of the two-pin part in series (R1 unless a test needs a part whose pins 1 and 2 are still judged).
  const r1 = s.part(series, 300, 100,{ left: [swapR1 ? "2" : "1"], right: [swapR1 ? "1" : "2"], numbers: numbered });
  const u2 = s.part("U2", 500, 100, { left: ["3", "4", "5"] });
  const c1 = s.part("C1", 200, 200, { right: ["1"], left: ["2"], numbers: numbered });
  s.wire(u1["1"], [220, u1["1"][1]], [r1[swapR1 ? "2" : "1"][0], u1["1"][1]]);
  s.name(names[0], 240, u1["1"][1]);
  s.wire(r1[swapR1 ? "1" : "2"], [u2["3"][0], r1[swapR1 ? "1" : "2"][1]]);
  s.wire([u2["3"][0], r1[swapR1 ? "1" : "2"][1]], u2["3"]);
  s.name(names[1], 420, r1[swapR1 ? "1" : "2"][1]);
  s.wire(u1["2"], [380, u1["2"][1]], [380, moveU2pin4 ? u2["5"][1] : u2["4"][1]], moveU2pin4 ? u2["5"] : u2["4"]);
  s.name(names[2], 300, u1["2"][1]);
  // The branch to C1 leaves the first line at a junction dot.
  s.wire([220, u1["1"][1]], [220, c1["1"][1]], c1["1"]);
  s.dot(220, u1["1"][1]);
  s.wire(c1["2"], [150, c1["2"][1]]);
  s.name("GND", 155, c1["2"][1]);
  extra?.(s);
  return s.page;
}

test("the colours of wires, pins, bodies and names are found from how the strokes meet, in either drawing", () => {
  const k = service();
  assert.deepEqual(plain(k.circuitInkRoles(circuit(REFERENCE, ["SIG_A", "SIG_B", "SIG_C"]))), { wire: REFERENCE.wire, pin: REFERENCE.pin, body: REFERENCE.body, name: REFERENCE.name });
  const own = plain(k.circuitInkRoles(circuit(OWN, ["SIG_A", "SIG_B", "SIG_C"])));
  assert.equal(own.wire, OWN.wire);
  assert.equal(own.pin, OWN.pin);
  assert.equal(own.name, OWN.name);
});

test("one page: every pin read with its number and part, lines joined end to end and through the junction dot", () => {
  const k = service();
  const netlist = k.readCircuitPageNetlist(circuit(REFERENCE, ["SIG_A", "SIG_B", "SIG_C"]), 3);
  const pins = Object.fromEntries(netlist.pins.map(pin => [`${pin.ref}.${pin.pin}`, pin.net]));
  assert.deepEqual(Object.keys(pins).sort(), ["C1.1", "C1.2", "R1.1", "R1.2", "U1.1", "U1.2", "U2.3", "U2.4", "U2.5"]);
  assert.equal(pins["U1.1"], pins["R1.1"], "U1 pin 1 and R1 pin 1 are on one line");
  // C1 is drawn without pin numbers, so which of its pins is called 1 is arbitrary: one of them is on each line.
  assert.deepEqual([pins["C1.1"], pins["C1.2"]].sort(), [pins["U1.1"], netlist.names.find(entry => entry.names.includes("GND")).net].sort(), "the junction dot joins the branch to C1");
  assert.ok(netlist.pins.filter(pin => pin.ref === "C1").every(pin => pin.guessed), "the order of an unnumbered two-pin part is marked as a guess");
  assert.equal(pins["R1.2"], pins["U2.3"]);
  assert.equal(pins["U1.2"], pins["U2.4"]);
  assert.notEqual(pins["U1.1"], pins["U1.2"]);
  assert.notEqual(pins["U2.5"], pins["U2.4"], "an unconnected pin is on a line of its own");
  const names = Object.fromEntries(netlist.names.map(entry => [entry.names.join(), entry.net]));
  assert.equal(names.SIG_A, pins["U1.1"]);
  assert.equal(names.SIG_B, pins["U2.3"]);
  assert.equal(names.SIG_C, pins["U2.4"]);

});

test("a crossing without a junction dot does not join the two lines", () => {
  const k = service();
  const s = sheet();
  const u1 = s.part("U1", 100, 100, { right: ["1", "2"] });
  const u2 = s.part("U2", 400, 100, { left: ["1", "2"] });
  s.wire(u1["1"], [250, u1["1"][1]], [250, u2["2"][1]], u2["2"]);
  s.wire(u1["2"], [200, u1["2"][1]], [200, 60], [300, 60], [300, u2["1"][1]], u2["1"]);
  const netlist = k.readCircuitPageNetlist(s.page, 1);
  const pins = Object.fromEntries(netlist.pins.map(pin => [`${pin.ref}.${pin.pin}`, pin.net]));
  assert.equal(pins["U1.1"], pins["U2.2"]);
  assert.equal(pins["U1.2"], pins["U2.1"]);
  assert.notEqual(pins["U1.1"], pins["U1.2"], "the two lines cross at (250, 60…) without a dot and stay apart");
});

test("lines named differently but joining the same pins are the same: renamed, not a difference", () => {
  const k = service();
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["P3V3_STBY", "USB_D_P", "I2C_SCL"]), 5);
  const work = k.readCircuitPageNetlist(circuit(OWN, ["3V3_SB", "USB_DP", "SCL0"]), 7);
  const result = k.compareCircuitNetlists([base], [work]);
  assert.equal(result.compared, 9);
  assert.deepEqual(plain(result.differences), []);
  assert.deepEqual(plain(result.pairs.map(pair => [pair.base.join(), pair.work.join()]).sort()), [["I2C_SCL", "SCL0"], ["P3V3_STBY", "3V3_SB"], ["USB_D_P", "USB_DP"]]);
  const names = k.compareCircuitLineNames([{ netlists: { base, work }, pins: result }]);
  assert.equal(names.renamed.base.P3V3_STBY, "3V3_SB");
  assert.equal(names.renamed.work.SCL0, "I2C_SCL");
  assert.equal("GND" in names.renamed.base, false, "a line both call GND is not a rename");
  assert.deepEqual(plain(names.conflicts), {});
});

/** A page as the reader returns it, each line with its names and its pins ("U1.1"). */
const sheetNet = (page, lines) => ({ page, roles: { wire: "#w", pin: "#p", body: "#b", name: null }, stats: { wires: 1, pins: 1, parts: 1, unnamedParts: 0, unnumberedPins: 0, dots: 0 },
  pins: lines.flatMap((line, net) => line.pins.map(key => { const [ref, pin] = key.split("."); return { ref, pin, net, box: { x: 0.1 + net * 0.05, y: 0.1, width: 0.01, height: 0.01 } }; })),
  names: lines.flatMap((line, net) => line.names.length ? [{ net, names: line.names }] : []) });
const pagePair = (k, number, baseLines, workLines = baseLines) => { const base = sheetNet(number, baseLines), work = sheetNet(number, workLines); return { pages: { base: number, work: number }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) }; };
const pageDiff = pair => ({ ...pair, textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false });

test("SCL and SDA swapped at a connector: proven at the other end of the lines, never a rename (the user's riser revisions)", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  // Sheet 3, the connector: the checked drawing names J1 pin 5 SCL and pin 6 SDA, the reference the other way round.
  const connector = pagePair(k, 3, [{ names: ["I2C_SDA"], pins: ["J1.5"] }, { names: ["I2C_SCL"], pins: ["J1.6"] }, { names: ["P3V3"], pins: ["J1.1", "J1.2"] }],
    [{ names: ["I2C_SCL"], pins: ["J1.5"] }, { names: ["I2C_SDA"], pins: ["J1.6"] }, { names: ["P3V3"], pins: ["J1.1", "J1.2"] }]);
  // Sheet 6, the pull-ups and the chip, drawn the same in both.
  const chip = pagePair(k, 6, [{ names: ["I2C_SCL"], pins: ["R41.1", "U2.6"] }, { names: ["I2C_SDA"], pins: ["R42.1", "U2.5"] }]);
  assert.deepEqual(plain(connector.pins.differences), [], "on sheet 3 every pin is joined the same way");
  // Sheet 3 alone cannot tell: the names look swapped and there is nothing further to follow. Listed for reference only.
  const alone = k.compareCircuitLineNames([connector]);
  assert.deepEqual(plain(alone.conflicts), {});
  assert.deepEqual(plain(Object.values(alone.unverified).map(conflict => [conflict.kind, conflict.bus])), [["role", "I2C"], ["role", "I2C"]]);
  const guess = local.summarizeCircuitLocalDiff(pageDiff(connector), null, 40, { base: new Map(), work: new Map(), names: alone }).findings;
  assert.ok(guess.filter(finding => /I2C 訊號/.test(finding.title)).every(finding => finding.title.startsWith("參考：I2C 訊號可能接反")), guess.map(finding => finding.title).join(" | "));
  // With sheet 6 the lines are followed to their other end: R41 and R42 land on the other line. Proven, said as such.
  const both = k.compareCircuitLineNames([connector, chip]);
  assert.deepEqual(plain(Object.values(both.conflicts).map(conflict => [conflict.kind, conflict.bus, conflict.evidence.page])), [["role", "I2C", 6], ["role", "I2C", 6]]);
  assert.deepEqual(plain(both.renamed), { base: {}, work: {} });
  const findings = local.summarizeCircuitLocalDiff(pageDiff(connector), null, 40, { base: new Map(), work: new Map(), names: both }).findings;
  const wrong = findings.filter(finding => finding.title.startsWith("I2C 訊號接反"));
  assert.equal(wrong.length, 2, findings.map(finding => finding.title).join(" | "));
  assert.ok(wrong.every(finding => finding.priority === "high" && finding.officialBox && finding.workingBox));
  assert.match(wrong.map(finding => finding.workingEvidence).join(), /跨頁追到另一端：第 6 頁的 R4[12] 第 1 腳/);
  assert.ok(!findings.some(finding => finding.title.startsWith("不算錯：線名")), "a swap is never listed as a harmless rename");
});

test("a rail renamed to another rail's name beside a label both keep joins the two rails: proven by the names, never a rename", () => {
  // Cross-check with another AI on the user's riser sheets, 2026-12-02: the shared second label hid the renamed line from the
  // name check, and the line's own pins agreeing made it a harmless rename.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const other = pagePair(k, 3, [{ names: ["RAIL_MB"], pins: ["J5.1", "J5.2"] }]);
  const here = pagePair(k, 4, [{ names: ["NOTE_X", "RAIL_BP"], pins: ["J6.1", "J6.2", "J6.3"] }], [{ names: ["NOTE_X", "RAIL_MB"], pins: ["J6.1", "J6.2", "J6.3"] }]);
  assert.deepEqual(plain(here.pins.pairs.map(pair => [pair.base, pair.work])), [[["RAIL_BP"], ["RAIL_MB"]]], "only the changed names make the pair");
  // With the other rail's sheet read well, the line is followed there: J5 is on it in the checked drawing only.
  const followed = k.compareCircuitLineNames([other, here]);
  assert.deepEqual(plain(followed.conflicts["RAIL_BP↔RAIL_MB"]), { kind: "work-name-elsewhere", name: "RAIL_MB", evidence: { pin: "J5.1", page: 3, on: "work", elsewhere: ["RAIL_MB"] } });
  // That sheet read too poorly to follow (as on the user's sheet): the names alone prove the join.
  const poor = { ...other, netlists: Object.fromEntries(Object.entries(other.netlists).map(([side, netlist]) => [side, { ...netlist, stats: { ...netlist.stats, refWords: 10, refsRead: 5 } }])) };
  const names = k.compareCircuitLineNames([poor, here]);
  assert.deepEqual(plain(names.conflicts["RAIL_BP↔RAIL_MB"]), { kind: "work-name-elsewhere", name: "RAIL_MB", joins: { side: "base", pages: [3] } });
  assert.deepEqual(plain(names.renamed), { base: {}, work: {} });
  const finding = local.summarizeCircuitLocalDiff(pageDiff(here), null, 40, { base: new Map(), work: new Map(), names }).findings.find(item => item.title.startsWith("線名對不上"));
  assert.equal(finding?.title, "線名對不上：基準版 RAIL_BP，比對版 RAIL_MB");
  assert.equal(finding.priority, "high");
  assert.match(finding.workingEvidence, /基準版第 3 頁.*接成了一條/);
  // The same with pages of the PDFs not read in this run: proven on the pages read only, so to judge, said so.
  const partly = local.summarizeCircuitLocalDiff(pageDiff(here), null, 40, { base: new Map(), work: new Map(), names, partial: true }).findings.find(item => item.title.startsWith("線名對不上"));
  assert.equal(partly?.title, "線名對不上：基準版 RAIL_BP，比對版 RAIL_MB（其他頁這次沒有一起比對，可能在別頁接起來）");
  assert.equal(partly.certainty, "unclear");
  // Alone on its page, with the other rail not read: nothing proves a join (listed for reference as before).
  assert.equal(k.compareCircuitLineNames([here]).conflicts["RAIL_BP↔RAIL_MB"], undefined);
});

test("TX named RX: the other end decides (the same pins there is only naming from the other chip's side)", () => {
  const k = service();
  const here = pagePair(k, 2, [{ names: ["UART0_TX"], pins: ["U1.3"] }], [{ names: ["BMC_RX"], pins: ["U1.3"] }]);
  const same = pagePair(k, 5, [{ names: ["UART0_TX"], pins: ["U7.12", "R9.1"] }], [{ names: ["BMC_RX"], pins: ["U7.12", "R9.1"] }]);
  const named = k.compareCircuitLineNames([here, same]);
  assert.equal(named.renamed.base.UART0_TX, "BMC_RX", "the line ends on the same pins at the other chip: a rename");
  assert.deepEqual(plain(named.conflicts), {});
  const crossed = pagePair(k, 5, [{ names: ["UART0_TX"], pins: ["U7.12"] }, { names: ["UART0_RX"], pins: ["U7.13"] }], [{ names: ["BMC_RX"], pins: ["U7.13"] }, { names: ["BMC_TX"], pins: ["U7.12"] }]);
  const wrong = k.compareCircuitLineNames([here, crossed]);
  assert.equal(wrong.conflicts["UART0_TX↔BMC_RX"].kind, "role");
  assert.equal(wrong.conflicts["UART0_TX↔BMC_RX"].evidence.pin, "U7.12");
});

test("a rename must hold at the other end of the line; one pin with nothing to follow proves nothing", () => {
  const k = service();
  const p1 = pagePair(k, 1, [{ names: ["PG_GOOD"], pins: ["U1.1", "J1.1"] }], [{ names: ["POWER_OK"], pins: ["U1.1", "J1.1"] }]);
  const steady = k.compareCircuitLineNames([p1, pagePair(k, 2, [{ names: ["PG_GOOD"], pins: ["U2.1"] }], [{ names: ["POWER_OK"], pins: ["U2.1"] }])]);
  assert.equal(steady.renamed.base.PG_GOOD, "POWER_OK");
  assert.deepEqual(plain(steady.conflicts), {});
  // The same line named one way on sheet 1 and another way on sheet 2: U2 pin 1 is not on the line POWER_OK any more.
  const unsteady = k.compareCircuitLineNames([p1, pagePair(k, 2, [{ names: ["PG_GOOD"], pins: ["U2.1", "C3.1"] }], [{ names: ["RESET_N"], pins: ["U2.1", "C3.1"] }])]);
  assert.deepEqual(plain(unsteady.renamed), { base: {}, work: {} });
  assert.deepEqual(plain(Object.keys(unsteady.conflicts).sort()), ["PG_GOOD↔POWER_OK", "PG_GOOD↔RESET_N"]);
  assert.equal(unsteady.conflicts["PG_GOOD↔POWER_OK"].evidence.pin, "U2.1");
  // The names of the reference swapped around consistently (P3V3 for PG_GOOD's line, P3V3_AUX for P3V3's): the same
  // connections under other names, nothing joined wrongly.
  const permuted = k.compareCircuitLineNames([pagePair(k, 1, [{ names: ["PG_GOOD"], pins: ["U1.1", "J1.1"] }, { names: ["P3V3"], pins: ["C9.1", "U4.2"] }],
    [{ names: ["P3V3"], pins: ["U1.1", "J1.1"] }, { names: ["P3V3_AUX"], pins: ["C9.1", "U4.2"] }])]);
  assert.equal(permuted.renamed.base.PG_GOOD, "P3V3");
  // The checked drawing gives PG_GOOD's line the name P3V3 and also prints P3V3 on the reference's P3V3 line: the two
  // lines are joined by the name. Followed to the other end: C9 is on the line in the checked drawing only.
  const shorted = k.compareCircuitLineNames([pagePair(k, 1, [{ names: ["PG_GOOD"], pins: ["U1.1", "J1.1", "R2.1"] }, { names: ["P3V3"], pins: ["C9.1", "U4.2"] }],
    [{ names: ["P3V3"], pins: ["U1.1", "J1.1", "R2.1"] }, { names: ["P3V3"], pins: ["C9.1", "U4.2"] }])]);
  assert.deepEqual(plain(shorted.conflicts["PG_GOOD↔P3V3"]), { kind: "work-name-elsewhere", name: "P3V3", evidence: { pin: "C9.1", page: 1, on: "work", elsewhere: ["P3V3"] } });
  // One pin on the line and nothing further: neither a rename nor an error (the names stay listed as they are).
  const thin = k.compareCircuitLineNames([pagePair(k, 4, [{ names: ["SIG_A"], pins: ["U1.1"] }], [{ names: ["SIG_B"], pins: ["U1.1"] }])]);
  assert.deepEqual(plain(thin.renamed), { base: {}, work: {} });
  assert.deepEqual(plain(Object.keys(thin.unverified)), ["SIG_A↔SIG_B"]);
});

test("a two-pin part drawn without pin numbers turned the other way is the same connection", () => {
  const k = service();
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["A", "B", "C"]), 1);
  const work = k.readCircuitPageNetlist(circuit(OWN, ["A", "B", "C"], { swapR1: true }), 1);
  assert.deepEqual(plain(k.compareCircuitNetlists([base], [work]).differences), []);
});

test("a pin moved to another line is a difference on that pin, with the pins it is joined to on each side", () => {
  const k = service();
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["P1V8", "B", "C"]), 4);
  const work = k.readCircuitPageNetlist(circuit(OWN, ["1V8", "B", "C"], { moveU2pin4: true }), 9);
  const result = k.compareCircuitNetlists([base], [work]);
  const differences = plain(result.differences).map(entry => ({ pin: `${entry.ref}.${entry.pin}`, base: entry.base.with, work: entry.work.with, pages: [entry.base.page, entry.work.page] }));
  // U1 pin 2 is still on its line (now with U2 pin 5): the pins that changed partner are U2 pin 4 and pin 5.
  assert.deepEqual(differences, [
    { pin: "U2.4", base: ["U1.2"], work: [], pages: [4, 9] },
    { pin: "U2.5", base: [], work: ["U1.2"], pages: [4, 9] },
  ]);
  assert.equal(result.agreeing.U2, 1, "U2 pin 3 is still where it was");
  assert.deepEqual(plain(result.pairs.map(pair => [pair.base.join(), pair.work.join()])), [["P1V8", "1V8"]], "the renamed line that still joins the same pins is not a difference");
});

test("lines of different pages that carry one name are one line", () => {
  const k = service();
  const left = sheet(), right = sheet();
  const u1 = left.part("U1", 100, 100, { right: ["1"] }), u2 = right.part("U2", 400, 100, { left: ["7"] });
  left.wire(u1["1"], [260, u1["1"][1]]); left.name("PG_GOOD", 220, u1["1"][1]);
  right.wire([300, u2["7"][1]], u2["7"]); right.name("PG_GOOD", 340, u2["7"][1]);
  const own1 = sheet(OWN), own2 = sheet(OWN);
  const w1 = own1.part("U1", 100, 100, { right: ["1"] }), w2 = own2.part("U2", 400, 100, { left: ["7"] });
  own1.wire(w1["1"], [260, w1["1"][1]]); own1.name("POWER_OK", 220, w1["1"][1]);
  own2.wire([300, w2["7"][1]], w2["7"]); own2.name("POWER_OK", 340, w2["7"][1]);
    // One line per page is too little to tell the colours from, so they are given (the colour finding is tested above).
  const roles = (ink) => ({ wire: ink.wire, pin: ink.pin, body: ink.body, name: ink.name });
  const result = k.compareCircuitNetlists([k.readCircuitPageNetlist(left.page, 1, roles(REFERENCE)), k.readCircuitPageNetlist(right.page, 2, roles(REFERENCE))], [k.readCircuitPageNetlist(own1.page, 1, roles(OWN)), k.readCircuitPageNetlist(own2.page, 2, roles(OWN))]);
  assert.deepEqual(plain(result.differences), []);
  assert.deepEqual(plain(result.pairs.map(pair => [pair.base.join(), pair.work.join(), pair.pins])), [["PG_GOOD", "POWER_OK", 2]]);
});

test("a sheet without wires or pins reads as nothing, never as everything different", () => {
  const k = service();
  const netlist = k.readCircuitPageNetlist({ width: 800, height: 600, segments: [], dots: [], texts: [{ str: "NOTES", colour: "#000000", size: 8, rotated: false, x0: 10, x1: 40, y0: 10, y1: 18 }] }, 1);
  assert.deepEqual(plain(netlist.pins), []);
  assert.deepEqual(plain(k.compareCircuitNetlists([netlist], [netlist]).differences), []);
});

test("page findings: each renamed line is its own 不算錯 finding boxed at its names, a re-wired pin is a finding with both pins boxed", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["P3V3_STBY", "USB_D_P", "I2C_SCL"]), 5);
  const work = k.readCircuitPageNetlist(circuit(OWN, ["3V3_SB", "USB_DP", "SCL0"], { moveU2pin4: true }), 7);
  const item = (str, x, y) => ({ str, x, y, width: 0.04, height: 0.01 });
  // What the name comparison of a redrawn page finds: every renamed line twice (one name on each side).
  const contentChanges = [
    { side: "base", token: "P3V3_STBY", type: "net", count: 1, item: item("P3V3_STBY", 0.3, 0.17) },
    { side: "work", token: "3V3_SB", type: "net", count: 1, item: item("3V3_SB", 0.3, 0.17) },
    { side: "base", token: "USB_D_P", type: "net", count: 1, item: item("USB_D_P", 0.5, 0.17) },
    { side: "work", token: "USB_DP", type: "net", count: 1, item: item("USB_DP", 0.5, 0.17) },
    { side: "base", token: "I2C_SCL", type: "net", count: 1, item: item("I2C_SCL", 0.4, 0.19) },
    { side: "work", token: "SCL0", type: "net", count: 1, item: item("SCL0", 0.4, 0.19) },
    { side: "work", token: "SPARE_NET", type: "net", count: 1, item: item("SPARE_NET", 0.7, 0.5) },
  ];
  const diff = { textComparable: true, graphicsComparable: false, textChanges: [], regions: [], sizeChanged: false, redrawn: "layout", contentChanges, pages: { base: 5, work: 7 },
    netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) };
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  const titles = summary.findings.map(finding => finding.title);
  // I2C_SCL / SCL0 is the line U2 pin 4 left: only U1 pin 2 is still on it, so the rename cannot be proven and both names
  // stay listed. SPARE_NET is a word on no line of the sheet (2026-12-17): named in the line of other words, for reference.
  assert.deepEqual(plain(titles.filter(title => /只在.*讀到的線路名稱/.test(title)).map(title => title.split("：")[1]).sort()), ["I2C_SCL", "SCL0"], titles.join(" | "));
  assert.match(summary.findings.find(finding => finding.title.startsWith("參考：其他字不一樣 1 個")).workingEvidence, /SPARE_NET/);
  // 2026-12-02 (「截圖最多300項我覺得不行必須全部因為N V要看全部」): one finding per renamed line, boxed where each
  // drawing prints its name (here the redrawn page's compared names), so the report can crop every one.
  const renamed = summary.findings.filter(finding => finding.title.startsWith("不算錯：線名和基準版不一樣、但接到同樣腳位的線"));
  assert.deepEqual(plain(renamed.map(finding => finding.title)).sort(), ["不算錯：線名和基準版不一樣、但接到同樣腳位的線 P3V3_STBY → 3V3_SB", "不算錯：線名和基準版不一樣、但接到同樣腳位的線 USB_D_P → USB_DP"]);
  const at = name => renamed.find(finding => finding.title.includes(`${name} →`));
  assert.ok(at("P3V3_STBY").officialBox.x < 0.3 && at("P3V3_STBY").officialBox.x + at("P3V3_STBY").officialBox.width > 0.34, "boxed at P3V3_STBY in the reference");
  assert.ok(at("USB_D_P").workingBox.x < 0.5 && at("USB_D_P").workingBox.x + at("USB_D_P").workingBox.width > 0.54, "boxed at USB_DP in the redraw");
  assert.ok(renamed.every(finding => finding.priority === "low" && finding.category === "net-name" && /不算錯/.test(finding.suggestion)));
  // One finding per part, every re-wired pin of it named and boxed together.
  const pins = summary.findings.filter(finding => /腳接的地方不一樣/.test(finding.title));
  assert.deepEqual(plain(pins.map(finding => finding.title)), ["U2 第 4、5 腳接的地方不一樣"]);
  assert.ok(pins.every(finding => finding.priority === "high" && finding.officialBox && finding.workingBox));
  assert.match(pins[0].officialEvidence, /第 4 腳和 U1\.2 接在一起/);
  assert.match(pins[0].workingEvidence, /第 4 腳沒有接到別的零件；第 5 腳和 U1\.2 接在一起/);
});

test("a pin open in both drawings with a no-connect mark in one only is listed once per part (C6), boxed in both", () => {
  // 2026-12-02, owner: 「像是E9官方版應該打叉但我忘了，這個要檢查出來」 — both pins open, so the pins alone said "the same".
  const k = service(), load = loader(), local = load("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = load("src/components/circuit-changes/circuitCheckRules.ts");
  const names = ["P3V3_STBY", "USB_D_P", "I2C_SCL"];
  // Connector J2: pin 1 on a named line, pins 2–4 open, a small cross on the ends listed in `marked`; `wire3` joins pin 3 to pin 1's line.
  const connector = (marked, { wire3 = false } = {}) => s => {
    const j2 = s.part("J2", 640, 300, { left: ["1", "2", "3", "4"] });
    s.wire(j2["1"], [600, j2["1"][1]]); s.name("SPARE_IO", 610, j2["1"][1]);
    if (wire3) s.wire(j2["3"], [600, j2["3"][1]], [600, j2["1"][1]]);
    for (const pin of marked) s.noConnect(j2[pin]);
  };
  const read = (ink, page, extra) => k.readCircuitPageNetlist(circuit(ink, names, { extra }), page);
  const base = read(REFERENCE, 5, connector(["2", "3"])), work = read(OWN, 7, connector(["2", "4"]));
  assert.deepEqual(plain(base.pins.filter(pin => pin.noConnect).map(pin => `${pin.ref}.${pin.pin}`)).sort(), ["J2.2", "J2.3"], "each small cross goes to the pin whose end it sits on");
  const pins = k.compareCircuitNetlists([base], [work]);
  assert.deepEqual(plain(pins.differences), [], "nothing is re-wired");
  assert.deepEqual(plain(pins.noConnect.map(entry => [entry.ref, entry.pin, entry.marked])), [["J2", "3", "base"], ["J2", "4", "work"]]);
  const diff = { textComparable: true, graphicsComparable: true, fullPaint: { state: "different", width: 800, height: 600 }, textChanges: [], regions: [], sizeChanged: false,
    pages: { base: 5, work: 7 }, netlists: { base, work }, pins };
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  const marks = summary.findings.filter(finding => finding.title.startsWith("J2 的不接標記"));
  assert.deepEqual(plain(marks.map(finding => finding.title)), ["J2 的不接標記（X）不一樣：第 3 腳基準版打叉（不接）、比對版沒有；第 4 腳比對版打叉（不接）、基準版沒有"]);
  assert.ok(marks[0].officialBox && marks[0].workingBox, "the pins are boxed in both drawings");
  assert.match(marks[0].officialEvidence, /基準版的 J2 第 3 腳末端打了叉（不接）；基準版的 J2 第 4 腳沒有打叉，也沒有接線/);
  assert.equal(rules.circuitFindingRule(marks[0]), "C6");
  assert.ok(summary.own >= 1, "a difference of the page itself");
  // A reference that marks nothing on the page draws in another way: the redraw's own marks are not listed; a forgotten
  // mark the reference has always is.
  assert.deepEqual(plain(k.compareCircuitNetlists([read(REFERENCE, 5, connector([]))], [work]).noConnect), []);
  assert.deepEqual(plain(k.compareCircuitNetlists([base], [read(OWN, 7, connector([]))]).noConnect.map(entry => [entry.pin, entry.marked])), [["2", "base"], ["3", "base"]]);
  // A pin wired in one drawing is a re-wired pin (C2), not a mark difference.
  const wired = k.compareCircuitNetlists([base], [read(OWN, 7, connector(["2"], { wire3: true }))]);
  assert.deepEqual(plain(wired.differences.map(entry => `${entry.ref}.${entry.pin}`)), ["J2.3"]);
  assert.deepEqual(plain(wired.noConnect), []);
  // A sheet printing its marks larger (8 pt strokes, the size of a not-fitted cross): on a pin's end still a no-connect
  // mark, and never a part not fitted.
  const large = read(REFERENCE, 5, s => { const j2 = s.part("J2", 640, 300, { left: ["1", "2", "3", "4"] }); s.wire(j2["1"], [600, j2["1"][1]]); s.name("SPARE_IO", 610, j2["1"][1]); s.noConnect(j2["3"], "#000000", 2.9); });
  assert.deepEqual(plain(large.pins.filter(pin => pin.noConnect).map(pin => `${pin.ref}.${pin.pin}`)), ["J2.3"]);
  assert.deepEqual(plain(large.crossed ?? []), []);
});

// 以接法為準 (2026-12-02, owner: 「我不要那麼多大量要我自己判讀的…找找看有沒有什麼特別的方式」): where the pins of both
// drawings are read, they decide the wiring; words and drawing details that change no connection are listed, not judged.
const NAMES = ["P3V3_STBY", "USB_D_P", "I2C_SCL"];
const word = (str, x, y) => ({ str, x, y, width: 0.03, height: 0.01 });
// A part number printed right after U2's Ref Des (centred at 510, 94; 7 pt): the reader takes it for the part's own label.
const partNumber = text => s => s.label(text, 513.85 + 2 + text.length * 7 * 0.55 / 2, 94);
const pinPage = (base, work, k, extra = {}) => ({ textComparable: true, graphicsComparable: true, fullPaint: { state: "different", width: 800, height: 600 }, textChanges: [], regions: [], sizeChanged: false,
  pages: { base: 5, work: 7 }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]), ...extra });

test("words printed inside a part are its pin names: one reference line per part, never a Ref Des, line name or text difference", () => {
  // 2026-12-02 (「為什麼他會去看零件內部寫什麼？他不是應該看pin角而已嗎？」): IN_A1 / INA1 inside a buffer were listed one by one.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES), 5), work = k.readCircuitPageNetlist(circuit(OWN, NAMES, { numbered: true }), 7);
  assert.deepEqual(plain(base.parts.map(part => part.ref)), ["U2"], "the outline of each part of three pins or more");
  const inside = [{ kind: "changed", before: word("IN_A1", 0.63, 0.19), after: word("INA1", 0.63, 0.19) }, { kind: "added", after: word("OUTY1", 0.63, 0.22) }];
  const summary = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { textChanges: inside }), null, 40, null);
  assert.deepEqual(plain(summary.findings.map(finding => finding.title)), ["不算錯：U2 零件裡印的字和另一版不同 3 處（腳名稱等）"]);
  assert.equal(summary.own, 0);
  assert.match(summary.findings[0].workingEvidence, /INA1、OUTY1|OUTY1、INA1/);
  // Redrawn: INA1 and OUTY1 look like part numbers, yet inside a part they are its pin names, never a missing Ref Des.
  const contentChanges = [{ side: "base", type: "net", token: "IN_A1", count: 1, item: word("IN_A1", 0.63, 0.19) }, { side: "work", type: "refdes", token: "INA1", count: 1, item: word("INA1", 0.63, 0.19) },
    { side: "work", type: "refdes", token: "OUTY1", count: 1, item: word("OUTY1", 0.63, 0.22) }, { side: "work", type: "refdes", token: "R77", count: 1, item: word("R77", 0.3, 0.9) }];
  // (R77 is printed for a part the reading could not find: the reader says so. A word it found nothing for is none.)
  const redrawn = local.summarizeCircuitLocalDiff(pinPage(base, { ...work, looseRefs: ["R77"] }, k, { graphicsComparable: false, redrawn: "layout", contentChanges }), null, 40, null);
  const titles = redrawn.findings.map(finding => finding.title);
  assert.ok(titles.includes("不算錯：U2 零件裡印的字和另一版不同 3 處（腳名稱等）"), titles.join(" | "));
  assert.ok(!titles.some(title => /INA1|OUTY1/.test(title) && !title.includes("U2 零件裡")), titles.join(" | "));
  assert.ok(titles.some(title => title === "本頁只在比對版讀到的零件編號：R77"), "a Ref Des outside any part is still compared");
  const none = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { graphicsComparable: false, redrawn: "layout", contentChanges }), null, 40, null).findings;
  assert.ok(!none.some(finding => /只在比對版讀到的零件編號/.test(finding.title)) && none.some(finding => finding.title.startsWith("參考：其他字不一樣") && /R77/.test(finding.workingEvidence)), "a word of a note shaped like one is named for reference");
});

test("a sheet drawn again passes when its content is the same and every pin read connects the same", () => {
  // Owner 2026-12-02: 「即使是整頁重畫，也不可能完全不能比，對吧？…你還是要能比呀」.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts"), review = loader()("src/components/circuit-changes/circuitPdfAiReview.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES), 5), work = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { numbered: true }), 7);
  const elsewhere = { box: { x: .45, y: .25, width: .1, height: .05 }, baseBox: { x: .2, y: .25, width: .1, height: .05 }, base: false, work: true };
  const diff = pinPage(base, work, k, { graphicsComparable: false, redrawn: "layout", contentChanges: [], regions: [elsewhere] });
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  assert.deepEqual(plain(summary.findings.map(finding => finding.title)), []);
  assert.equal(summary.passed, true); assert.equal(summary.wiringUnread, undefined);
  assert.equal(review.circuitLocalReviewSettled(diff, summary), true);
  const stored = review.buildCircuitLocalReport({ official: { id: "official", name: "official.pdf", page: 5 }, working: { id: "working", name: "working.pdf", page: 7 }, userName: "RD", diff });
  assert.equal(stored.local.passed, true); assert.equal(stored.local.byContent, true); assert.equal(review.isCircuitReportIdentical(stored), true);
  assert.match(stored.summary, /重畫的圖：照零件編號、線名、數值與腳位接法比對，沒有不同/);
  assert.ok(stored.checks.every(check => check.state === "no-visible-issue"));
});

test("where both drawings are read by their pins, a word that is no Ref Des or line name and a drawing difference are for reference only", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  // The redraw has a part U9 the reference does not: a drawing difference at its pins is compared by nothing, so it stays.
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { extra: partNumber("QMX4410NV-GP") }), 5);
  const work = k.readCircuitPageNetlist(circuit(OWN, NAMES, { extra: s => { partNumber("QMX4410NV_REV2_B")(s); s.part("U9", 300, 400, { left: ["1", "2", "3"] }); } }), 7);
  assert.ok(work.partWords.includes("QMX4410NV_REV2_B"), "read as U2's own label");
  // A word shaped like a line name that is no part's label stays to check, even when the reader hung it on no line.
  const named = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { textChanges: [{ kind: "changed", before: word("PCIE_RX_P", 0.1, 0.7), after: word("PCIE_RX_N", 0.1, 0.7) }] }), null, 40, null);
  assert.ok(named.findings.some(finding => finding.title === "字改了：PCIE_RX_P → PCIE_RX_N"), named.findings.map(finding => finding.title).join(" | "));
  const u9 = work.pins.find(pin => pin.ref === "U9");
  const textChanges = [{ kind: "changed", before: word("QMX4410NV-GP", 0.1, 0.8), after: word("QMX4410NV_REV2_B", 0.1, 0.8) }, { kind: "added", after: word("R77", 0.3, 0.9) }];
  const regions = [{ box: { x: 0.3, y: 0.55, width: 0.03, height: 0.02 }, base: true, work: true }, { box: { ...u9.box }, base: false, work: true }];
  const summary = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { textChanges, regions }), null, 40, null);
  const titles = summary.findings.map(finding => finding.title);
  assert.ok(titles.includes("參考：字改了：QMX4410NV-GP → QMX4410NV_REV2_B（接法照腳位比過）"), titles.join(" | "));
  // Lines drawn another way where the pins compared the wiring are not listed (owner 2026-12-02: 「如果他只是線條不太一樣，
  // 你也不用再報」), only counted as left out.
  assert.ok(!titles.includes("參考：這裡的線或符號不一樣（接法照腳位比過）"), titles.join(" | "));
  assert.equal(summary.hidden, 2);
  assert.ok(titles.includes("比對版多了：R77"), "a Ref Des is still compared");
  assert.ok(!titles.some(title => /線或符號/.test(title)), "beside a part only one drawing has, the part itself is listed, not its lines again");
  for (const title of titles.filter(title => title.endsWith("（接法照腳位比過）"))) assert.ok(local.isCircuitReferenceFinding({ title }) && local.isCircuitPinExplainedFinding({ title }));
  // The pins could not decide (the page read too poorly): everything is listed to check as before.
  const unread = local.summarizeCircuitLocalDiff({ ...pinPage(base, work, k, { textChanges, regions }), netlists: undefined, pins: undefined }, null, 40, null);
  assert.ok(unread.findings.some(finding => finding.title === "字改了：QMX4410NV-GP → QMX4410NV_REV2_B"));
});

test("pin numbers that only moved are not compared by place, whether the pins were read or not; exchanged ones still are", () => {
  // 2026-12-02: the screw sheet shifted as a whole and listed 35 「數字標示 N 的位置改變」 to judge; then the owner: 「文字比對你
  // 只需要比對他寫的對不對？不需要給我去比他的位置」. Where a pin number sits is not compared; the words moved are one line.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES), 5), work = k.readCircuitPageNetlist(circuit(OWN, NAMES), 7);
  const moved = ["1", "2", "3", "4"].map((pin, i) => ({ kind: "moved", checkPlacement: "terminal", before: word(pin, 0.1, 0.8 + i * 0.02), after: word(pin, 0.14, 0.8 + i * 0.02) }));
  for (const page of [pinPage(base, work, k, { textChanges: moved }), { ...pinPage(base, work, k, { textChanges: moved }), netlists: undefined, pins: undefined }]) {
    const titles = local.summarizeCircuitLocalDiff(page, null, 40, null).findings.map(finding => finding.title);
    assert.deepEqual(plain(titles.filter(title => /腳號|數字標示|換了位置/.test(title))), [], titles.join(" | "));
    assert.ok(!titles.some(title => /位置不同/.test(title)), titles.join(" | "));
  }
  // Two pin numbers exchanged at the same pins: what is printed at each pin changed, still listed with both places boxed.
  const swapped = [{ kind: "changed", checkPlacement: "swap", before: word("1", 0.1, 0.8), after: word("2", 0.1, 0.8) }, { kind: "changed", checkPlacement: "swap", before: word("2", 0.1, 0.82), after: word("1", 0.1, 0.82) }];
  const swaps = local.summarizeCircuitLocalDiff({ ...pinPage(base, work, k, { textChanges: swapped }), netlists: undefined, pins: undefined }, null, 40, null).findings.filter(finding => finding.title.startsWith("同一位置的標示互換"));
  assert.equal(swaps.length, 2);
  assert.ok(swaps.every(finding => finding.officialBox && finding.workingBox));
});

test("a page the pins decided is stored and read back: a check says 沒有不同 only with nothing of its kind listed", () => {
  // The browser run caught it: reference lines under a check marked 沒有不同 broke the stored record's rule.
  const k = service(), load = loader(), local = load("src/components/circuit-changes/circuitPdfLocalDiff.ts"), review = load("src/components/circuit-changes/circuitPdfAiReview.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { extra: partNumber("QMX4410NV-GP") }), 5), work = k.readCircuitPageNetlist(circuit(OWN, NAMES, { extra: partNumber("QMX4410NV_REV2_B"), numbered: true }), 7);
  const side = (id, page) => ({ id, name: `${id}.pdf`, page });
  const store = diff => review.normalizeCircuitPdfAiReviewReport(JSON.parse(JSON.stringify(review.buildCircuitLocalReport({ official: side("official", 5), working: side("working", 7), userName: "RD", diff }))));
  const quiet = store(pinPage(base, work, k, { textChanges: [{ kind: "changed", before: word("QMX4410NV-GP", 0.1, 0.8), after: word("QMX4410NV_REV2_B", 0.1, 0.8) }],
    regions: [{ box: { x: 0.3, y: 0.55, width: 0.03, height: 0.02 }, base: true, work: true }] }));
  assert.ok(quiet, "the record is valid");
  const connectivity = quiet.checks.find(check => check.category === "connectivity");
  // The line drawn another way is not listed (method 20), so nothing of this kind is: 沒有不同.
  assert.equal(connectivity.state, "no-visible-issue");
  assert.match(connectivity.note, /每支腳接到哪裡都比過，沒有不同。$/);
  assert.ok(!quiet.findings.some(finding => /線或符號/.test(finding.title)));
  assert.ok(quiet.findings.every(finding => local.isCircuitReferenceFinding(finding)));
  // Nothing of a kind listed at all: 沒有不同.
  const clean = store(pinPage(base, work, k, { fullPaint: { state: "equal", width: 800, height: 600 } }));
  assert.ok(clean); assert.equal(clean.checks.find(check => check.category === "connectivity").state, "no-visible-issue");
  // Only a line drawn another way where the pins compared the wiring, and a word that moved: the page passes and reads 兩版相同.
  const passed = store(pinPage(base, work, k, { fullPaint: { state: "different", width: 800, height: 600 }, regions: [{ box: { x: 0.3, y: 0.55, width: 0.03, height: 0.02 }, base: true, work: true }],
    textChanges: [{ kind: "moved", before: word("NOTE_A", 0.1, 0.9), after: word("NOTE_A", 0.5, 0.9) }] }));
  assert.ok(passed, "the record is valid");
  assert.deepEqual(plain(passed.findings), []);
  assert.equal(passed.local.passed, true); assert.equal(passed.local.identical, true); assert.equal(passed.local.fullPaint, "different");
  assert.equal(review.isCircuitReportIdentical(passed), true);
  assert.ok(passed.checks.every(check => check.state === "no-visible-issue"));
  assert.match(passed.summary, /兩版內容相同：字只是位置不同、線只是畫法不同的地方不列出/);
});

test("a page one drawing has as a picture lists nothing: no missing words, no lines, no 判讀有問題; an AI service reads it when chosen", () => {
  // 2026-12-02: the redraw's PWR SEQUENCE block diagram read few words, and every block name of the reference was listed.
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const removed = Array.from({ length: 12 }, (_, index) => ({ kind: "removed", before: word(index % 2 ? `U${index + 10}` : `NET_${index}`, 0.05 + index * 0.06, 0.3) }));
  const diff = { textComparable: true, graphicsComparable: true, fullPaint: { state: "different", width: 800, height: 600 }, words: { base: 40, work: 6 }, textChanges: removed,
    regions: [{ box: { x: 0.5, y: 0.5, width: 0.05, height: 0.02 }, base: false, work: true }], sizeChanged: false, pages: { base: 6, work: 6 } };
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  // Owner 2026-12-02: 「你只需要直接用AI讀取內容不就好了，他們只要沒有不一樣，就算過了要不然就乾脆不要你也不用顯示」.
  assert.deepEqual(plain(summary.findings), []);
  assert.equal(summary.picture, "work"); assert.equal(summary.passed, true);
  const review = loader()("src/components/circuit-changes/circuitPdfAiReview.ts");
  assert.equal(review.circuitLocalReviewSettled(diff, summary), false, "left for an AI service to read when one is chosen");
  const stored = review.buildCircuitLocalReport({ official: { id: "official", name: "official.pdf", page: 6 }, working: { id: "working", name: "working.pdf", page: 6 }, userName: "RD", diff });
  assert.equal(stored.local.picture, true); assert.equal(review.isCircuitReportIdentical(stored), true);
  assert.match(stored.summary, /一版是圖片（字選不起來）、另一版是文字，沒有逐字比對，不列項目/);
  // A page with no words at all on one side and many on the other is such a page too.
  assert.equal(local.circuitSparseSide({ textComparable: false, words: { base: 0, work: 30 } }), "base");
  assert.ok(!summary.findings.some(finding => finding.title.startsWith("比對版少了")));
  // The page is looked at once as a whole (owner 2026-12-02: 「有的是只有圖有的是只有文字，你就不要給我重複比對」): the
  // redraw's words drawn as lines are not listed again spot by spot.
  assert.ok(!summary.findings.some(finding => finding.title.endsWith("（這一頁有一版的字讀不到）") || /線或符號|影像不同/.test(finding.title)), summary.findings.map(finding => finding.title).join(" | "));
  const painted = local.summarizeCircuitLocalDiff({ ...diff, regions: [...diff.regions, { box: { x: 0.1, y: 0.7, width: 0.05, height: 0.02 }, base: true, work: true, paintOnly: true }] }, null, 40, null);
  assert.ok(!painted.findings.some(finding => /影像不同/.test(finding.title)), "nor the paint of the page");
  // A third or more, or few words on both: compared word by word as before.
  assert.equal(local.circuitSparseSide({ textComparable: true, words: { base: 40, work: 14 } }), null);
  assert.equal(local.circuitSparseSide({ textComparable: true, words: { base: 12, work: 2 } }), null);
  assert.equal(local.circuitSparseSide({ textComparable: true, words: { base: 3, work: 30 } }), "base");
});

test("a renamed line is boxed only at words its rename explained, never at a word another finding lists (ChatGPT review 2026-12-02)", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["NET_A", "USB_D_P", "I2C_SCL"]), 5), work = k.readCircuitPageNetlist(circuit(OWN, ["NET_B", "USB_D_P", "I2C_SCL"]), 7);
  const textChanges = [{ kind: "changed", before: word("NET_A", 0.1, 0.1), after: word("WRONG_NET", 0.1, 0.1) }, { kind: "changed", before: word("NET_A", 0.3, 0.8), after: word("NET_B", 0.31, 0.8) }];
  const summary = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { textChanges }), null, 40, null);
  const renamed = summary.findings.find(finding => finding.title.endsWith("NET_A → NET_B"));
  assert.ok(renamed.officialBox.y > 0.7 && renamed.workingBox.y > 0.7, "boxed at the rename the pins explained, not at the other NET_A");
  assert.ok(summary.findings.some(finding => finding.title.startsWith("字改了：NET_A → WRONG_NET")), "the other rewrite is still its own finding");
});

test("a renamed line found through a part turned round is boxed at a pin on that line in both drawings (ChatGPT review 2026-12-02)", () => {
  const k = service(), at = x => ({ x, y: 0.5, width: 0.01, height: 0.01 });
  const sheetOf = (page, pins, names) => ({ page, roles: REFERENCE, pins, names, stats: { wires: 1, pins: pins.length, parts: 4, unnamedParts: 0, unnumberedPins: 0, dots: 0 } });
  // R1 is drawn the other way round in the redraw: its pin 1 sits on the other line there.
  const base = sheetOf(1, [{ ref: "R1", pin: "1", net: 0, box: at(0.1) }, { ref: "R1", pin: "2", net: 1, box: at(0.11) }, { ref: "U1", pin: "1", net: 0, box: at(0.2) }, { ref: "U2", pin: "1", net: 1, box: at(0.3) }, { ref: "U3", pin: "1", net: 0, box: at(0.4) }],
    [{ net: 0, names: ["OLD_LINE"] }, { net: 1, names: ["OTHER"] }]);
  const work = sheetOf(1, [{ ref: "R1", pin: "1", net: 1, box: at(0.6) }, { ref: "R1", pin: "2", net: 0, box: at(0.61) }, { ref: "U1", pin: "1", net: 0, box: at(0.7) }, { ref: "U2", pin: "1", net: 1, box: at(0.8) }, { ref: "U3", pin: "1", net: 0, box: at(0.9) }],
    [{ net: 0, names: ["NEW_LINE"] }, { net: 1, names: ["OTHER"] }]);
  const pair = k.compareCircuitNetlists([base], [work]).pairs.find(entry => entry.base.includes("OLD_LINE"));
  assert.deepEqual(plain(pair.box), plain({ base: at(0.2), work: at(0.7) }));
});

test("a line name read by its colour (CLK → SYNC) is a renamed line too, never also a rewritten word (ChatGPT review 2026-12-02)", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["CLK", "USB_D_P", "I2C_SCL"]), 5), work = k.readCircuitPageNetlist(circuit(OWN, ["SYNC", "USB_D_P", "I2C_SCL"], { numbered: true }), 7);
  const summary = local.summarizeCircuitLocalDiff(pinPage(base, work, k, { textChanges: [{ kind: "changed", before: word("CLK", 0.3, 0.18), after: word("SYNC", 0.3, 0.18) }] }), null, 40, null);
  const titles = summary.findings.map(finding => finding.title);
  assert.ok(titles.includes("不算錯：線名和基準版不一樣、但接到同樣腳位的線 CLK → SYNC"), titles.join(" | "));
  assert.ok(!titles.some(title => title.startsWith("字改了")), titles.join(" | "));
  assert.equal(summary.own, 0);
  assert.ok(summary.findings.find(finding => finding.title.endsWith("CLK → SYNC")).officialBox.x < 0.3);
});

test("a line name that is wrong is boxed where each drawing prints it, not at a pin somewhere along the line (2026-12-24)", () => {
  // Owner: 「圈出來的東西也不夠準確」. In a benchmark of 1,063 single changes, 50 of the 54 boxes that were not on the change
  // were this finding: the name had been changed, and the box sat on a pin of the line, anywhere on the sheet.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const other = pagePair(k, 3, [{ names: ["RAIL_MB"], pins: ["J5.1", "J5.2"] }]);
  const here = pagePair(k, 4, [{ names: ["RAIL_BP"], pins: ["J6.1", "J6.2", "J6.3"] }], [{ names: ["RAIL_MB"], pins: ["J6.1", "J6.2", "J6.3"] }]);
  const names = k.compareCircuitLineNames([other, here]);
  const wrong = textChanges => local.summarizeCircuitLocalDiff({ ...pageDiff(here), textChanges }, null, 40, { base: new Map(), work: new Map(), names }).findings.filter(finding => finding.title.includes("線名對不上"));
  const holds = (box, item) => Boolean(box) && item.x + item.width / 2 > box.x && item.x + item.width / 2 < box.x + box.width && item.y + item.height / 2 > box.y && item.y + item.height / 2 < box.y + box.height;
  // The name was rewritten in the middle of the sheet; the line's pins are in its top left corner.
  const label = word("RAIL_BP", 0.62, 0.48), pin = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const [boxed, ...more] = wrong([{ kind: "changed", before: label, after: { ...label, str: "RAIL_MB" } }]);
  assert.equal(more.length, 0);
  assert.equal(boxed?.title, "線名對不上：基準版 RAIL_BP，比對版 RAIL_MB");
  // Names are printed in lists, one line under the other: the box clears the word by 0.15 % of the page up and down, so
  // that it does not run through the names above and below it (0.4 % until 2026-12-24).
  assert.ok(Math.abs(boxed.officialBox.height - (label.height + 0.003)) < 1e-9 && Math.abs(boxed.officialBox.width - (label.width + 0.008)) < 1e-9, JSON.stringify(boxed.officialBox));
  assert.equal(boxed.priority, "high");
  assert.ok(holds(boxed.officialBox, label) && holds(boxed.workingBox, label), `both boxes are on the name: ${JSON.stringify([boxed.officialBox, boxed.workingBox])}`);
  assert.ok(!holds(boxed.workingBox, pin) && boxed.workingBox.width < 0.06 && boxed.workingBox.height < 0.03, "the name's own box, not a region and not the pin");
  assert.match(boxed.location, /中/);
  assert.match(boxed.suggestion, /框起來的是兩版印這條線線名的地方/);
  // A name only one drawing prints here (the other prints it on another sheet): each side that has it is boxed on it.
  const [added] = wrong([{ kind: "added", after: { ...label, str: "RAIL_MB" } }]);
  assert.ok(holds(added.workingBox, label) && holds(added.officialBox, pin), JSON.stringify([added.officialBox, added.workingBox]));
  // The names are not among this page's words (they differ on another sheet): a pin of the line, and the finding says so.
  const [pinned] = wrong([]);
  assert.ok(holds(pinned.officialBox, pin) && holds(pinned.workingBox, pin), JSON.stringify([pinned.officialBox, pinned.workingBox]));
  assert.match(pinned.suggestion, /兩版印的線名沒有不同（或沒有印這條線的線名），框起來的是這條線的一支腳/);
  // The words do not show it (the name stands elsewhere on the page too), but the reading of each drawing found the name on
  // this line: boxed there. With the name placed in one drawing only, that one is boxed on it and the finding says which.
  const spot = { x: 0.7, y: 0.3, width: 0.04, height: 0.008 }, placedOn = sides => {
    const netlists = Object.fromEntries(Object.entries(here.netlists).map(([side, netlist]) => [side, sides.includes(side) ? { ...netlist, names: netlist.names.map(entry => ({ ...entry, at: entry.names.map(() => spot) })) } : netlist]));
    const pair = { pages: here.pages, netlists, pins: k.compareCircuitNetlists([netlists.base], [netlists.work]) };
    return local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, { base: new Map(), work: new Map(), names: k.compareCircuitLineNames([other, pair]) }).findings.find(finding => finding.title.includes("線名對不上"));
  };
  const read = placedOn(["base", "work"]);
  assert.ok(holds(read.officialBox, spot) && holds(read.workingBox, spot) && !holds(read.workingBox, pin), JSON.stringify([read.officialBox, read.workingBox]));
  assert.match(read.suggestion, /框起來的是兩版印這條線線名的地方/);
  const half = placedOn(["work"]);
  assert.ok(holds(half.officialBox, pin) && holds(half.workingBox, spot), JSON.stringify([half.officialBox, half.workingBox]));
  assert.match(half.suggestion, /基準版這一頁那個線名沒有改（或沒有印），框的是這條線的一支腳/);
});

test("names both drawings print where they were are not what changed: the line is boxed at its pin, not at an untouched name (2026-12-24)", () => {
  // Two pin numbers of a chip exchanged: the lines and their names stand as they were, and the comparison says each line
  // carries the other's name. Boxed at the names, the mark sat away from the two pins that were changed (11 of 83 such
  // changes of the benchmark, the first time the name was boxed wherever the reading had found it).
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const spots = { PAIR_P: { x: 0.6, y: 0.4, width: 0.03, height: 0.008 }, PAIR_N: { x: 0.6, y: 0.41, width: 0.03, height: 0.008 } }, elsewhere = { x: 0.3, y: 0.7, width: 0.03, height: 0.008 };
  const placed = (netlist, where = spots) => ({ ...netlist, names: netlist.names.map(entry => ({ ...entry, at: entry.names.map(name => where[name] ?? null) })) });
  const base = placed(sheetNet(4, [{ names: ["PAIR_P"], pins: ["U5.7"] }, { names: ["PAIR_N"], pins: ["U5.8"] }]));
  const exchanged = sheetNet(4, [{ names: ["PAIR_P"], pins: ["U5.8"] }, { names: ["PAIR_N"], pins: ["U5.7"] }]);
  const untouched = k.compareCircuitNetlists([base], [placed(exchanged)]);
  assert.deepEqual(plain(untouched.pairs.map(pair => `${pair.base} → ${pair.work}: ${pair.label ? "name" : "pin"}`)).sort(), ["PAIR_N → PAIR_P: pin", "PAIR_P → PAIR_N: pin"]);
  const pair = { pages: { base: 4, work: 4 }, netlists: { base, work: placed(exchanged) }, pins: untouched };
  const listed = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, { base: new Map(), work: new Map(), names: k.compareCircuitLineNames([pair]) }).findings.filter(finding => finding.officialBox && /PAIR_P/.test(finding.title));
  assert.ok(listed.length >= 1, "the exchange is listed");
  for (const finding of listed) {
    assert.ok(finding.officialBox.y < 0.2 && finding.workingBox.y < 0.2, `${finding.title}: at the pin (top of the sheet), not at the names in its middle`);
    assert.match(finding.suggestion, /兩版印的線名沒有不同（或沒有印這條線的線名），框起來的是這條線的一支腳/);
  }
  // A name the checked drawing prints somewhere else is a name that was moved or rewritten: that one is boxed.
  const moved = k.compareCircuitNetlists([base], [placed(exchanged, { ...spots, PAIR_N: elsewhere })]);
  assert.deepEqual(plain(moved.pairs.find(entry => entry.work.includes("PAIR_N")).label), { work: elsewhere });
  assert.deepEqual(plain(moved.pairs.find(entry => entry.base.includes("PAIR_N")).label), { base: spots.PAIR_N });
});

test("two lines that swapped names are never listed as 不算錯, and a new name the reference gives another line is said plainly", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["NET_A", "NET_B", "I2C_SCL"]), 5), work = k.readCircuitPageNetlist(circuit(OWN, ["NET_B", "NET_A", "I2C_SCL"]), 7);
  const swapped = local.summarizeCircuitLocalDiff(pinPage(base, work, k), null, 40, null).findings.map(finding => finding.title);
  assert.ok(!swapped.some(title => title.includes("接到同樣腳位的線")), swapped.join(" | "));
  assert.ok(swapped.filter(title => title.includes("線名對不上")).length === 2, swapped.join(" | "));
  // A rename whose new name the reference prints on another line elsewhere (both ends agree here): kept a rename, and says so.
  const plainBase = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES), 5), renamedWork = k.readCircuitPageNetlist(circuit(OWN, ["3V3_SB", "USB_D_P", "I2C_SCL"]), 7);
  const diff = pinPage(plainBase, renamedWork, k), names = k.compareCircuitLineNames([diff]);
  const cross = { base: new Map(), work: new Map(), names: { ...names, vocabulary: { base: [...names.vocabulary.base, "3V3_SB"], work: names.vocabulary.work } } };
  const renamed = local.summarizeCircuitLocalDiff(diff, null, 40, cross).findings.find(finding => finding.title.endsWith("P3V3_STBY → 3V3_SB"));
  assert.match(renamed.suggestion, /比對版的 3V3_SB 在基準版是另一條線的名字，可能是兩條線的名字對調了，請確認/);
});

test("on a page drawn in place, a renamed line is boxed at its rewritten names, else where the reading found the name, and at one of its pins only when neither tells", () => {
  const k = service(), load = loader(), local = load("src/components/circuit-changes/circuitPdfLocalDiff.ts"), ai = load("src/components/circuit-changes/circuitPdfAiReview.ts");
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["P3V3_STBY", "USB_D_P", "I2C_SCL"]), 5);
  const work = k.readCircuitPageNetlist(circuit(OWN, ["3V3_SB", "USB_DP", "I2C_SCL"], { numbered: true }), 7);
  const item = (str, x, y) => ({ str, x, y, width: 0.04, height: 0.01 });
  // P3V3_STBY → 3V3_SB is rewritten in place; USB_D_P → USB_DP is not among the words that differ.
  const textChanges = [{ kind: "changed", before: item("P3V3_STBY", 0.3, 0.18), after: item("3V3_SB", 0.31, 0.18) }];
  const pins = k.compareCircuitNetlists([base], [work]);
  const diff = { textComparable: true, graphicsComparable: true, fullPaint: { state: "different", width: 800, height: 600 }, textChanges, regions: [], sizeChanged: false,
    pages: { base: 5, work: 7 }, netlists: { base, work }, pins };
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  const renamed = summary.findings.filter(finding => finding.title.startsWith("不算錯：線名和基準版不一樣"));
  assert.equal(renamed.length, 2, summary.findings.map(finding => finding.title).join(" | "));
  const p3 = renamed.find(finding => finding.title.endsWith("P3V3_STBY → 3V3_SB")), usb = renamed.find(finding => finding.title.endsWith("USB_D_P → USB_DP"));
  assert.ok(p3.officialBox.x < 0.3 && p3.officialBox.x + p3.officialBox.width > 0.34 && p3.workingBox.x < 0.31 && p3.workingBox.x + p3.workingBox.width > 0.35, "the rewritten words, each drawing its own");
  // (2026-12-24: the name itself, where the reading of each drawing found it on the line; it was a pin of the line.)
  const pair = pins.pairs.find(entry => entry.base.includes("USB_D_P"));
  const within = (box, inner) => inner.x >= box.x && inner.y >= box.y && inner.x + inner.width <= box.x + box.width && inner.y + inner.height <= box.y + box.height;
  assert.ok(pair.label?.base && pair.label?.work, "the reading says where each drawing prints the name");
  assert.ok(within(usb.officialBox, pair.label.base) && within(usb.workingBox, pair.label.work), "the name in each drawing");
  assert.ok(!within(usb.workingBox, pair.box.work), "not the pin");
  // With no place for the name either: one of the line's pins in each drawing, as before.
  const bare = local.summarizeCircuitLocalDiff({ ...diff, pins: { ...pins, pairs: pins.pairs.map(({ label, ...rest }) => rest) } }, null, 40, null).findings.find(finding => finding.title.endsWith("USB_D_P → USB_DP"));
  assert.deepEqual(plain([bare.officialBox, bare.workingBox]), plain([pair.box.base, pair.box.work]), "one of the line's pins in each drawing");
  // Neither is a difference of the page: nothing of its own, no AI look needed.
  assert.equal(summary.own, 0);
  assert.equal(ai.circuitLocalReviewSettled(diff, summary), true);
});

test("a part none of whose pins are where the other drawing has them is one finding (its number is probably on another part)", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  // The two-pin part in series is an inductor (L1): a resistor has its own words, below.
  const titlesFor = series => {
    const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["A_NET", "B_NET", "C_NET"], { series }), 2);
    const work = k.readCircuitPageNetlist(circuit(OWN, ["A_NET", "B_NET", "C_NET"], { series, numbered: true }), 2);
    // The part of the checked drawing sits on two other lines: its pins are U1 pin 2's line and U2 pin 5's (a part numbered so elsewhere).
    const r1 = new Set(work.pins.filter(pin => pin.ref === series).map(pin => pin.net));
    const elsewhere = [work.pins.find(pin => pin.ref === "U1" && pin.pin === "2").net, work.pins.find(pin => pin.ref === "U2" && pin.pin === "5").net];
    work.pins = work.pins.map(pin => pin.ref === series ? { ...pin, net: elsewhere[pin.pin === "1" ? 0 : 1] } : pin);
    assert.equal(r1.size, 2);
    const pins = k.compareCircuitNetlists([base], [work]);
    const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 2, work: 2 }, netlists: { base, work }, pins };
    return local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(finding => finding.title);
  };
  const titles = titlesFor("L1");
  assert.ok(titles.includes("L1 兩版接到的地方都不一樣（可能是零件編號換了）"), titles.join(" | "));
  assert.equal(titles.filter(title => title.startsWith("L1")).length, 1);
  // A resistor the same way: which end is pin 1 is not looked at (2026-12-04), which lines its ends are on is (2026-12-17).
  const resistor = titlesFor("R1");
  assert.equal(resistor.filter(title => title.startsWith("R1 兩端接到別條線：基準版 A_NET／B_NET，比對版 ")).length, 1, resistor.join(" | "));
  assert.equal(resistor.filter(title => /R1/.test(title)).length, 1, resistor.join(" | "));
});

// 2026-12-04, owner: 「電源符號我們這邊也有人用圓形，你幫我把它改成這樣子也算對」: a round power symbol is still read (its name is
// the line's name), but it is no finding any more, triangle or round.
test("a round power symbol on the checked drawing is read with its name and colour, never a finding; a test point is not one", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const page = circuit(OWN, ["A_NET", "B_NET", "C_NET"]);
  const text = (str, cx, cy, colour) => page.texts.push({ str, colour, size: 5, rotated: false, x0: cx - str.length * 1.4, x1: cx + str.length * 1.4, y0: cy - 2.5, y1: cy + 2.5 });
  // VCC_CIRCLE: a 3 pt circle on a stem whose foot is the end of a line, the name above it.
  page.segments.push({ x1: 600, y1: 300, x2: 600, y2: 340, colour: OWN.wire, width: 0.5, path: 900 });
  page.rings = [{ x: 600, y: 296.4, size: 3, colour: "#000000" }];
  text("DEV3_VSB", 600, 290, "#ff0000");
  // A test point: a circle too, but a part with its Ref Des beside it.
  page.segments.push({ x1: 680, y1: 303.6, x2: 680, y2: 340, colour: OWN.wire, width: 0.5, path: 901 });
  page.rings.push({ x: 680, y: 300, size: 4.9, colour: OWN.body });
  text("TP1", 690, 300, "#000000");
  const work = k.readCircuitPageNetlist(page, 3);
  assert.deepEqual(plain(work.roundPower.map(mark => [mark.name, mark.textColour])), [["DEV3_VSB", "#ff0000"]]);
  const base = k.readCircuitPageNetlist(circuit(REFERENCE, ["A_NET", "B_NET", "C_NET"]), 3);
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, fullPaint: { state: "equal" }, pages: { base: 3, work: 3 }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) };
  assert.equal(local.isCircuitPageIdentical(diff), true, "round is as right as a triangle (2026-12-04): a page that is the same picture is the same");
  const findings = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings;
  assert.ok(!findings.some(finding => finding.title.includes("電源符號")), findings.map(finding => finding.title).join(" | "));
  assert.ok(!findings.some(finding => /圓圈的電源符號|公司標準/.test(`${finding.title}${finding.workingEvidence}${finding.suggestion}`)), findings.map(finding => finding.title).join(" | "));
});

test("all round power symbols of a page are read, each with its name, and none of them is a finding", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const page = circuit(OWN, ["A_NET", "B_NET", "C_NET"]);
  const text = (str, cx, cy, colour) => page.texts.push({ str, colour, size: 5, rotated: false, x0: cx - str.length * 1.4, x1: cx + str.length * 1.4, y0: cy - 2.5, y1: cy + 2.5 });
  page.rings = [];
  [["DEV3_VSB", 600], ["DEV4_VSB", 650], ["DEV3_VSB", 700]].forEach(([name, x], index) => {
    page.segments.push({ x1: x, y1: 300, x2: x, y2: 340, colour: OWN.wire, width: 0.5, path: 900 + index });
    page.rings.push({ x, y: 296.4, size: 3, colour: "#000000" });
    text(name, x, 290, "#000000");
  });
  const work = k.readCircuitPageNetlist(page, 3), base = k.readCircuitPageNetlist(circuit(REFERENCE, ["A_NET", "B_NET", "C_NET"]), 3);
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, fullPaint: { state: "equal" }, pages: { base: 3, work: 3 }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) };
  assert.deepEqual(plain(work.roundPower.map(mark => [mark.name, mark.textColour])), [["DEV3_VSB", "#000000"], ["DEV4_VSB", "#000000"], ["DEV3_VSB", "#000000"]]);
  const findings = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings;
  const power = findings.filter(finding => finding.title.includes("電源符號"));
  assert.equal(power.length, 0, findings.map(finding => finding.title).join(" | "));
});

test("a capacitor's two plates are one part with two pins, and values beside a line are not line names", () => {
  const k = service();
  const s = sheet(OWN);
  const u1 = s.part("U1", 100, 100, { right: ["1", "2"] });
  // C5: two plates 1.5 pt apart that do not touch, a pin on each.
  const line = (x1, y1, x2, y2, colour) => s.page.segments.push({ x1, y1, x2, y2, colour, width: 0.5, path: s.page.segments.length + 500 });
  line(296, 200, 304, 200, OWN.body); line(296, 201.5, 304, 201.5, OWN.body);
  line(300, 200, 300, 190, OWN.pin); line(300, 201.5, 300, 211.5, OWN.pin);
  s.page.texts.push({ str: "C5", colour: "#000000", size: 5, rotated: false, x0: 308, x1: 314, y0: 196, y1: 201 });
  s.wire(u1["1"], [300, u1["1"][1]], [300, 190]);
  s.wire([300, 211.5], [300, 240], [400, 240]);
  s.name("VDD_CORE", 220, u1["1"][1]);
  // A value printed in black just above the second line, among the line's own name.
  s.page.texts.push({ str: "10K", colour: "#000000", size: 5, rotated: false, x0: 340, x1: 348, y0: 233, y1: 238 });
  s.name("GND_SENSE", 370, 240);
  const netlist = k.readCircuitPageNetlist(s.page, 1, { wire: OWN.wire, pin: OWN.pin, body: OWN.body, name: OWN.name });
  assert.deepEqual(plain(netlist.pins.filter(pin => pin.ref === "C5").map(pin => pin.pin).sort()), ["1", "2"]);
  assert.equal(netlist.stats.unnamedParts, 0, "the second plate is not a part of its own");
  assert.deepEqual(plain(netlist.names.map(entry => entry.names.join()).sort()), ["GND_SENSE", "VDD_CORE"], "10K is a value, not a line name");
});

test("not fitted: a cross drawn over a part is the same as NOPOP beside it, a cross on one side only is a difference", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const s = sheet(OWN);
  const u1 = s.part("U1", 100, 100, { right: ["1", "2"] });
  const r7 = s.part("R7", 300, 100, { left: ["1"], right: ["2"], numbers: false });
  s.wire(u1["1"], [200, u1["1"][1]], [200, r7["1"][1]], r7["1"]);
  const stroke = (x1, y1, x2, y2, colour) => s.page.segments.push({ x1, y1, x2, y2, colour, width: 0.5, path: s.page.segments.length + 700 });
  // The company's not-fitted mark: a red cross over R7's body.
  stroke(305, 103, 335, 119, "#ff0000"); stroke(305, 119, 335, 103, "#ff0000");
  // A no-connect cross on U1 pin 2's free end is not a not-fitted mark.
  const [nx, ny] = u1["2"];
  stroke(nx - 2.3, ny - 2.3, nx + 2.3, ny + 2.3, "#804000"); stroke(nx - 2.3, ny + 2.3, nx + 2.3, ny - 2.3, "#804000");
  // A cross drawn in the wire colour between two lines never joins them.
  s.wire([400, 200], [420, 200]); s.name("NET_A", 410, 200);
  s.wire([430, 210], [450, 210]); s.name("NET_B", 440, 210);
  stroke(420, 200, 430, 210, OWN.wire); stroke(420, 210, 430, 200, OWN.wire);
  const netlist = k.readCircuitPageNetlist(s.page, 1, { wire: OWN.wire, pin: OWN.pin, body: OWN.body, name: OWN.name });
  assert.deepEqual(plain(netlist.crossed.map(entry => entry.ref)), ["R7"]);
  assert.ok(netlist.names.every(entry => entry.names.length === 1), `NET_A and NET_B stay two lines: ${JSON.stringify(plain(netlist.names))}`);
  // Part by part: NOPOP on one side and a cross on the other agree; a cross on one side only is a difference.
  const item = (str, x, y, width = 0.011, height = 0.005) => ({ str, x, y, width, height });
  const label = (text, x, y) => item(text, x, y + 0.006, 0.03, 0.005);
  const before = [item("R5", 0.3, 0.3), label("10KR2F-2-GP", 0.3, 0.3), item("NOPOP", 0.3, 0.318, 0.012, 0.005), item("R6", 0.5, 0.3), label("10KR2F-2-GP", 0.5, 0.3), item("R8", 0.7, 0.3), label("10KR2F-2-GP", 0.7, 0.3)];
  const after = [item("R5", 0.3, 0.3), label("10KOhm", 0.3, 0.3), item("R6", 0.5, 0.3), label("10KOhm", 0.5, 0.3), item("R8", 0.7, 0.3), label("10KOhm", 0.7, 0.3)];
  assert.deepEqual(plain(local.diffCircuitPartValues(before, after).filter(change => !change.unsure).map(change => [change.refdes, change.fitted])), [["R5", "base"]], "without the crosses R5 looks fitted in the redraw");
  const box = x => ({ x, y: 0.29, width: 0.02, height: 0.03 });
  const crossed = { base: new Map([["R8", box(0.69)]]), work: new Map([["R5", box(0.29)], ["R6", box(0.49)], ["R8", box(0.69)]]) };
  const { changes, leftovers } = local.matchCircuitPartValues(before, after, crossed);
  assert.deepEqual(plain(changes.filter(change => !change.unsure).map(change => [change.refdes, change.fitted, change.crossed])), [["R6", "work", "work"]]);
  assert.equal(leftovers.base.filter(mark => mark.key === "DNP").length, 0, "R5's NOPOP is explained by the cross on the other side");
  const [finding] = local.summarizeCircuitLocalDiff({ textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges: changes }).findings;
  assert.equal(finding.title, "R6 的上件狀態不一樣：比對版在零件上打叉（不上件），基準版沒有標");
  assert.match(finding.workingEvidence, /R6 上面打了叉/);
  assert.ok(finding.workingBox && finding.officialBox);
});

test("a value changed on one line of a pair has the same part on the pair's other line checked with it (SCL / SDA, P / N)", () => {
  // 2026-12-02, page 26 (「正常來講你查到了這一個另外一側應該也會有一個也是有問題的」): both series resistors went 0Ω → 51Ω,
  // only the SDA one was found. Here R11 sits in series on SDA, R12 on SCL; R21 / R22 pull SDA / SCL up to P3V3.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  assert.deepEqual(plain(k.circuitBusPartners("I2C1_SCL0")), ["I2C1_SDA0"]);
  assert.deepEqual(plain(k.circuitBusPartners("SPI_MISO")), ["SPI_MOSI"]);
  assert.deepEqual(plain(k.circuitBusPartners("P3V3")), []);
  const lines = [{ names: ["SMB_SDA"], pins: ["R11.1", "U1.2", "R21.1"] }, { names: ["SDA_CONN"], pins: ["R11.2", "J1.2"] },
    { names: ["SMB_SCL"], pins: ["R12.1", "U1.1", "R22.1"] }, { names: ["SCL_CONN"], pins: ["R12.2", "J1.1"] }, { names: ["P3V3"], pins: ["R21.2", "R22.2"] }];
  const page = (valueChanges, valueParts) => ({ ...pageDiff(pagePair(k, 4, lines)), valueChanges, valueParts });
  const change = (refdes, before, after) => ({ refdes, before: [before], after: [after] });
  const titles = diff => local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(finding => finding.title);
  // R12's value was not read in the redraw: listed to check, boxed at its pins in both drawings, not the pull-ups.
  const missed = local.summarizeCircuitLocalDiff(page([change("R11", "R:0", "R:51")], { base: { R11: "R:0", R12: "R:0", R21: "R:2200", R22: "R:2200" }, work: { R11: "R:51", R21: "R:2200", R22: "R:2200" } }), null, 40, null);
  const pair = missed.findings.find(finding => finding.title.startsWith("R12 "));
  assert.equal(pair?.title, "R12 的數值要和同一組的 R11 一起核對：R11 0Ω → 51Ω，R12 基準版讀到 0Ω、比對版沒有讀到數值", missed.findings.map(finding => finding.title).join(" | "));
  assert.ok(pair.officialBox && pair.workingBox, "boxed at R12's pins in both drawings");
  assert.match(pair.suggestion, /SMB_SDA 和 SMB_SCL|SDA_CONN 和 SCL_CONN/);
  assert.ok(!missed.findings.some(finding => /^R2[12] /.test(finding.title)), "a pull-up is not a series resistor's counterpart");
  // Read the same on both sides: the pair is no longer alike, still listed with what was read.
  assert.ok(titles(page([change("R11", "R:0", "R:51")], { base: { R11: "R:0", R12: "R:0" }, work: { R11: "R:51", R12: "R:0" } })).includes("R12 的數值要和同一組的 R11 一起核對：R11 0Ω → 51Ω，R12 兩版都讀到 0Ω"));
  // Both changed: each is its own finding, nothing more.
  const both = titles(page([change("R11", "R:0", "R:51"), change("R12", "R:0", "R:51")], { base: { R11: "R:0", R12: "R:0" }, work: { R11: "R:51", R12: "R:51" } }));
  assert.deepEqual(both.filter(title => /^R1[12] /.test(title)), ["R11 的數值不一樣：0Ω → 51Ω", "R12 的數值不一樣：0Ω → 51Ω"]);
  // A pull-up's counterpart is the other pull-up (same rail), never the series resistor.
  const pull = titles(page([change("R21", "R:2200", "R:4700")], { base: { R21: "R:2200", R22: "R:2200", R12: "R:0" }, work: { R21: "R:4700", R22: "R:2200" } }));
  assert.ok(pull.includes("R22 的數值要和同一組的 R21 一起核對：R21 2.2KΩ → 4.7KΩ，R22 兩版都讀到 2.2KΩ"), pull.join(" | "));
  assert.ok(!pull.some(title => title.startsWith("R12 ")));
  // A diff stored before 2026-12-02 has no part values: nothing is guessed.
  assert.ok(!titles(page([change("R11", "R:0", "R:51")], undefined)).some(title => title.includes("一起核對")));
  for (const title of [pair.title]) assert.equal(loader()("src/components/circuit-changes/circuitCheckRules.ts").circuitFindingRule({ title, category: "label-name" }), "V1");
});

test("value labels no part explains are listed one by one, each boxed where it is, when only one side has them", () => {
  // The same page: two 0Ω labels the reference prints that no part took, and nothing in the redraw. Before, one line said
  // 「基準版 0Ω 多 2 個」 and boxed only the first label.
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const label = (str, x, y) => ({ str, x, y, width: 0.03, height: 0.005 });
  const findings = local.summarizeCircuitLocalDiff({ textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges: [], regions: [], valueChanges: [],
    valueLeftovers: { base: [{ key: "R:0", item: label("0R", 0.16, 0.4) }, { key: "R:0", item: label("0R", 0.49, 0.37) }], work: [] } }).findings;
  const loose = findings.filter(finding => finding.title.startsWith("1 顆電阻的數值不一樣：基準版這裡標 0Ω"));
  assert.equal(loose.length, 2, findings.map(finding => finding.title).join(" | "));
  assert.ok(loose.every(finding => finding.officialBox && !finding.workingBox));
  assert.notDeepEqual(plain(loose[0].officialBox), plain(loose[1].officialBox), "each label boxed where it is");
  assert.ok(!findings.some(finding => finding.title.includes("標示數量不一樣")));
});

test("bus basic checks on names alone: P named N on a real pair, SCL named SDA, MOSI named MISO, TX named RX are doubts until the other end is read", () => {
  const k = service();
  const box = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const sheetOf = (number, pairs, extra = []) => ({
    netlists: { base: { page: number, names: [...pairs.map((pair, net) => ({ net, names: pair[0] })), ...extra.map((names, net) => ({ net: net + 50, names }))] }, work: { page: number, names: pairs.map((pair, net) => ({ net, names: pair[1] })) } },
    pins: { compared: 2, differences: [], agreeing: {}, onlyBase: 0, onlyWork: 0, pairs: pairs.map(([base, work]) => ({ base, work, pins: 2, box: { base: box, work: box } })) },
  });
  const names = k.compareCircuitLineNames([sheetOf(1, [
    [["PCIE_TX0_P"], ["SLOT_TX0_N"]], [["PCIE_TX0_N"], ["SLOT_TX0_P"]],
    [["I2C_SCL"], ["BMC_SDA"]], [["SPI_MOSI"], ["ROM_MISO"]], [["UART_TX"], ["DEBUG_RX"]],
    [["RESET_N"], ["SYS_RST_P"]],
  ])]);
  assert.deepEqual(plain(names.conflicts), {}, "no pin at the other end: nothing is proven");
  const kinds = Object.fromEntries(Object.entries(plain(names.unverified)).map(([key, conflict]) => [key, conflict.kind === "role" ? `role:${conflict.bus}:${conflict.strict}` : conflict.kind]));
  assert.deepEqual(kinds, { "PCIE_TX0_P↔SLOT_TX0_N": "polarity", "PCIE_TX0_N↔SLOT_TX0_P": "polarity", "I2C_SCL↔BMC_SDA": "role:I2C:true", "SPI_MOSI↔ROM_MISO": "role:SPI:true", "UART_TX↔DEBUG_RX": "role:收發:false" });
  assert.equal(names.renamed.base.RESET_N, "SYS_RST_P", "an active-low _N with no _P in the reference is not a pair");
});

test("a differential pair the reference draws on this sheet needs both halves in the checked drawing", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const box = { x: 0.2, y: 0.2, width: 0.01, height: 0.01 };
  const base = { page: 4, roles: {}, stats: {}, pins: [], names: [{ net: 0, names: ["PCIE_RX1_P"] }, { net: 1, names: ["PCIE_RX1_N"] }] };
  const work = { page: 4, roles: {}, stats: {}, pins: [{ ref: "U3", pin: "A7", net: 0, box }], names: [{ net: 0, names: ["SSD_RX1_P"] }] };
  const pins = { compared: 1, differences: [], agreeing: { U3: 1 }, onlyBase: 0, onlyWork: 0, pairs: [{ base: ["PCIE_RX1_P"], work: ["SSD_RX1_P"], pins: 1, box: { base: box, work: box } }] };
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 4, work: 4 }, netlists: { base, work }, pins };
  const titles = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(finding => finding.title);
  assert.ok(titles.includes("差動對少一條：比對版有 SSD_RX1_P，找不到 SSD_RX1_N"), titles.join(" | "));
  const whole = { ...diff, netlists: { base, work: { ...work, names: [...work.names, { net: 1, names: ["SSD_RX1_N"] }] } } };
  assert.ok(!local.summarizeCircuitLocalDiff(whole, null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "both halves drawn: nothing to say");
  // The other half drawn under another name, its pins joined the same way: it is there (ChatGPT review 2026-12-02).
  const baseWithPins = { ...base, pins: [{ ref: "U3", pin: "A7", net: 0, box }, { ref: "U3", pin: "A8", net: 1, box }] };
  const renamed = { ...diff, netlists: { base: baseWithPins, work: { ...work, pins: [...work.pins, { ref: "U3", pin: "A8", net: 1, box }], names: [...work.names, { net: 1, names: ["LANE1_MINUS"] }] } },
    pins: { ...pins, compared: 2, agreeing: { U3: 2 } } };
  assert.ok(!local.summarizeCircuitLocalDiff(renamed, null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "renamed other half: not missing");
  // The other half joins U3 A8 and R5 in the reference; the checked drawing draws both pins but cuts them apart: one pin
  // still agreeing does not make the half (ChatGPT review 2026-12-02).
  const split = pagePair(k, 4, [{ names: ["PCIE_RX1_P"], pins: ["U3.A7"] }, { names: ["PCIE_RX1_N"], pins: ["U3.A8", "R5.1"] }, { names: ["P3V3"], pins: ["R5.2"] }],
    [{ names: ["SSD_RX1_P"], pins: ["U3.A7"] }, { names: ["LANE1_MINUS"], pins: ["U3.A8"] }, { names: [], pins: ["R5.1"] }, { names: ["P3V3"], pins: ["R5.2"] }]);
  assert.ok(local.summarizeCircuitLocalDiff(pageDiff(split), null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "cut apart: still missing");
  // Renamed, its series resistor numbered the other way round; or drawn as two pieces under one name: it is there.
  const turned = pagePair(k, 4, [{ names: ["PCIE_RX1_P"], pins: ["U3.A7"] }, { names: ["PCIE_RX1_N"], pins: ["U3.A8", "R5.1"] }, { names: ["P3V3"], pins: ["R5.2"] }],
    [{ names: ["SSD_RX1_P"], pins: ["U3.A7"] }, { names: ["LANE1_MINUS"], pins: ["U3.A8", "R5.2"] }, { names: ["P3V3"], pins: ["R5.1"] }]);
  assert.ok(!local.summarizeCircuitLocalDiff(pageDiff(turned), null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "turned resistor: not missing");
  const pieces = pagePair(k, 4, [{ names: ["PCIE_RX1_P"], pins: ["U3.A7"] }, { names: ["PCIE_RX1_N"], pins: ["U3.A8", "U9.3"] }],
    [{ names: ["SSD_RX1_P"], pins: ["U3.A7"] }, { names: ["LANE1_MINUS"], pins: ["U3.A8"] }, { names: ["LANE1_MINUS"], pins: ["U9.3"] }]);
  assert.ok(!local.summarizeCircuitLocalDiff(pageDiff(pieces), null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "two pieces, one name: not missing");
  // Three pieces named X, Y and X/Y are one line (ChatGPT review 2026-12-02).
  const chain = pagePair(k, 4, [{ names: ["PCIE_RX1_P"], pins: ["U3.A7"] }, { names: ["PCIE_RX1_N"], pins: ["U3.A8", "U9.3", "U9.4"] }],
    [{ names: ["SSD_RX1_P"], pins: ["U3.A7"] }, { names: ["LANE_X"], pins: ["U3.A8"] }, { names: ["LANE_Y"], pins: ["U9.3"] }, { names: ["LANE_X", "LANE_Y"], pins: ["U9.4"] }]);
  assert.ok(!local.summarizeCircuitLocalDiff(pageDiff(chain), null, 40, null).findings.some(finding => finding.title.startsWith("差動對少一條")), "X, Y, X/Y: not missing");
});

// Owner 2026-12-02 (「他只是零件長的不同，腳位對的你也判不出來」): a pin only one drawing reads is never a finding. A part drawn
// with another symbol has other pins, and a pin one reading missed is a gap in that reading; the pins both drawings have are
// compared one by one. Such pins are one reference line a page (before: one finding per part, 26 on the E1.S sheets, none
// of them a difference).
test("a pin only one drawing has is one reference line a page, never a finding", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const shared = [{ names: ["P3V3"], pins: ["U7.1", "C5.1", "R12.2", "R13.2"] }, { names: ["GND"], pins: ["U7.2", "C5.2"] }, { names: ["PWR_OK"], pins: ["U7.4", "R13.1"] }];
  // The reference joins U7 pin 3 to R12 (EN_CTRL); pin 5 is drawn there too, joined to nothing. The checked drawing has neither.
  const pair = pagePair(k, 9, [...shared, { names: ["EN_CTRL"], pins: ["U7.3", "R12.1"] }, { names: [], pins: ["U7.5"] }], [...shared, { names: ["EN_CTRL"], pins: ["R12.1"] }]);
  assert.deepEqual(plain(pair.pins.differences), [], "the pins both drawings have are joined the same way");
  const findings = diff => local.summarizeCircuitLocalDiff(pageDiff(diff), null, 40, null).findings;
  const lines = diff => findings(diff).filter(finding => /兩版讀到的腳不一樣多/.test(finding.title));
  const [line, ...rest] = lines(pair);
  assert.equal(rest.length, 0, [line, ...rest].map(finding => finding?.title).join(" | "));
  assert.equal(line.title, "參考：1 顆零件兩版讀到的腳不一樣多（符號畫法不同，或有腳沒讀到），只比兩版都有的腳：U7");
  assert.ok(local.isCircuitReferenceFinding(line), "for reference: it does not count as a difference of the page");
  assert.equal(line.priority, "low");
  assert.match(line.officialEvidence, /U7 第 3 腳（第 3 腳和 R12\.1 接在一起）/);
  assert.equal(line.workingEvidence, "只有比對版讀到的腳：—。");
  assert.ok(line.officialBox && line.workingBox, "boxed on both sides: the pin in the reference, the part in the checked drawing");
  assert.ok(!findings(pair).some(finding => /^U7 /.test(finding.title)), "no finding of its own");
  // A capacitor one drawing read with one pin, and a part drawn with other pins in each drawing: the same line.
  const half = pagePair(k, 12, [{ names: ["P1V8"], pins: ["C30.1", "U5.1"] }, { names: ["GND"], pins: ["U5.2"] }],
    [{ names: ["P1V8"], pins: ["C30.1", "U5.1"] }, { names: ["GND"], pins: ["C30.2", "U5.2"] }]);
  assert.deepEqual(lines(half).map(finding => finding.title), ["參考：1 顆零件兩版讀到的腳不一樣多（符號畫法不同，或有腳沒讀到），只比兩版都有的腳：C30"]);
  assert.ok(!findings(half).some(finding => /^C30 /.test(finding.title)));
  const both = pagePair(k, 10, [{ names: ["P3V3"], pins: ["C9.1", "U2.1"] }, { names: ["GND"], pins: ["C9.2", "U2.2"] }, { names: ["N3"], pins: ["C9.3"] }, { names: ["N4"], pins: ["C9.4"] }],
    [{ names: ["P3V3"], pins: ["C9.1", "U2.1"] }, { names: ["GND"], pins: ["C9.2", "U2.2"] }, { names: ["N5"], pins: ["C9.5"] }]);
  const [c9, ...more] = lines(both);
  assert.equal(more.length, 0);
  assert.match(c9.officialEvidence, /C9 第 3、4 腳/); assert.match(c9.workingEvidence, /C9 第 5 腳/);
  // Several parts on a page are one line, in order.
  const several = pagePair(k, 13, [...shared, { names: ["EN_CTRL"], pins: ["U7.3", "R12.1"] }, { names: ["P1V8"], pins: ["C30.1", "U5.1"] }, { names: ["VSS"], pins: ["U5.2"] }],
    [...shared, { names: ["EN_CTRL"], pins: ["R12.1"] }, { names: ["P1V8"], pins: ["C30.1", "U5.1"] }, { names: ["VSS"], pins: ["C30.2", "U5.2"] }]);
  assert.deepEqual(lines(several).map(finding => finding.title), ["參考：2 顆零件兩版讀到的腳不一樣多（符號畫法不同，或有腳沒讀到），只比兩版都有的腳：C30、U7"]);
  // A resistor printed 1/3 in one drawing and unnumbered (guessed 1/2) in the other, joined the same way: the pins may be the
  // same, so the part drawn with other pins is unsure (ChatGPT review 2026-12-02).
  // C1 beside it is joined elsewhere, so R8 is reported as a part drawn with other pins.
  const turnedGuess = pagePair(k, 11, [{ names: ["NET_A"], pins: ["R8.1", "U1.1"] }, { names: ["NET_B"], pins: ["R8.3", "U1.2", "C1.1"] }, { names: ["GND"], pins: ["C1.2"] }],
    [{ names: ["NET_A"], pins: ["R8.2", "U1.1"] }, { names: ["NET_B"], pins: ["R8.1", "U1.2"] }, { names: ["NET_C"], pins: ["C1.1"] }, { names: ["GND"], pins: ["C1.2"] }]);
  turnedGuess.netlists.work.pins = turnedGuess.netlists.work.pins.map(pin => pin.ref === "R8" ? { ...pin, guessed: true } : pin);
  turnedGuess.pins = k.compareCircuitNetlists([turnedGuess.netlists.base], [turnedGuess.netlists.work]);
  const r8 = local.summarizeCircuitLocalDiff(pageDiff(turnedGuess), null, 40, null).findings.filter(finding => /^R8 兩版/.test(finding.title));
  assert.ok(r8.length && r8.every(finding => finding.certainty === "unclear"), r8.map(finding => `${finding.title} ${finding.certainty}`).join(" | "));
});

// 2026-12-02, the E1.S sheets: a board connector numbered 1A / 1B in the reference and 1_1 / 1_2 in the redraw has no pin
// number in common, so none of its pins was compared. It is compared by its lines: each line carries as many of its pins
// in both drawings (pieces of a line with one name are one line).
test("a part numbered another way in each drawing is compared by the lines its pins are on", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const rest = [{ names: ["P5V"], pins: ["U1.1", "C1.1"] }, { names: ["SIG_A"], pins: ["U1.2", "R1.1"] }, { names: ["SIG_B"], pins: ["U1.3", "R2.1"] }, { names: ["GND"], pins: ["U1.4", "C1.2"] }];
  const baseJ = [{ names: ["P5V"], pins: ["J1.1A"] }, { names: ["P5V"], pins: ["J1.1B"] }, { names: ["GND"], pins: ["J1.2A", "J1.PAD1"] }, { names: ["GND"], pins: ["J1.2B"] }, { names: ["SIG_A"], pins: ["J1.3A"] }, { names: ["SIG_A"], pins: ["J1.3B"] }, { names: ["SIG_B"], pins: ["J1.4A"] }];
  const workJ = last => [{ names: ["P5V"], pins: ["J1.1_1", "J1.1_2"] }, { names: ["GND"], pins: ["J1.2_1", "J1.2_2", "J1.15"] }, { names: ["SIG_A"], pins: ["J1.3_1"] }, { names: [last], pins: ["J1.3_2"] }, { names: ["SIG_B"], pins: ["J1.4_1"] }];
  const findings = pair => local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings;
  const same = findings(pagePair(k, 38, [...rest, ...baseJ], [...rest, ...workJ("SIG_A")]));
  const line = same.filter(finding => /J1/.test(finding.title));
  assert.deepEqual(line.map(finding => finding.title), ["參考：J1 兩版的腳號寫法不同（基準版 1A、1B、2A…，比對版 1_1、1_2、2_1…），改用接的線對照：8 支腳接的線都一樣"]);
  assert.ok(local.isCircuitReferenceFinding(line[0]));
  assert.ok(!same.some(finding => /兩版讀到的腳不一樣多/.test(finding.title)), "not also listed as pins only one drawing has");
  // One pin on another line in the checked drawing: the two lines whose count differs are named.
  const off = findings(pagePair(k, 38, [...rest, ...baseJ], [...rest, ...workJ("SIG_B")])).filter(finding => /J1/.test(finding.title));
  assert.deepEqual(off.map(finding => finding.title), ["J1 兩版的腳號寫法不同（基準版 1A、1B、2A…，比對版 1_1、1_2、2_1…），改用接的線對照，有 2 條線接的腳數不一樣（待確認）"]);
  assert.equal(off[0].certainty, "unclear");
  assert.match(off[0].officialEvidence, /SIG_A：第 3A、3B 腳（2 支）/); assert.match(off[0].workingEvidence, /SIG_A：第 3_1 腳（1 支）/);
  assert.match(off[0].officialEvidence, /SIG_B：第 4A 腳（1 支）/); assert.match(off[0].workingEvidence, /SIG_B：第 3_2、4_1 腳（2 支）/);
  assert.ok(off[0].officialBox && off[0].workingBox);
});

// 2026-12-02, the E1.S sheets: a rail carrying another rail's name moved every part on it, and the twelve parts were
// listed one by one with the cause said nowhere. Parts whose differing pins are all on one line in each drawing are one
// finding about that line.
test("three parts or more differing on one and the same line are one finding about the line", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const chip = (ref, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${ref}.${from + index}`);
  const ground = { names: ["GND"], pins: ["C1.2", "C2.2", "R3.2", "U5.6", "U6.6"] };
  const base = [{ names: ["RAIL_A"], pins: ["C1.1", "C2.1", "R3.1", ...chip("U5", 1, 5)] }, { names: ["RAIL_B"], pins: chip("U6", 1, 5) }, ground];
  const work = [{ names: ["RAIL_A"], pins: chip("U5", 1, 5) }, { names: ["RAIL_B"], pins: [...chip("U6", 1, 5), "C1.1", "C2.1", "R3.1"] }, ground];
  const pair = pagePair(k, 41, base, work);
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(findings.map(finding => finding.title), ["3 顆零件接在同一條線上，這條線兩版不一樣：基準版 RAIL_A，比對版 RAIL_B（C1、C2、R3）"]);
  assert.match(findings[0].officialEvidence, /這條線叫 RAIL_A/); assert.match(findings[0].workingEvidence, /這條線叫 RAIL_B.*同一條線上還有 U6.1/);
  assert.ok(findings[0].officialBox && findings[0].workingBox);
  // Two parts stay listed by themselves.
  const asInductors = lines => lines.map(line => ({ ...line, pins: line.pins.map(key => key.replace(/^C([12])\./, "L$1.")) }));
  const two = pagePair(k, 41, asInductors(base), asInductors([{ names: ["RAIL_A"], pins: ["R3.1", ...chip("U5", 1, 5)] }, { names: ["RAIL_B"], pins: [...chip("U6", 1, 5), "C1.1", "C2.1"] }, ground]));
  const listed = local.summarizeCircuitLocalDiff(pageDiff(two), null, 40, null).findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding)).map(finding => finding.title);
  assert.ok(listed.length === 2 && listed.every(title => /接的地方不一樣$/.test(title)), listed.join(" | "));
  assert.deepEqual(listed.map(title => title.split(" ")[0]), ["L1", "L2"]);
  // The same two as capacitors: each with the two lines its end went between (2026-12-17; 必須馬上修正).
  const capacitors = local.summarizeCircuitLocalDiff(pageDiff(pagePair(k, 41, base, [{ names: ["RAIL_A"], pins: ["R3.1", ...chip("U5", 1, 5)] }, { names: ["RAIL_B"], pins: [...chip("U6", 1, 5), "C1.1", "C2.1"] }, ground])), null, 40, null).findings;
  assert.deepEqual(capacitors.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding)).map(finding => finding.title),
    ["C1 有一端接到別條線：基準版 RAIL_A，比對版 RAIL_B", "C2 有一端接到別條線：基準版 RAIL_A，比對版 RAIL_B"]);
});

// 2026-12-03, found by the AI service's second look at the E1.S sheets: a pull-up drawn low on the sheet, inside the zone
// of the title block, went with the company name and the date as 「標題欄的字」, and its new number was listed nowhere.
test("a part drawn inside the title block's zone is still a part", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const item = (str, x, y) => ({ str, x, y, width: 0.03, height: 0.006 });
  const rest = [{ names: ["P3V3"], pins: ["U1.1", "C1.1"] }, { names: ["GND"], pins: ["U1.2", "C1.2"] }];
  const pair = pagePair(k, 39, [...rest, { names: ["SIG_A"], pins: ["U1.3", "R11.2"] }, { names: ["P3V3"], pins: ["R11.1"] }], [...rest, { names: ["SIG_A"], pins: ["U1.3", "R54.2"] }, { names: ["P3V3"], pins: ["R54.1"] }]);
  // The number is printed by the part's own pins; the sheet's title names the chip, whose pins are far from it.
  const at = ref => { const pin = pair.netlists.work.pins.find(entry => entry.ref === ref); return [pin.box.x, pin.box.y + 0.01]; };
  const far = ([x, y]) => [x > 0.5 ? x - 0.3 : x + 0.3, y > 0.5 ? y - 0.3 : y + 0.3];
  const diff = { ...pageDiff(pair), redrawn: "layout", contentChanges: [
    { side: "base", type: "refdes", token: "R11", count: 1, item: item("R11", 0.6, 0.5) },
    { side: "work", type: "refdes", token: "R54", count: 1, item: item("R54", ...at("R54")), frame: true },
    { side: "work", type: "refdes", token: "U1", count: 1, item: item("U1", ...far(at("U1"))), frame: true },
    { side: "work", type: "other", token: "ACME", count: 1, item: item("ACME", 0.9, 0.95), frame: true }] };
  const titles = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(finding => finding.title);
  assert.ok(titles.some(title => title.startsWith("本頁只在比對版讀到的零件編號：R54")), titles.join(" | "));
  assert.ok(titles.includes("不算錯：標題欄或圖框的字不一樣 2 個（公司、作者、日期等）"), titles.join(" | "));
});

test("a two-pin part numbered the other way round is boxed at the pin on the compared line, not at its other end", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  // L5 (an inductor: its pins are still judged) is numbered the other way round in the checked drawing, and its far end goes
  // to U1 pin 3 instead of pin 2.
  const turned = ref => pagePair(k, 12, [{ names: ["NET_A"], pins: [`${ref}.1`, "U1.1"] }, { names: ["NET_B"], pins: [`${ref}.2`, "U1.2"] }, { names: ["NET_C"], pins: ["U1.3"] }],
    [{ names: ["NET_A"], pins: [`${ref}.2`, "U1.1"] }, { names: ["NET_C"], pins: [`${ref}.1`, "U1.3"] }, { names: ["NET_B"], pins: ["U1.2"] }]);
  const pair = turned("L5");
  const [entry, ...rest] = pair.pins.differences;
  assert.equal(rest.length, 0, JSON.stringify(plain(pair.pins.differences)));
  assert.deepEqual(plain([entry.ref, entry.pin, entry.base.with, entry.work.with]), ["L5", "2", ["U1.2"], ["U1.3"]]);
  const l5pin1 = pair.netlists.work.pins.find(pin => pin.ref === "L5" && pin.pin === "1");
  assert.deepEqual(plain(entry.work.box), plain(l5pin1.box), "the checked drawing's L5 pin 1 is the end on NET_C");
  // The evidence names each drawing's own pin number.
  const finding = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings.find(item => item.title.startsWith("L5 "));
  assert.match(finding.officialEvidence, /^基準版：第 2 腳和 U1\.2 接在一起/);
  assert.match(finding.workingEvidence, /^比對版：第 1 腳和 U1\.3 接在一起/);
  // A resistor the same way: turned round is nothing, its far end on another line is a finding (2026-12-17); the evidence keeps
  // each drawing's own pin number.
  const resistor = turned("R5");
  assert.deepEqual(plain(resistor.pins.differences.map(item => [item.ref, item.pin, item.base.with, item.work.with])), [["R5", "2", ["U1.2"], ["U1.3"]]], "the comparison itself still finds it");
  const findings = local.summarizeCircuitLocalDiff(pageDiff(resistor), null, 40, null).findings;
  const line = findings.find(item => item.title === "R5 有一端接到別條線：基準版 NET_B，比對版 NET_C");
  assert.ok(line, findings.map(item => item.title).join(" | "));
  assert.match(line.officialEvidence, /^基準版：第 2 腳和 U1\.2 接在一起/);
  assert.match(line.workingEvidence, /^比對版：第 1 腳和 U1\.3 接在一起/);
});

test("one drawing that cannot be read: the finding names that side, and the other side's round power symbols are no finding (2026-12-04)", () => {
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const box = { x: 0.3, y: 0.3, width: 0.02, height: 0.02 };
  const work = { ...sheetNet(5, [{ names: ["P5V_AUX"], pins: ["U2.1", "C9.1"] }]), roundPower: [{ name: "P5V_AUX", box, textColour: "#000000" }] };
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 5, work: 5 }, readFailed: true, oneSide: { side: "work", netlist: work } };
  const titles = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(finding => finding.title);
  assert.ok(titles.includes("判讀有問題：基準版這一頁的圖讀不出來"), titles.join(" | "));
  assert.ok(!titles.some(title => title.includes("電源符號")), titles.join(" | "));
  // Neither side read: both said, nothing else from the drawing.
  const neither = local.summarizeCircuitLocalDiff({ ...diff, oneSide: undefined }, null, 40, null).findings.map(finding => finding.title);
  assert.ok(neither.includes("判讀有問題：基準版這一頁的圖讀不出來；比對版這一頁的圖讀不出來"), neither.join(" | "));
  assert.ok(!neither.some(title => title.startsWith("電源符號")));
});

test("off-page connectors: the sheet numbers beside a name are read, followed, and what is wrong on that sheet is noted here too", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  // Reading: "3,5" printed before SIG_A on its baseline, at the free end of a line.
  const s = sheet(OWN);
  const u1 = s.part("U1", 100, 100, { right: ["1", "2"] });
  s.wire(u1["1"], [260, u1["1"][1]]);
  const text = (str, x0, y1, colour) => s.page.texts.push({ str, colour, size: 5, rotated: false, x0, x1: x0 + str.length * 2.8, y0: y1 - 5, y1 });
  text("SIG_A", 268, u1["1"][1] + 2, OWN.name); text("3,5", 255.5, u1["1"][1] + 2, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 2, { wire: OWN.wire, pin: OWN.pin, body: OWN.body, name: OWN.name });
  assert.deepEqual(plain(read.offPage.map(link => [link.name, link.pages])), [["SIG_A", [3, 5]]]);
  // Following: sheet 2 names sheets 3 and 4; sheet 4 lacks SIG_B, sheet 3 has a re-wired pin on SIG_A.
  const box = { x: 0.3, y: 0.3, width: 0.02, height: 0.01 };
  const sheetOf = (page, names, links = [], differences = []) => ({ pages: { base: page, work: page }, contents: { base: [], work: names },
    netlists: { base: { page, names: [] }, work: { page, roles: { wire: "#000080" }, pins: [{ ref: "U9", pin: "1", net: 0, box }], names: names.map((name, net) => ({ net, names: [name] })), offPage: links } },
    pins: { compared: 1, differences, agreeing: {}, onlyBase: 0, onlyWork: 0, pairs: [] } });
  const moved = { ref: "U9", pin: "2", base: { names: ["SIG_A"], with: ["U1.1"], page: 3, box }, work: { names: ["SIG_A"], with: [], page: 3, box } };
  const diffs = [
    sheetOf(2, ["SIG_A", "SIG_B", "SIG_C", "SIG_D"], [{ name: "SIG_A", pages: [3], box }, { name: "SIG_B", pages: [4], box }, { name: "SIG_C", pages: [3], box }, { name: "SIG_D", pages: [4], box }]),
    sheetOf(3, ["SIG_A", "SIG_C"], [], [moved]),
    sheetOf(4, ["SIG_D"]),
  ];
  const names = k.compareCircuitLineNames(diffs), links = k.checkCircuitSheetLinks(diffs, names);
  assert.deepEqual(plain(links.map(note => [note.page, note.name, note.other, note.kind, note.problems])), [[2, "SIG_A", 3, "problem", ["U9 第 2 腳接的地方不一樣"]], [2, "SIG_B", 4, "missing", []]]);
  const titles = local.summarizeCircuitLocalDiff({ ...diffs[0], textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false }, null, 40, { base: new Map(), work: new Map(), names, links }).findings.map(finding => finding.title);
  assert.ok(titles.includes("參考：跨頁線 SIG_A 接到的第 3 頁有問題：U9 第 2 腳接的地方不一樣"), titles.join(" | "));
  assert.ok(titles.includes("參考：跨頁符號 SIG_B 寫著接到第 4 頁，但第 4 頁找不到 SIG_B"), titles.join(" | "));
});

// 2026-12-04, owner: 「電阻電容的一二腳不用看，不然你給我報一大堆錯」. Resistors and capacitors are compared by Ref Des, value and
// fitted-or-not; where their pins 1 and 2 go is one reference line a page. Every other part, and a resistor's pin 3 or 4,
// are judged as before, and a line several parts sit on is still said as one finding about the line.
const BUS = ["NET_A", "NET_B", "NET_C", "NET_D", "NET_E", "NET_F"];
/** Six lines each joining U2 and U3 at one pin, then the lines given by `more` (names and pins, as pagePair takes them). */
const busLines = (more = []) => [...BUS.map((name, index) => ({ names: [name], pins: [`U2.${index + 1}`, `U3.${index + 1}`] })), ...more];
/** The same lines with `moves` ("R5.1" → "NET_B") taken off their line and put on the named one. */
const movedLines = (lines, moves) => lines.map(line => ({ ...line, pins: [...line.pins.filter(key => !(key in moves)), ...Object.entries(moves).filter(([, to]) => line.names.includes(to)).map(([key]) => key)] }));
const QUIET = /^參考：\d+ 顆電阻、電容的腳接的地方和基準版不一樣（有線沒讀出來，不能確定）：/;

test("an end of a resistor or a capacitor on another line is a finding naming both lines; one whose line cannot be told is one reference line; a chip's pin joined elsewhere is a finding", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = busLines([{ names: ["P3V3"], pins: ["R5.2", "C7.1", "U1.1", "U4.1"] }, { names: ["GND"], pins: ["U1.2", "U4.2"] }]);
  base[0].pins.push("R5.1"); base[2].pins.push("C7.2"); base[4].pins.push("U1.3");
  const work = movedLines(base, { "R5.1": "NET_B", "C7.2": "NET_D", "U1.3": "NET_F" });
  const pair = pagePair(k, 14, base, work);
  assert.deepEqual(plain(pair.pins.differences.map(entry => `${entry.ref}.${entry.pin}`).sort()), ["C7.2", "R5.1", "U1.3"], "the comparison itself still lists every one");
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings;
  const titles = findings.map(finding => finding.title);
  const pinFindings = findings.filter(finding => /腳接的地方不一樣$/.test(finding.title) && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(pinFindings.map(finding => finding.title), ["U1 第 3 腳接的地方不一樣"], titles.join(" | "));
  assert.equal(pinFindings[0].priority, "high");
  // R5 and C7 each went from one line both drawings have to another (a pull-up of the owner's, hung on another supply and one of
  // 1,100 lines for reference until 2026-12-17).
  const ends = findings.filter(finding => /有一端接到別條線：/.test(finding.title));
  assert.deepEqual(ends.map(finding => finding.title), ["C7 有一端接到別條線：基準版 NET_C，比對版 NET_D", "R5 有一端接到別條線：基準版 NET_A，比對版 NET_B"], titles.join(" | "));
  assert.ok(ends.every(finding => finding.priority === "high" && finding.officialBox && finding.workingBox && !local.isCircuitReferenceFinding(finding)));
  // The same two ends left on lines no one can name or match: for reference, in one line.
  const open = pagePair(k, 14, base, base.map(line => ({ ...line, pins: line.pins.filter(key => key !== "R5.1" && key !== "C7.2") })).concat([{ names: [], pins: ["R5.1"] }, { names: [], pins: ["C7.2"] }]));
  const quiet = local.summarizeCircuitLocalDiff(pageDiff(open), null, 40, null).findings.filter(finding => QUIET.test(finding.title));
  assert.equal(quiet.length, 1, titles.join(" | "));
  assert.equal(quiet[0].title, "參考：2 顆電阻、電容的腳接的地方和基準版不一樣（有線沒讀出來，不能確定）：C7、R5");
  assert.equal(quiet[0].priority, "low"); assert.equal(quiet[0].certainty, "unclear"); assert.equal(quiet[0].category, "connectivity");
  assert.ok(local.isCircuitReferenceFinding(quiet[0]), "for reference: not a difference of the page");
  for (const evidence of [quiet[0].officialEvidence, quiet[0].workingEvidence]) { assert.match(evidence, /R5 第 1 腳/); assert.match(evidence, /C7 第 2 腳/); }
  assert.match(quiet[0].officialEvidence, /^基準版：/); assert.match(quiet[0].workingEvidence, /^比對版：/);
  assert.match(quiet[0].officialEvidence, /NET_A/);
  assert.ok(!titles.some(title => /^(P?[RC])\d+ .*接的地方不一樣/.test(title)), titles.join(" | "));
  assert.ok(!titles.some(title => /兩版接到的地方都不一樣/.test(title)), titles.join(" | "));
  // The page's own count: the chip's pin and the two ends.
  assert.equal(local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings.filter(finding => !local.isCircuitReferenceFinding(finding) && finding.category === "connectivity").length, 3);
});

test("a resistor of four pins whose pin 3 is joined elsewhere is still an ordinary finding, not in the reference line", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const base = busLines();
  ["R9.1", "R9.2", "R9.3", "R9.4"].forEach((key, index) => base[index].pins.push(key));
  const pair = pagePair(k, 15, base, movedLines(base, { "R9.3": "NET_E" }));
  assert.deepEqual(plain(pair.pins.differences.map(entry => `${entry.ref}.${entry.pin}`)), ["R9.3"]);
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings;
  const titles = findings.map(finding => finding.title);
  assert.ok(titles.includes("R9 第 3 腳接的地方不一樣"), titles.join(" | "));
  const r9 = findings.find(finding => finding.title === "R9 第 3 腳接的地方不一樣");
  assert.equal(r9.priority, "high"); assert.equal(local.isCircuitReferenceFinding(r9), false);
  assert.ok(!titles.some(title => QUIET.test(title)), titles.join(" | "));
});

test("three resistors whose differing pins sit on one named line of each drawing are still the one line finding, with no reference line for them", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const chip = (ref, from, to) => Array.from({ length: to - from + 1 }, (_, index) => `${ref}.${from + index}`);
  const ground = { names: ["GND"], pins: ["R1.2", "R2.2", "R3.2", "U5.6", "U6.6"] };
  const base = [{ names: ["P3V3"], pins: ["R1.1", "R2.1", "R3.1", ...chip("U5", 1, 5)] }, { names: ["P5V"], pins: chip("U6", 1, 5) }, ground];
  const work = [{ names: ["P3V3"], pins: chip("U5", 1, 5) }, { names: ["P5V"], pins: [...chip("U6", 1, 5), "R1.1", "R2.1", "R3.1"] }, ground];
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pagePair(k, 16, base, work)), null, 40, null).findings;
  const titles = findings.map(finding => finding.title);
  const own = findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(own.map(finding => finding.title), ["3 顆零件接在同一條線上，這條線兩版不一樣：基準版 P3V3，比對版 P5V（R1、R2、R3）"], titles.join(" | "));
  assert.equal(own[0].priority, "high");
  assert.ok(!titles.some(title => QUIET.test(title)), titles.join(" | "));
  assert.ok(!titles.some(title => /^R[123] /.test(title)), titles.join(" | "));
});

test("off-page connectors: a sheet whose only pin difference is a resistor's pin 1 is no problem of the sheet that points to it; a chip's pin still is", () => {
  const k = service();
  const box = { x: 0.3, y: 0.3, width: 0.02, height: 0.01 };
  const sheetOf = (page, names, links = [], differences = []) => ({ pages: { base: page, work: page }, contents: { base: [], work: names },
    netlists: { base: { page, names: [] }, work: { page, roles: { wire: "#000080" }, pins: [{ ref: "U9", pin: "1", net: 0, box }], names: names.map((name, net) => ({ net, names: [name] })), offPage: links } },
    pins: { compared: 1, differences, agreeing: {}, onlyBase: 0, onlyWork: 0, pairs: [] } });
  const moved = (ref, pin) => ({ ref, pin, base: { names: ["SIG_A"], with: ["U1.1"], page: 3, box }, work: { names: ["SIG_A"], with: [], page: 3, box } });
  const links = (differences) => {
    const diffs = [sheetOf(2, ["SIG_A"], [{ name: "SIG_A", pages: [3], box }]), sheetOf(3, ["SIG_A"], [], differences)];
    return plain(k.checkCircuitSheetLinks(diffs, k.compareCircuitLineNames(diffs)).map(note => [note.page, note.name, note.other, note.kind, note.problems]));
  };
  assert.deepEqual(links([moved("R5", "1")]), []);
  assert.deepEqual(links([moved("PC12", "2"), moved("C3", "1")]), []);
  assert.deepEqual(links([moved("U9", "2")]), [[2, "SIG_A", 3, "problem", ["U9 第 2 腳接的地方不一樣"]]]);
  // A resistor's pin 3 is still a problem of that sheet; beside a resistor's pin 1, only the chip is said.
  assert.deepEqual(links([moved("R5", "3")]), [[2, "SIG_A", 3, "problem", ["R5 第 3 腳接的地方不一樣"]]]);
  assert.deepEqual(links([moved("R5", "1"), moved("U9", "2")]), [[2, "SIG_A", 3, "problem", ["U9 第 2 腳接的地方不一樣"]]]);
});

test("circuitPinsNotJudged: only a resistor's or capacitor's pins 1, 2 or an unnumbered end", () => {
  const k = service();
  for (const [ref, differences, expected] of [
    ["R5", [{ pin: "1" }], true], ["PC12", [{ pin: "2" }, { pin: "1" }], true], ["C3", [{ pin: "1", guessed: true }], true],
    ["R5", [{ pin: "3" }], false], ["R5", [{ pin: "1" }, { pin: "4" }], false], ["RN1", [{ pin: "1" }], false], ["CN3", [{ pin: "1" }], false],
    // An end that went from one known line to another is judged (2026-12-17).
    ["R5", [{ pin: "1", moved: true }], false], ["C3", [{ pin: "1", guessed: true, moved: true }], false],
    ["L2", [{ pin: "1" }], false], ["FB1", [{ pin: "1" }], false], ["U7", [{ pin: "1" }], false], ["CE4", [{ pin: "1" }], false],
  ]) assert.equal(k.circuitPinsNotJudged(ref, differences), expected, `${ref} ${JSON.stringify(differences)}`);
});

test("isCircuitReferenceFinding: the titles retired on 2026-12-04, as reports saved before carry them, read as reference; others do not", () => {
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  for (const title of ["電源符號不是公司標準的三角形：P3V3、P5V（這頁 4 個）", "R12 第 1 腳接的地方不一樣", "PC3 第 1、2 腳接的地方不一樣", "C2（比對版C102） 第 2 腳接的地方不一樣",
    "R7 有一端接的地方不一樣", "R7 兩端接的地方不一樣", "R7 兩版接到的地方都不一樣（可能是零件編號換了）",
    // A test point's not-fitted mark (retired the same day): a bare pad has no part to fit.
    "TP12 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標", "TP12 的上件狀態不一樣：基準版標不上件（NOPOP／NI），比對版沒有標",
    "TP7A（比對版TP40） 的上件狀態不一樣：基準版在零件上打叉（不上件），比對版沒有標"]) assert.equal(local.isCircuitReferenceFinding({ title }), true, title);
  for (const title of ["U3 第 1 腳接的地方不一樣", "R12 第 3 腳接的地方不一樣", "R12 第 1、3 腳接的地方不一樣", "RN1 第 1 腳接的地方不一樣", "L5 第 1 腳接的地方不一樣",
    "3 顆零件接在同一條線上，這條線兩版不一樣：基準版 P3V3，比對版 P5V（R1、R2、R3）", "R5 的數值不一樣：10K → 4.7K", "R5 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標",
    "TP12 的數值不一樣：0Ω → 100Ω", "TP12 第 1 腳接的地方不一樣", "TPM1 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標",
    "JTP3 的上件狀態不一樣：比對版標不上件（NOPOP／NI），基準版沒有標"]) assert.equal(local.isCircuitReferenceFinding({ title }), false, title);
});

// 2026-12-17, owner: 「電阻電容一定有1.2腳，沒有顯示就是拉錯來源，要報出錯」.
test("S2: a resistor or capacitor of the checked drawing without pins 1 and 2 came from another library", () => {
  const k = service(), load = loader(), local = load("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = load("src/components/circuit-changes/circuitCheckRules.ts");
  const lines = [{ names: ["P3V3"], pins: ["R1.1", "R2.1", "C3.1", "U1.1"] }, { names: ["GND"], pins: ["R1.2", "R2.2", "C3.2", "U1.2"] }];
  const page = (side, unnumbered, extra = {}) => { const pair = pagePair(k, 8, lines, lines); pair.netlists[side].pins = pair.netlists[side].pins.map(pin => unnumbered.includes(`${pin.ref}.${pin.pin}`) || unnumbered.includes(pin.ref) ? { ...pin, guessed: true, ...extra } : pin); return pageDiff(pair); };
  const found = (diff, cross = null) => local.summarizeCircuitLocalDiff(diff, null, 40, cross).findings.filter(finding => rules.circuitFindingRule(finding) === "S2");
  const [one, ...rest] = found(page("work", ["R2"]));
  assert.equal(rest.length, 0);
  assert.equal(one.title, "R2 沒有第 1、2 腳，可能拉錯零件來源");
  assert.equal(rules.circuitFindingSeverity(one, { source: "local" }), "critical");
  assert.ok(one.workingBox); assert.match(one.suggestion, /公司零件庫/);
  assert.deepEqual(plain(found(page("work", ["C3.2"])).map(finding => finding.title)), ["C3 只有第 1 腳，沒有第 2 腳，可能拉錯零件來源"]);
  // A 1 or a 2 standing by that went to no pin: to look at.
  const near = found(page("work", ["R2"], { numberNear: true }));
  assert.match(near[0].title, /^R2 沒有第 1、2 腳（旁邊有腳號/); assert.equal(rules.circuitFindingSeverity(near[0], { source: "local" }), "judge");
  // What the reference prints is its own affair: one line for reference.
  const official = found(page("base", ["R2"]));
  assert.deepEqual(plain(official.map(finding => [finding.title, local.isCircuitReferenceFinding(finding)])), [["參考：基準版有 1 顆電阻、電容沒有印第 1、2 腳：R2", true]]);
  // A sheet compared alone with none at all may be an export without pin numbers; in a batch whose other sheets print them, it is no export setting.
  const all = ["R1", "R2", "C3"], alone = found(page("work", all));
  assert.equal(alone.length, 1); assert.equal(rules.circuitFindingSeverity(alone[0], { source: "local" }), "judge");
  const batch = share => ({ base: new Map(), work: new Map(), unnumbered: { base: 1, work: share } });
  assert.deepEqual(plain(found(page("work", all), batch(0.01)).map(finding => rules.circuitFindingSeverity(finding, { source: "local" }))), ["critical", "critical", "critical"]);
  // A drawing that prints them nowhere (two versions of the reference compared): said once a page, for reference.
  const none = found(page("work", all), batch(1));
  assert.equal(none.length, 1); assert.ok(local.isCircuitReferenceFinding(none[0]));
  assert.equal(found(page("work", [])).length, 0);
});

test("C7: a diode whose two pins are on each other's lines is said as that; a drawing that numbers them all so is to judge once", () => {
  const k = service(), load = loader(), local = load("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = load("src/components/circuit-changes/circuitCheckRules.ts");
  const board = refs => [{ names: ["P3V3"], pins: ["U1.1", "U2.1", ...refs.map(ref => `${ref}.1`)] }, { names: ["GND"], pins: ["U1.2", "U2.2", ...refs.map(ref => `${ref}.2`)] }];
  const turn = (lines, refs) => lines.map(line => ({ ...line, pins: line.pins.map(key => { const [ref, pin] = key.split("."); return refs.includes(ref) ? `${ref}.${pin === "1" ? "2" : "1"}` : key; }) }));
  const findings = (refs, turned) => local.summarizeCircuitLocalDiff(pageDiff(pagePair(k, 9, board(refs), turn(board(refs), turned))), null, 40, null).findings.filter(finding => !local.isCircuitReferenceFinding(finding));
  const [one, ...rest] = findings(["D1", "D2", "D3"], ["D2"]);
  assert.equal(rest.length, 0, rest.map(finding => finding.title).join(" | "));
  assert.equal(one.title, "D2 的第 1、2 腳和基準版相反"); assert.equal(rules.circuitFindingRule(one), "C7");
  assert.equal(rules.circuitFindingSeverity(one, { source: "local" }), "critical");
  const habit = findings(["D1", "D2", "D3"], ["D1", "D2", "D3"]);
  assert.equal(habit.length, 3); assert.ok(habit.every(finding => /第 1、2 腳和基準版相反（比對版的二極體大多這樣編號）$/.test(finding.title) && rules.circuitFindingSeverity(finding, { source: "local" }) === "judge"));
  // A resistor turned round is nothing.
  assert.deepEqual(plain(findings(["R1", "R2"], ["R2"])), []);
});

test("整塊板: a part drawn on another sheet of the redraw and joined the same is no difference; joined elsewhere, it is listed where the redraw draws it", () => {
  const k = service(), boards = loader()("src/components/circuit-changes/circuitPdfBoard.ts");
  // (Another chip on each sheet: one number on two sheets would be two parts.)
  const rails = page => { const u = `U9${page}`; return [{ names: ["P3V3"], pins: [`${u}.1`] }, { names: ["GND"], pins: [`${u}.2`] }, { names: ["BUS_A"], pins: [`${u}.3`, `${u}.4`, `${u}.5`] }, { names: ["BUS_B"], pins: [`${u}.6`, `${u}.7`, `${u}.8`] }]; };
  const sensor = (ref, bus) => [{ names: [bus], pins: [`${ref}.3`, `${ref}.4`] }, { names: ["P3V3"], pins: [`${ref}.1`] }, { names: ["GND"], pins: [`${ref}.2`] }];
  const at = (page, base, work) => pagePair(k, page, [...rails(page), ...base], [...rails(page), ...work]).netlists;
  // Sheets 5 and 6 carry the two sensors the other way round in the redraw.
  const five = at(5, sensor("U1", "BUS_A"), sensor("U2", "BUS_B")), six = at(6, sensor("U2", "BUS_B"), sensor("U1", "BUS_A"));
  const same = boards.compareCircuitBoards([five.base, six.base], [five.work, six.work]);
  assert.equal([...same.differences.values()].flat().length, 0); assert.ok(same.same.has("U1") && same.same.has("U2"));
  const wrong = at(6, sensor("U2", "BUS_B"), sensor("U1", "BUS_B"));
  const other = boards.compareCircuitBoards([five.base, wrong.base], [five.work, wrong.work]);
  assert.deepEqual(plain([...other.differences.keys()]), [6]);
  assert.deepEqual(plain([...new Set(other.differences.get(6).map(entry => entry.ref))]), ["U1"]);
  assert.equal(other.differences.get(6)[0].base.page, 5);
});

// 2026-12-17, a block of the reference CPU module: the port names printed inside it named the lines drawn to it.
test("the ports of a sheet block name no line: the name printed on the line outside is the line's", () => {
  const k = service();
  const block = (x, y, port, name) => s => {
    const line = (x1, y1, x2, y2) => s.page.segments.push({ x1, y1, x2, y2, colour: REFERENCE.body, width: 0.5, path: 9000 + s.page.segments.length });
    line(x, y, x + 90, y); line(x, y + 40, x + 90, y + 40); line(x, y, x, y + 40); line(x + 90, y, x + 90, y + 40);
    s.wire([x - 60, y + 24], [x, y + 24]);
    if (name) s.name(name, x - 34, y + 24);
    s.page.texts.push({ str: port, colour: REFERENCE.name, size: 6, rotated: false, x0: x + 2, x1: x + 2 + port.length * 3.3, y0: y + 18, y1: y + 24 });
  };
  const names = extra => new Set(k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { extra }), 5).names.flatMap(entry => entry.names));
  const read = names(s => { block(300, 300, "1V8_EN", "1V2_EN")(s); block(300, 420, "1V8_EN", "3V3_EN")(s); });
  assert.ok(read.has("1V2_EN") && read.has("3V3_EN"), [...read].join(" "));
  assert.ok(!read.has("1V8_EN"), "the same port on two copies of the block would join their lines");
});

test("two off-page names on lines 7 pt apart each keep their own line's end", () => {
  const k = service();
  // Two lines ending at x 430 and 426; the upper name stands a little over its arrow, the lower a little under, nearer to the upper line's end.
  const netlist = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { extra: s => {
    const u3 = s.part("U3", 300, 300, { right: ["1", "2"] });
    s.wire(u3["1"], [400, u3["1"][1]], [400, 340], [430, 340]); s.wire(u3["2"], [390, u3["2"][1]], [390, 347], [426, 347]);
    const word = (str, x0, y0) => s.page.texts.push({ str, colour: REFERENCE.name, size: 6, rotated: false, x0, x1: x0 + str.length * 3.3, y0, y1: y0 + 6 });
    word("AUX_RAIL_PWR_N", 434.6, 335); word("MAIN_RAIL_PWR_P", 430, 342.5);
  } }), 5);
  const on = pin => netlist.names.find(entry => entry.net === netlist.pins.find(item => item.ref === "U3" && item.pin === pin).net)?.names.join();
  assert.deepEqual([on("1"), on("2")], ["AUX_RAIL_PWR_N", "MAIN_RAIL_PWR_P"]);
});

test("a sheet pasted as a picture is known by the picture, its title block notwithstanding; a sheet left empty is compared", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const word = (str, x, y) => ({ str, x, y, width: 0.03, height: 0.01 }), zone = { x: 0.75, y: 0.88, width: 0.25, height: 0.12 };
  const frame = Array.from({ length: 30 }, (_, index) => word(`FIELD${index}`, 0.8, 0.9));
  const page = pictures => k.readCircuitPageNetlist({ width: 800, height: 600, segments: [], dots: [], texts: [], ...(pictures ? { pictures } : {}) }, 5);
  const pasted = page([{ x0: 90, y0: 150, x1: 700, y1: 380 }]), logo = page([{ x0: 700, y0: 560, x1: 760, y1: 575 }]);
  assert.ok(pasted.picture > 0.2); assert.equal(logo.picture, undefined, "a logo is no pasted sheet");
  assert.equal(local.isCircuitPictureSheet(frame, zone, pasted), true);
  assert.equal(local.isCircuitPictureSheet(frame, zone, logo), false);
  assert.equal(local.isCircuitPictureSheet(frame, zone, page()), false, "an empty sheet has no picture: what is missing on it is missing");
  assert.equal(local.isCircuitPictureSheet([...frame, ...Array.from({ length: 13 }, (_, index) => word(`R${index + 10}`, 0.2, 0.3))], zone, pasted), false, "a drawing beside a picture is read");
  // A third of the words is no test where the title block alone has 30: eighteen mounting holes were each 只在基準版讀到.
  const diff = { words: { base: 60, work: 35 }, textComparable: true };
  assert.equal(local.circuitSparseSide(diff), null);
  assert.equal(local.circuitSparseSide({ ...diff, pictures: { base: false, work: true } }), "work");
});

test("a part the other drawing draws on another sheet, level with that sheet's title block, is no missing part", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const box = { x: 0.4, y: 0.4, width: 0.02, height: 0.01 }, item = { str: "R65", x: 0.4, y: 0.4, width: 0.03, height: 0.01 };
  const diff = { textComparable: true, graphicsComparable: false, sizeChanged: false, textChanges: [], regions: [], redrawn: "layout", pages: { base: 7, work: 7 }, contents: { base: ["R65"], work: [] },
    contentChanges: [{ side: "base", token: "R65", type: "refdes", count: 1, item }] };
  const board = same => ({ agreed: new Set(), same: new Set(same ? ["R65"] : []), differences: new Map(), polar: { straight: [], exchanged: [] }, parts: { base: new Map([["R65", [7]]]), work: new Map([["R65", [8]]]) } });
  // Its number is in no list of words of sheet 8 (it stood in the title block's zone); its pins were read there.
  const said = extra => plain(local.summarizeCircuitLocalDiff(diff, null, 40, { base: new Map([["R65", [7]]]), work: new Map(), ...extra }).findings.map(finding => finding.title));
  assert.ok(said({}).includes("本頁只在基準版讀到的零件編號：R65"));
  assert.ok(said({ board: board(true) }).some(title => title.startsWith("不算錯：1 顆零件兩版畫在不同頁")), said({ board: board(true) }).join(" | "));
  assert.ok(said({ board: board(false) }).some(title => /^這一頁只有基準版有 R65，比對版第 8 頁才有同名標示/.test(title)));
});

test("chips one under another with the part number printed under each: every number names the chip under it", () => {
  const k = service();
  const netlist = k.readCircuitPageNetlist(circuit(REFERENCE, NAMES, { extra: s => {
    // Four chips apart from everything show where this sheet prints its numbers; U31 and U32 stand close.
    ["U21", "U22", "U23", "U24"].forEach((ref, index) => s.part(ref, 60 + index * 120, 480, { left: ["1", "2", "3"] }));
    s.part("U31", 600, 250, { left: ["1", "2", "3"] });
    s.label("115-200", 618, 304.5); // the part number of U31, right under it
    s.part("U32", 600, 318.5, { left: ["5", "6", "7"] });
  } }), 5);
  const pins = ref => plain(netlist.pins.filter(pin => pin.ref === ref).map(pin => pin.pin).sort());
  assert.deepEqual([pins("U31"), pins("U32")], [["1", "2", "3"], ["5", "6", "7"]]);
});

test("a sheet of capacitors on one line takes the line's name from its heading; on another supply in the redraw it is a finding", () => {
  const k = service();
  const bank = (ink, heading, name) => {
    const s = sheet(ink), tops = [];
    for (let index = 0; index < 10; index++) {
      const c = s.part(`C${index + 1}`, 120 + index * 60, 200, { left: ["1"], right: ["2"] });
      s.wire(c["1"], [c["1"][0], 160]); s.wire(c["2"], [c["2"][0], 260]); tops.push(c["1"][0]);
      s.name("GND", c["2"][0], 264);
    }
    s.wire([tops[0] - 20, 160], [tops[9] + 20, 160]); tops.forEach(x => s.dot(x, 160));
    if (name) s.name(name, tops[4] + 20, 160);
    if (heading) s.label(heading, 160, 60, ink.text, 40);
    return s.page;
  };
  const base = k.readCircuitPageNetlist(bank(REFERENCE, "C1_VDDP", null), 5), work = k.readCircuitPageNetlist(bank(REFERENCE, null, "VDDQ_A"), 5);
  const line = (netlist, pin) => plain(netlist.names.find(entry => entry.net === netlist.pins.find(item => item.ref === "C1" && item.pin === pin).net)?.names);
  assert.deepEqual(line(base, "1"), ["C1_VDDP"]); assert.deepEqual(line(base, "2"), ["GND"]);
  assert.deepEqual(plain(k.compareCircuitNetlists([base], [work]).pairs.map(pair => [pair.base, pair.work, pair.pins])), [[["C1_VDDP"], ["VDDQ_A"], 10]]);
  // A heading over a drawing whose lines have names names none of them.
  assert.deepEqual(line(k.readCircuitPageNetlist(bank(REFERENCE, "C1_VDDP", "AUX_RAIL"), 5), "1"), ["AUX_RAIL"]);
});

// 2026-12-17: changes that read 內容相同 or 參考 before, planted one by one.
test("the second of two pins of one number, cut from its line, is a difference; both where they were is none", () => {
  const k = service();
  const lines = [{ names: ["GND"], pins: ["U1.2", "U2.2", "C1.2"] }, { names: ["P3V3"], pins: ["U1.1", "U2.1", "C1.1"] }];
  const doubled = cut => { const pair = pagePair(k, 4, lines, lines); for (const side of ["base", "work"]) { const netlist = pair.netlists[side], pin = netlist.pins.find(entry => entry.ref === "U1" && entry.pin === "2"); netlist.pins.push({ ...pin, box: { ...pin.box, x: pin.box.x + 0.1 }, net: side === "work" && cut ? 99 : pin.net }); } return k.compareCircuitNetlists([pair.netlists.base], [pair.netlists.work]); };
  assert.deepEqual(plain(doubled(false).differences), []);
  assert.deepEqual(plain(doubled(true).differences.map(entry => `${entry.ref}.${entry.pin}`)), ["U1.2"]);
});

test("missed before: long part numbers, most parts gone, a chip's type, a line name by the title block, lines without pin numbers", () => {
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  for (const word of ["LED1001", "CON1201", "TPM1001", "FAN1001"]) assert.equal(local.circuitTokenType(word), "refdes", word);
  assert.equal(local.circuitTokenType("TMP4612"), "other", "a maker's number is still none");
  // Thirty parts, twenty-two of them gone: the drawing's parts are read, so it is no picture.
  const words = { base: 90, work: 24 }, pins = Array.from({ length: 16 }, () => ({}));
  assert.equal(local.circuitSparseSide({ words, textComparable: true }), "work");
  assert.equal(local.circuitSparseSide({ words, textComparable: true, netlists: { base: { pins }, work: { pins } } }), null);
  const lines = [{ names: ["P3V3"], pins: ["U1.1", "U2.1", "R1.1"] }, { names: ["GND"], pins: ["U1.2", "U2.2", "R1.2"] }, { names: ["EN_A"], pins: ["U1.3", "U2.3"] }], pair = pagePair(k, 6, lines, lines);
  const at = (str, x, y) => ({ str, x, y, width: 0.04, height: 0.01 });
  const page = (textChanges, netlists = pair.netlists) => local.summarizeCircuitLocalDiff({ ...pageDiff({ ...pair, netlists }), fullPaint: { state: "different", width: 800, height: 600 }, textChanges }, null, 40, null);
  const type = page([{ kind: "changed", before: at("TPS51200", 0.4, 0.4), after: at("TPS51206", 0.4, 0.4) }]).findings.find(finding => finding.title.includes("TPS51206"));
  assert.equal(type.title, "字改了：TPS51200 → TPS51206"); assert.equal(local.isCircuitReferenceFinding(type), false);
  assert.ok(page([{ kind: "changed", before: at("TPS51200DR", 0.4, 0.4), after: at("TPS51200DT", 0.4, 0.4) }]).findings.filter(finding => /TPS51200/.test(finding.title)).every(finding => local.isCircuitReferenceFinding(finding)), "another package is none");
  // A line's name low on the sheet is a line's name, not the title block's.
  const named = page([{ kind: "removed", before: at("EN_A", 0.9, 0.95) }]).findings.map(finding => finding.title);
  assert.ok(!named.some(title => title.startsWith("不算錯：標題欄")), named.join(" | "));
  // Pins whose number was not read: the parts are named, for reference; a page read that badly does not pass.
  const unread = { ...pair.netlists.work, drawn: [{ ref: "U1", pins: 5, box: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 } }] };
  assert.ok(page([], { base: pair.netlists.base, work: unread }).findings.some(finding => finding.title.startsWith("參考：1 顆零件有腳沒讀到腳號，這些腳的接線沒有比：U1")));
  const poor = { ...unread, stats: { ...pair.netlists.work.stats, unnumberedPins: 40 } };
  const both = page([], { base: poor, work: poor });
  assert.equal(both.wiringUnread, true); assert.notEqual(both.passed, true);
});

test("a pin on a line with a name in one drawing and joined to nothing in the other is said: the name was all that joined it (2026-12-24)", () => {
  // A benchmark of single changes: the wire from a pin to its off-page mark taken away went unsaid in 15 of 114 cases.
  // The line with the name and the bare pin were matched by that one pin, and the pin passed as joined the same. On the
  // user's own revisions the same hid spare connector pins wired up later: a no-connect cross in one, a named line in the other.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const rest = [{ names: ["P3V3"], pins: ["J1.1", "U2.1", "R5.2"] }, { names: ["GND"], pins: ["J1.2", "U2.2"] }];
  const base = [...rest, { names: ["QA_CLK"], pins: ["J1.6"] }, { names: [], pins: ["J1.7"] }, { names: ["QA_PULL"], pins: ["R5.1"] }];
  const work = [...rest, { names: [], pins: ["J1.6"] }, { names: ["QA_DATA"], pins: ["J1.7"] }, { names: [], pins: ["R5.1"] }];
  const pair = pagePair(k, 4, base, work);
  assert.deepEqual(plain(pair.pins.differences.map(entry => [`${entry.ref}.${entry.pin}`, entry.base.names, entry.work.names, Boolean(entry.moved)])),
    [["J1.6", ["QA_CLK"], [], false], ["J1.7", [], ["QA_DATA"], false], ["R5.1", ["QA_PULL"], [], false]]);
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings, titles = findings.map(finding => finding.title);
  const own = findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(own.map(finding => [finding.title, finding.priority]), [["J1 第 6、7 腳接的地方不一樣", "high"]], titles.join(" | "));
  assert.match(own[0].officialEvidence, /第 6 腳只接到線名 QA_CLK/); assert.match(own[0].workingEvidence, /第 6 腳沒有接到別的零件/);
  assert.match(own[0].officialEvidence, /第 7 腳沒有接到別的零件/); assert.match(own[0].workingEvidence, /第 7 腳只接到線名 QA_DATA/);
  // The resistor's end is not judged (its wire may not have been read): one line for reference, never a finding of its own.
  assert.equal(findings.filter(finding => QUIET.test(finding.title)).length, 1, titles.join(" | "));
  assert.ok(!titles.some(title => /^R5 /.test(title)), titles.join(" | "));
  // The same lines in both drawings: nothing.
  assert.deepEqual(plain(pagePair(k, 4, base).pins.differences), []);
  // A line that lost its name but still joins two pins is the same line as before.
  const kept = pagePair(k, 4, [...rest, { names: ["QA_CLK"], pins: ["J1.6", "U2.6"] }], [...rest, { names: [], pins: ["J1.6", "U2.6"] }]);
  assert.deepEqual(plain(kept.pins.differences), []);
});

test("a connector with spare pins wired up in the checked drawing still vouches for the lines its other pins are on: a line renamed there is still said (2026-12-24)", () => {
  // Nine renamed lines of the user's riser revisions lost their finding when the spare pins were first listed: a part with
  // a pin difference vouched for no line name, and the connector was the only part on those lines.
  const k = service();
  const power = { names: ["P3V3"], pins: ["J1.1", "U2.1"] };
  const base = [{ names: ["QA_OLD_CLK"], pins: ["J1.5"] }, { names: ["QA_OLD_DAT"], pins: ["J1.6"] }, { names: [], pins: ["J1.9"] }, power];
  const work = [{ names: ["QA_NEW_CLK"], pins: ["J1.5"] }, { names: ["QA_NEW_DAT"], pins: ["J1.6"] }, { names: ["QA_SPARE"], pins: ["J1.9"] }, power];
  const pair = pagePair(k, 4, base, work);
  assert.deepEqual(plain(pair.pins.differences.map(entry => `${entry.ref}.${entry.pin}`)), ["J1.9"]);
  assert.deepEqual(plain(pair.pins.pairs.map(entry => [entry.base, entry.work])), [[["QA_OLD_CLK"], ["QA_NEW_CLK"]], [["QA_OLD_DAT"], ["QA_NEW_DAT"]]]);
  // A part whose pin sits on another line is still no witness (two parts exchanged read as a line renamed).
  const turned = pagePair(k, 4, [{ names: ["QA_OLD_CLK"], pins: ["J1.5"] }, { names: ["QA_OLD_DAT"], pins: ["J1.6"] }, { names: ["NET_X"], pins: ["J1.9", "U2.3", "U3.3"] }, { names: ["NET_Y"], pins: ["U2.4", "U3.4"] }, power],
    [{ names: ["QA_NEW_CLK"], pins: ["J1.5"] }, { names: ["QA_NEW_DAT"], pins: ["J1.6"] }, { names: ["NET_X"], pins: ["U2.3", "U3.3"] }, { names: ["NET_Y"], pins: ["J1.9", "U2.4", "U3.4"] }, power]);
  assert.deepEqual(plain(turned.pins.differences.map(entry => `${entry.ref}.${entry.pin}`)), ["J1.9"]);
  assert.deepEqual(plain(turned.pins.pairs), []);
});

test("a resistor's end on a line renamed to another line's name is on that other line now: said, not left to the line for wires that may not have been read (2026-12-24)", () => {
  // A benchmark of single changes: a line's name rewritten to the name of another line joins the two. Where the renamed
  // line held only resistors and capacitors, its own name was nowhere in the checked drawing any more, so the ends were
  // not "from one line both drawings have to another": 11 of 102 such changes, none of them listed as must-fix.
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const lines = busLines([{ names: ["P3V3"], pins: ["R5.2", "R6.2", "U1.1"] }]).map(line => line.names.includes("NET_B") ? { ...line, pins: [...line.pins, "U1.4", "U4.4"] } : line);
  const base = [...lines, { names: ["QA_STRAP"], pins: ["R5.1", "R6.1"] }];
  // QA_STRAP's label now reads NET_B: its two resistors are on NET_B, with the four pins that line had.
  const work = lines.map(line => line.names.includes("NET_B") ? { ...line, pins: [...line.pins, "R5.1", "R6.1"] } : line);
  const pair = pagePair(k, 14, base, work);
  assert.deepEqual(plain(pair.pins.differences.map(entry => [`${entry.ref}.${entry.pin}`, entry.base.names, entry.work.names, Boolean(entry.moved)])),
    [["R5.1", ["QA_STRAP"], ["NET_B"], true], ["R6.1", ["QA_STRAP"], ["NET_B"], true]]);
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings, titles = findings.map(finding => finding.title);
  const own = findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(own.map(finding => [finding.title, finding.priority]), [["R5 有一端接到別條線：基準版 QA_STRAP，比對版 NET_B", "high"], ["R6 有一端接到別條線：基準版 QA_STRAP，比對版 NET_B", "high"]], titles.join(" | "));
  assert.ok(!titles.some(title => QUIET.test(title)), titles.join(" | "));
  // An end alone on a line with a name only one drawing prints is still not judged: a pin whose wire was not read takes a
  // word near it for a name.
  const alone = busLines([{ names: ["P3V3"], pins: ["R5.2", "U1.1"] }]);
  const lone = pagePair(k, 14, alone.map((line, index) => index === 0 ? { ...line, pins: [...line.pins, "R5.1"] } : line), [...alone, { names: ["QA_STRAY"], pins: ["R5.1"] }]);
  assert.deepEqual(plain(lone.pins.differences.map(entry => [`${entry.ref}.${entry.pin}`, Boolean(entry.moved)])), [["R5.1", false]]);
  const quiet = local.summarizeCircuitLocalDiff(pageDiff(lone), null, 40, null).findings;
  assert.equal(quiet.filter(finding => QUIET.test(finding.title)).length, 1, quiet.map(finding => finding.title).join(" | "));
});

test("two lines of the reference drawn into one line in the checked drawing, both names left standing, are said: each pin still has its own name on its line (2026-12-24)", () => {
  // A benchmark of single changes: a wire's end taken from its own line to the neighbouring one, the label of the old
  // line left where it was. The checked drawing then has one line carrying both names, and two lines carrying one name
  // counted as one line whatever else was on them: every pin agreed by its own name, and two lines shorted together
  // were passed without a word (2 of 108 such changes; the page read as nothing changed).
  const k = service(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const rest = [{ names: ["P3V3"], pins: ["U1.1", "U2.1", "R5.2"] }, { names: ["GND"], pins: ["U1.8", "U2.8"] }];
  const base = [...rest, { names: ["QA_CLK"], pins: ["U1.3"] }, { names: ["QA_DATA"], pins: ["U1.2", "U2.2", "U3.2"] }];
  const work = [...rest, { names: ["QA_CLK", "QA_DATA"], pins: ["U1.3", "U1.2", "U2.2", "U3.2"] }];
  const pair = pagePair(k, 6, base, work);
  assert.deepEqual(plain(pair.pins.differences.map(entry => [`${entry.ref}.${entry.pin}`, entry.base.names, entry.work.names, entry.base.with, entry.work.with])),
    [["U1.3", ["QA_CLK"], ["QA_CLK", "QA_DATA"], [], ["U1.2", "U2.2", "U3.2"]]]);
  const findings = local.summarizeCircuitLocalDiff(pageDiff(pair), null, 40, null).findings;
  const own = findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding));
  assert.deepEqual(own.map(finding => [finding.title, finding.priority]), [["U1 第 3 腳接的地方不一樣", "high"]], findings.map(finding => finding.title).join(" | "));
  // One pin on each line: whichever of the two the lines were matched by, the other one is said.
  const tie = pagePair(k, 6, [...rest, { names: ["QA_CLK"], pins: ["U1.3"] }, { names: ["QA_DATA"], pins: ["U1.2"] }], [...rest, { names: ["QA_CLK", "QA_DATA"], pins: ["U1.3", "U1.2"] }]);
  assert.equal(tie.pins.differences.length, 1, JSON.stringify(tie.pins.differences));
  assert.deepEqual(plain(tie.pins.differences[0].work.names), ["QA_CLK", "QA_DATA"]);
  // The other way round: one line of the reference cut into two in the checked drawing, each piece keeping one name.
  const cut = pagePair(k, 6, work, base);
  assert.deepEqual(plain(cut.pins.differences.map(entry => [`${entry.ref}.${entry.pin}`, entry.base.names, entry.work.names])), [["U1.3", ["QA_CLK", "QA_DATA"], ["QA_CLK"]]]);
  // A resistor's end on the line that was joined on: from one line both drawings have to another, said as that.
  const strap = pagePair(k, 6, [...rest, { names: ["QA_CLK"], pins: ["U1.3", "R5.1"] }, { names: ["QA_DATA"], pins: ["U1.2", "U2.2", "U3.2"] }],
    [...rest, { names: ["QA_CLK", "QA_DATA"], pins: ["U1.3", "R5.1", "U1.2", "U2.2", "U3.2"] }]);
  const strapTitles = local.summarizeCircuitLocalDiff(pageDiff(strap), null, 40, null).findings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding)).map(finding => finding.title);
  assert.deepEqual(strapTitles, ["R5 有一端接到別條線：基準版 QA_CLK，比對版 QA_CLK、QA_DATA", "U1 第 3 腳接的地方不一樣"]);
  // Two lines one only by a name both carry, not drawn together, are not said as joined. (A name whose own line was
  // taken away is read onto the line beside it: six changes of the benchmark each had a line shorted to another, or to
  // ground, that way, in red.) The resistor that lost its line stays with the line for wires that may not have been read.
  const loose = pagePair(k, 6, [...rest, { names: ["QA_CLK"], pins: ["U1.3", "R7.1"] }, { names: ["QA_DATA"], pins: ["U1.2", "U2.2", "U3.2"] }],
    [...rest, { names: ["QA_CLK"], pins: ["U1.3"] }, { names: ["QA_DATA", "QA_CLK"], pins: ["U1.2", "U2.2", "U3.2"] }, { names: [], pins: ["R7.1"] }]);
  assert.deepEqual(plain(loose.pins.differences.map(entry => `${entry.ref}.${entry.pin}`)), ["R7.1"]);
  const looseFindings = local.summarizeCircuitLocalDiff(pageDiff(loose), null, 40, null).findings;
  assert.deepEqual(looseFindings.filter(finding => finding.category === "connectivity" && !local.isCircuitReferenceFinding(finding)).map(finding => finding.title), []);
  assert.equal(looseFindings.filter(finding => QUIET.test(finding.title)).length, 1, looseFindings.map(finding => finding.title).join(" | "));
  // Two supplies made one under the name of one of them: the other name is gone, and that is said by the line's name.
  // The pins drawn with it are not each listed on top (the user's riser revisions).
  const railA = { names: ["RAIL_BP"], pins: ["J1.1", "J1.2", "R5.2"] }, railB = { names: ["RAIL_MB"], pins: ["J2.1", "J2.2", "J2.3", "J2.4", "U1.1"] };
  const merged = pagePair(k, 6, [railA, railB, { names: ["GND"], pins: ["U1.8", "U2.8"] }], [{ names: ["RAIL_BP"], pins: [...railA.pins, ...railB.pins] }, { names: ["GND"], pins: ["U1.8", "U2.8"] }]);
  assert.deepEqual(plain(merged.pins.differences), []);
  assert.deepEqual(plain(merged.pins.pairs.map(entry => [entry.base, entry.work])), [[["RAIL_MB"], ["RAIL_BP"]]]);
  // A second name only the checked drawing prints joins nothing: the same line with one more label.
  assert.deepEqual(plain(pagePair(k, 6, base, base.map(line => line.names.includes("QA_CLK") ? { ...line, names: ["QA_CLK", "QA_CLK_R"] } : line)).pins.differences), []);
  // And a supply drawn in two pieces in one drawing, one piece named, is still one line by its name.
  const whole = [{ names: ["P3V3"], pins: ["U1.1", "U2.1", "U3.1", "U4.1"] }, { names: ["GND"], pins: ["U1.8", "U2.8"] }];
  const pieces = [{ names: ["P3V3"], pins: ["U1.1"] }, { names: [], pins: ["U2.1", "U3.1", "U4.1"] }, { names: ["GND"], pins: ["U1.8", "U2.8"] }];
  assert.deepEqual(plain(pagePair(k, 6, whole, pieces).pins.differences), []);
});
