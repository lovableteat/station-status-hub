import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// 判讀範例 (2026-12-01, owner: 「你找到這些問題要做成範例記錄起來，這樣才能夠進步」): every way a real drawing was read wrong,
// redrawn here small enough to see, so a later rule never brings it back. The real sheets (a CPU module reference printed in
// black only, the user's coloured redraws, two revisions of a riser board) stay off this public repository.
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const plain = value => JSON.parse(JSON.stringify(value));
/**
 * Every page a case reads is read again drawn at half, 0.6, twice and three times its size, and must read the same (owner
 * 2026-12-02: 「有的人放的距離特別遠有的人放的距離特別近導致判讀失敗」): lines, their names and pins, power symbols, crosses.
 */
const SCALES = [0.5, 0.6, 2, 3];
const scaled = (page, k) => ({ ...page, width: page.width * k, height: page.height * k,
  segments: page.segments.map(s => ({ ...s, x1: s.x1 * k, y1: s.y1 * k, x2: s.x2 * k, y2: s.y2 * k, width: s.width * k })),
  dots: page.dots.map(d => ({ ...d, x: d.x * k, y: d.y * k, size: d.size * k })), rings: (page.rings ?? []).map(d => ({ ...d, x: d.x * k, y: d.y * k, size: d.size * k })),
  texts: page.texts.map(t => ({ ...t, x0: t.x0 * k, x1: t.x1 * k, y0: t.y0 * k, y1: t.y1 * k, size: t.size * k })) });
const reading = read => {
  const nets = new Map();
  for (const pin of read.pins) { const entry = nets.get(pin.net) ?? { pins: [], names: [] }; entry.pins.push(`${pin.ref}.${pin.pin}${pin.guessed ? "?" : ""}`); nets.set(pin.net, entry); }
  for (const entry of read.names) { const net = nets.get(entry.net) ?? { pins: [], names: [] }; net.names.push(...entry.names); nets.set(entry.net, net); }
  return { lines: [...nets.values()].map(entry => `${entry.pins.sort().join(",")}|${entry.names.sort().join(",")}`).sort(), unnumbered: read.stats?.unnumberedPins ?? 0,
    power: (read.roundPower ?? []).map(mark => mark.name).sort(), crossed: (read.crossed ?? []).map(entry => entry.ref).sort() };
};
const netlist = () => {
  const k = loader()("src/components/circuit-changes/circuitPdfNetlist.ts");
  return { ...k, readCircuitPageNetlist(page, number, roles) {
    const read = k.readCircuitPageNetlist(page, number, roles), want = reading(read);
    for (const factor of SCALES) assert.deepEqual(reading(k.readCircuitPageNetlist(scaled(page, factor), number, roles)), want, `drawn at ${factor} times its size the page reads differently`);
    return read;
  } };
};

const OWN = { wire: "#4200ff", pin: "#aa8844", body: "#cc8006", text: "#000000", name: "#ff0000" };
const ROLES = { wire: OWN.wire, pin: OWN.pin, body: OWN.body, name: OWN.name };

/** A sheet with helpers to draw what OrCAD prints. Coordinates in points, origin top left. */
function sheet() {
  const page = { width: 842, height: 595, segments: [], dots: [], rings: [], texts: [] };
  let path = 0;
  const line = (x1, y1, x2, y2, colour, width = 0.36, id = path++) => page.segments.push({ x1, y1, x2, y2, colour, width, path: id });
  /** A word with its baseline at `baseline` starting at x0. */
  const word = (str, x0, baseline, colour = OWN.text, size = 4.4) => page.texts.push({ str, colour, size, rotated: false, x0, x1: x0 + str.length * size * 0.6, y0: baseline - size, y1: baseline });
  return {
    page, line, word,
    /** A box part with pins on its left side (top to bottom, `pitch` apart), each number printed on top of its pin. */
    chip(ref, x, y, numbers, { pitch = 7.2, numbered = true } = {}) {
      const height = numbers.length * pitch + 6, id = path++;
      line(x, y, x + 40, y, OWN.body, 0.36, id); line(x + 40, y, x + 40, y + height, OWN.body, 0.36, id);
      line(x + 40, y + height, x, y + height, OWN.body, 0.36, id); line(x, y + height, x, y, OWN.body, 0.36, id);
      word(ref, x + 4, y - 2);
      const ends = {};
      numbers.forEach((number, index) => { const py = y + 4 + index * pitch; line(x, py, x - 14, py, OWN.pin); if (numbered) word(number, x - 9, py - 0.8, OWN.text, 3.5); ends[number] = [x - 14, py]; });
      return ends;
    },
    /** A resistor: a small box between two pins, left and right; its Ref Des above it. */
    resistor(ref, x, y, { refAt } = {}) {
      const id = path++;
      line(x, y - 2, x + 12, y - 2, OWN.body, 0.36, id); line(x + 12, y - 2, x + 12, y + 2, OWN.body, 0.36, id);
      line(x + 12, y + 2, x, y + 2, OWN.body, 0.36, id); line(x, y + 2, x, y - 2, OWN.body, 0.36, id);
      line(x, y, x - 6, y, OWN.pin); line(x + 12, y, x + 18, y, OWN.pin);
      const [rx, ry] = refAt ?? [x, y - 4];
      word(ref, rx, ry);
      return { left: [x - 6, y], right: [x + 18, y] };
    },
    wire(...points) { for (let i = 1; i < points.length; i++) line(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], OWN.wire); },
    dot(x, y) { page.dots.push({ x, y, size: 1.8, colour: "#ff0000" }); },
  };
}
const pinsOf = (read, ref) => plain(read.pins.filter(pin => pin.ref === ref).map(pin => pin.pin).sort());
const lineOf = (read, key) => { const [ref, pin] = key.split("."); const net = read.pins.find(item => item.ref === ref && item.pin === pin)?.net; return plain(read.pins.filter(item => item.net === net).map(item => `${item.ref}.${item.pin}`).sort()); };
const namesOf = (read, key) => { const [ref, pin] = key.split("."); const net = read.pins.find(item => item.ref === ref && item.pin === pin)?.net; return plain(read.names.find(entry => entry.net === net)?.names ?? []); };

test("案例 1 黑白圖：線、腳、外框都是黑色，用畫的先後分出導線（官方 CPU 板）", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  const r = s.resistor("R5", 200, u["1"][1]);
  // Everything black; the wires are drawn first, in one run, then the parts.
  s.page.segments = s.page.segments.map(segment => ({ ...segment, path: segment.path + 100 }));
  const wires = [[r.right, u["1"]], [[150, u["2"][1]], u["2"]], [[150, u["2"][1]], [150, 140]]];
  wires.forEach(([[x1, y1], [x2, y2]], index) => s.page.segments.unshift({ x1, y1, x2, y2, colour: OWN.wire, width: 0.29, path: index }));
  s.dot(150, u["2"][1]); s.dot(150, 140);
  s.wire([140, 140], [160, 140]);
  s.page.segments = s.page.segments.map(segment => ({ ...segment, colour: "#000000", path: segment.colour === OWN.wire ? Math.min(segment.path, 9) : segment.path }));
  const read = k.readCircuitPageNetlist(s.page, 20);
  assert.equal(read.roles.wire, "#wire", "the wires are told apart by when they are drawn");
  assert.ok(lineOf(read, "U1.1").some(key => key.startsWith("R5.")), "U1 pin 1 is on R5's line");
});

test("案例 2 封裝名、電容材質、尺寸不是零件編號或腳號：QFN32、X7R、0402", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  assert.equal(local.circuitTokenType("QFN32"), "other");
  assert.equal(local.circuitTokenType("X7R"), "other");
  assert.equal(local.circuitTokenType("X6S"), "other");
  assert.equal(local.circuitTokenType("X1"), "refdes", "a crystal is still a part");
  const s = sheet();
  const u = s.chip("U8", 300, 100, ["3", "6"]);
  s.word("QFN32", 305, 130);
  const r = s.resistor("R72", 200, u["3"][1]);
  s.word("0402", r.right[0] - 8, u["3"][1] - 0.8, OWN.text, 3.5);
  s.wire(r.right, u["3"]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "U8"), ["3", "6"], "the chip keeps its own Ref Des, not QFN32");
  assert.ok(!read.pins.some(pin => pin.pin === "0402"), "0402 is a package size, never a pin number");
});

test("案例 3 電阻編號印在接腳旁邊（R98），是編號不是腳號", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  const r = s.resistor("R98", 200, u["1"][1], { refAt: [214, u["1"][1] - 0.8] });
  s.wire(r.right, u["1"]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "R98"), ["1", "2"]);
});

test("案例 4 零件型號 SHORT_PIN 印在編號下面，不是線名（會把好幾條線接成一條）", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  const r = s.resistor("VB5", 200, u["1"][1]);
  s.word("SHORT_PIN", 200, u["1"][1] + 1);
  s.wire(r.right, u["1"]);
  s.wire(r.left, [150, u["1"][1]]);
  s.word("AGND_MON", 120, u["1"][1] - 1, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.ok(!read.names.some(entry => entry.names.includes("SHORT_PIN")), JSON.stringify(plain(read.names)));
});

test("案例 5 腳號印在自己那支腳的上面；兩支腳只差 3.9 點也不能配錯（U8A 的 11、14；連接器 B4～B8）", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U8", 300, 100, ["9", "11", "14", "32"], { pitch: 3.9 });
  for (const number of ["9", "11", "14", "32"]) s.wire([200, u[number][1]], u[number]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "U8"), ["11", "14", "32", "9"]);
  const byY = plain(read.pins.filter(pin => pin.ref === "U8").sort((a, b) => a.box.y - b.box.y).map(pin => pin.pin));
  assert.deepEqual(byY, ["9", "11", "14", "32"], "each number on the pin under it");
});

test("案例 6 測試點畫成線尾的一個小圓圈（沒有接腳線），是一顆 1 支腳的零件 TP30", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  s.wire(u["1"], [240, u["1"][1]]);
  s.page.rings.push({ x: 237.6, y: u["1"][1], size: 4.9, colour: OWN.body });
  s.word("TP30", 226, u["1"][1] - 4);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(lineOf(read, "U1.1"), ["TP30.1", "U1.1"]);
});

test("案例 7 晶片框裡的球號（F16）不是晶片的編號；TP 編號不能配給很多支腳的連接器", () => {
  const k = netlist(), s = sheet();
  const j = s.chip("J74D", 300, 100, ["1", "2", "3", "4", "5", "6"]);
  // A ball name printed inside the outline, nearer than the Ref Des above it; a test point label beside the connector.
  s.word("F16", 310, 115);
  s.word("TP70", 345, 104);
  for (const number of ["1", "2"]) s.wire([200, j[number][1]], j[number]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  // (a part drawn in sections is one part: J74D is J74)
  assert.equal(pinsOf(read, "J74").length, 6, JSON.stringify(plain(read.pins.map(pin => pin.ref))));
  assert.ok(!read.pins.some(pin => pin.ref === "F16" || pin.ref === "TP70"));
});

test("案例 8 兩顆並排很近的電阻是兩顆（電容極板合併規則只合併各帶 1 支腳的兩片）", () => {
  const k = netlist(), s = sheet();
  const a = s.resistor("R43", 200, 100), b = s.resistor("R44", 200, 106);
  s.wire(a.left, [180, 100]); s.wire(b.left, [180, 106]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "R43"), ["1", "2"]);
  assert.deepEqual(pinsOf(read, "R44"), ["1", "2"]);
});

test("案例 9 判讀有問題要直接說：編號對不到零件；但標題欄的 A3、螺絲孔 H1 不算", () => {
  const k = netlist();
  const drawn = (extra = 0) => {
    const s = sheet();
    const u = s.chip("U1", 300, 100, ["1", "2"]);
    s.wire(u["1"], [200, u["1"][1]]); s.dot(250, u["1"][1]);
    s.word("A3", 700, 560, "#0000ff"); s.word("H1", 100, 300); s.word("H2", 100, 320);
    for (let index = 0; index < extra; index++) s.word(`R${60 + index}`, 500, 200 + index * 20);
    return k.readCircuitPageNetlist(s.page, 1, ROLES);
  };
  assert.deepEqual(plain(k.circuitReadingProblems(drawn())), [], "the title block and holes are not parts to find");
  // Five Ref Des printed with no part drawn near them: the reading is not good enough to compare by pins.
  assert.match(k.circuitReadingProblems(drawn(5)).join(), /5 個零件編號對不到零件/);
});

test("案例 10 兩條平行線只差 5 點：下面那條的線名不能算到上面那條（SCL_R／SDA_R）", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U2", 300, 100, ["6", "5"], { pitch: 5 });
  s.wire([180, u["6"][1]], u["6"]); s.wire([180, u["5"][1]], u["5"]);
  s.word("I2C_SCL_R", 200, u["6"][1] - 1.6, OWN.name);
  s.word("I2C_SDA_R", 200, u["5"][1] - 1.5, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U2.6"), ["I2C_SCL_R"]);
  assert.deepEqual(namesOf(read, "U2.5"), ["I2C_SDA_R"]);
});

test("案例 11 有空格的備註（TEST_EN: Test mode enable）不是線名", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  s.wire(u["1"], [150, u["1"][1]]);
  s.word("TEST_EN: Test mode enable, connect to GND", 160, u["1"][1] - 1, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U1.1"), []);
});

test("案例 12 兩顆電阻 R9、R10 位置對調，是零件接法不同，不是差動對正負接反", () => {
  const k = netlist();
  const box = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const net = (page, lines) => ({ page, roles: {}, stats: { dots: 0, unnumberedPins: 0 }, names: lines.map((line, index) => ({ net: index, names: line.names })),
    pins: lines.flatMap((line, index) => line.pins.map(key => { const [ref, pin] = key.split("."); return { ref, pin, net: index, box }; })) });
  const base = net(5, [{ names: ["PCIE_CLK_IN_P"], pins: ["U1.34", "R9.1"] }, { names: ["SLOT_CLK_P"], pins: ["R9.2", "R15.2"] }, { names: ["CONN_REFCLK_N"], pins: ["R10.2"] }, { names: ["PCIE_CLK_OUT1_N"], pins: ["U1.33", "R10.1"] }]);
  const work = net(5, [{ names: ["PCIE_CLK_IN_P"], pins: ["U1.34", "R10.1"] }, { names: ["SLOT_CLK_P"], pins: ["R10.2", "R15.2"] }, { names: ["CONN_REFCLK_N"], pins: ["R9.2"] }, { names: ["PCIE_CLK_OUT1_N"], pins: ["U1.33", "R9.1"] }]);
  const pins = k.compareCircuitNetlists([base], [work]);
  assert.ok(pins.differences.some(entry => entry.ref === "R9" || entry.ref === "R10"), "the resistors are listed as connected differently");
  const names = k.compareCircuitLineNames([{ netlists: { base, work }, pins }]);
  assert.ok(!Object.values({ ...names.conflicts, ...names.unverified }).some(conflict => conflict.kind === "polarity"), JSON.stringify(plain(names.conflicts)));
});

test("案例 13 電阻、電容的第 1、2 腳在兩版剛好相反：電路一樣，不是接法不同（INA 那頁的 R29、C92）", () => {
  const k = netlist();
  const box = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const net = (page, lines) => ({ page, roles: {}, stats: { dots: 0, unnumberedPins: 0 }, names: lines.map((line, index) => ({ net: index, names: line.names })),
    pins: lines.flatMap((line, index) => line.pins.map(key => { const [ref, pin] = key.split("."); return { ref, pin, net: index, box }; })) });
  const base = net(18, [{ names: ["MON_CH2_N"], pins: ["U18.14", "R29.2", "C92.1"] }, { names: ["SHARED_PWR_N"], pins: ["R29.1"] }, { names: ["GND"], pins: ["C92.2", "U18.7"] }]);
  const work = net(18, [{ names: ["MON_CH2_N"], pins: ["U18.14", "R29.1", "C92.2"] }, { names: ["SHARED_PWR_N"], pins: ["R29.2"] }, { names: ["GND"], pins: ["C92.1", "U18.7"] }]);
  assert.deepEqual(plain(k.compareCircuitNetlists([base], [work]).differences), []);
  // A diode is not turned: its pins differ.
  const diode = k.compareCircuitNetlists([net(18, [{ names: ["P3V3"], pins: ["D5.1", "U1.1"] }, { names: ["GND"], pins: ["D5.2", "U1.2"] }])],
    [net(18, [{ names: ["P3V3"], pins: ["D5.2", "U1.1"] }, { names: ["GND"], pins: ["D5.1", "U1.2"] }])]);
  assert.ok(diode.differences.some(entry => entry.ref === "D5"));
});

test("案例 14 線旁邊的線路等級標註（50OHM_NETCLASS1、SENSITIVE_NETCLASS、COMMON）不是線名", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2"]);
  s.wire(u["1"], [150, u["1"][1]]); s.wire(u["2"], [150, u["2"][1]]);
  s.word("50OHM_NETCLASS1", 170, u["1"][1] - 1, OWN.name);
  s.word("50OHM_NETCLASS1", 170, u["2"][1] - 1, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U1.1"), []);
  assert.notDeepEqual(lineOf(read, "U1.1"), lineOf(read, "U1.2"), "two lines stay two lines");
});

test("案例 15 官方圖的不上件寫 NO STUFF", () => {
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  assert.equal(local.circuitLabelKey("NO STUFF"), "DNP");
  assert.equal(local.circuitLabelKey("NOSTUFF"), "DNP");
});

test("案例 16 地線符號的 GND 剛好印在別條線上方：GND 屬於地線符號那條線，不是那條線", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U18", 300, 100, ["12", "17"], { pitch: 20 });
  s.wire(u["12"], [200, u["12"][1]]);
  // GND2 (pin 17) goes down to a ground symbol; its GND word sits 4 pt above pin 12's line.
  s.wire(u["17"], [270, u["17"][1]], [270, u["12"][1] - 10]);
  s.word("GND", 262, u["12"][1] - 4);
  s.word("MON_CH1_P", 210, u["12"][1] - 1, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U18.12"), ["MON_CH1_P"]);
  assert.deepEqual(namesOf(read, "U18.17"), ["GND"]);
});

test("案例 17 四腳量測電阻（T1、T2）畫成兩腳：只報那顆一條，不把旁邊每顆小電阻各報一條", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const box = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const net = (page, lines) => ({ page, roles: {}, stats: { dots: 0, unnumberedPins: 0 }, names: lines.map((line, index) => ({ net: index, names: line.names })),
    pins: lines.flatMap((line, index) => line.pins.map(key => { const [ref, pin] = key.split("."); return { ref, pin, net: index, box }; })) });
  const base = net(16, [{ names: ["P12V"], pins: ["RS9.1", "U5.1"] }, { names: ["P12V_OUT"], pins: ["RS9.2", "U5.2"] },
    { names: ["SENSE_P"], pins: ["RS9.T1", "R41.2"] }, { names: ["SENSE_N"], pins: ["RS9.T2", "R40.2"] }, { names: ["MON_P"], pins: ["R41.1", "U9.1"] }, { names: ["MON_N"], pins: ["R40.1", "U9.2"] }]);
  const work = net(16, [{ names: ["P12V"], pins: ["RS9.1", "U5.1", "R41.2"] }, { names: ["P12V_OUT"], pins: ["RS9.2", "U5.2", "R40.2"] },
    { names: ["MON_P"], pins: ["R41.1", "U9.1"] }, { names: ["MON_N"], pins: ["R40.1", "U9.2"] }]);
  const pins = k.compareCircuitNetlists([base], [work]);
  const titles = local.summarizeCircuitLocalDiff({ textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 16, work: 16 }, netlists: { base, work }, pins }, null, 40, null)
    .findings.map(finding => finding.title).filter(title => /RS9|R40|R41/.test(title));
  assert.equal(titles.length, 1, titles.join(" | "));
  assert.match(titles[0], /^RS9 兩版畫的腳不一樣/);
});

/**
 * A row of resistors standing up, each Ref Des printed on its right and almost touching the next resistor (2.9 pt from
 * its own, 2.7 pt from the next: the reference CPU module's strap resistors). Each bottom pin goes down to its own line,
 * named at the far left; the top pins share a rail.
 */
function strapRow(s, refs, { x = 200, y = 100 } = {}) {
  const pitch = 20.06;
  refs.forEach((ref, i) => {
    const cx = x + i * pitch, id = 5000 + i;
    s.line(cx - 1.95, y, cx + 1.95, y, OWN.body, 0.36, id); s.line(cx + 1.95, y, cx + 1.95, y + 12, OWN.body, 0.36, id);
    s.line(cx + 1.95, y + 12, cx - 1.95, y + 12, OWN.body, 0.36, id); s.line(cx - 1.95, y + 12, cx - 1.95, y, OWN.body, 0.36, id);
    s.line(cx, y, cx, y - 6, OWN.pin); s.line(cx, y + 12, cx, y + 18, OWN.pin);
    s.word(ref, cx + 1.95 + 2.9, y + 3.4);
    const lineY = y + 22 + i * 5;
    s.wire([cx, y + 18], [cx, lineY], [100, lineY]);
    s.word(`GPIO_STRAP${i}`, 102, lineY - 1, OWN.name);
    if (i) s.wire([cx - pitch, y - 6], [cx, y - 6]);
    if (i && i < refs.length - 1) s.dot(cx, y - 6);
  });
  s.word("P1V8_RAIL", x + 2, y - 7, OWN.name);
}
const namesOfPart = (read, ref) => plain([...new Set(read.pins.filter(pin => pin.ref === ref).flatMap(pin => read.names.find(entry => entry.net === pin.net)?.names ?? []))].sort());

test("案例 18 一排很密的電阻：編號印在自己右邊、幾乎貼到下一顆，不能整排錯開一位（官方 CPU 板的 strap 電阻）", () => {
  const refs = ["R801", "R802", "R803", "R804", "R805"];
  // With other resistors on the sheet whose number is clearly theirs (printed on their right): the sheet's habit decides.
  const k = netlist(), s = sheet();
  strapRow(s, refs);
  for (const [i, ref] of ["R901", "R902", "R903"].entries()) {
    const cx = 500 + i * 60, id = 6000 + i;
    s.line(cx - 1.95, 300, cx + 1.95, 300, OWN.body, 0.36, id); s.line(cx + 1.95, 300, cx + 1.95, 312, OWN.body, 0.36, id);
    s.line(cx + 1.95, 312, cx - 1.95, 312, OWN.body, 0.36, id); s.line(cx - 1.95, 312, cx - 1.95, 300, OWN.body, 0.36, id);
    s.line(cx, 300, cx, 294, OWN.pin); s.line(cx, 312, cx, 318, OWN.pin);
    s.word(ref, cx + 4.85, 303.4);
  }
  const read = k.readCircuitPageNetlist(s.page, 68, ROLES);
  refs.forEach((ref, i) => assert.deepEqual(namesOfPart(read, ref), [`GPIO_STRAP${i}`, "P1V8_RAIL"], ref));
  assert.equal(read.stats.unnamedParts, 0);
  // The row alone: the last number has no other resistor near it, so the row takes the numbers back from that end.
  const k2 = netlist(), s2 = sheet();
  strapRow(s2, refs);
  const alone = k2.readCircuitPageNetlist(s2.page, 68, ROLES);
  refs.forEach((ref, i) => assert.deepEqual(namesOfPart(alone, ref), [`GPIO_STRAP${i}`, "P1V8_RAIL"], ref));
  assert.equal(alone.stats.unnamedParts, 0);
});

test("案例 19 每顆零件旁印的零件值、耐壓、參數（VIRTUAL_SHORT、16V、MAX_CURRENT=1A、SOT23）不是線名，不能把各有名字的線接成一條", () => {
  const k = netlist(), s = sheet();
  ["A", "B", "C"].forEach((tag, i) => {
    const y = 100 + i * 40, r = s.resistor(`VS${i + 1}`, 300, y);
    s.wire(r.left, [200, y]); s.word(`SRC_${tag}`, 205, y - 1, OWN.name);
    s.wire(r.right, [400, y]); s.word(`DST_${tag}`, 340, y - 1, OWN.name);
    // The part's value printed by every one of them, on its left line next to the part.
    s.word("VIRTUAL_SHORT", 262, y - 1, OWN.name);
  });
  s.word("MAX_CURRENT=1A", 220, 219, OWN.name); s.word("SOT23_3P", 330, 219, OWN.name);
  s.wire([200, 220], [400, 220]);
  const read = k.readCircuitPageNetlist(s.page, 22, ROLES);
  ["A", "B", "C"].forEach((tag, i) => assert.deepEqual(namesOfPart(read, `VS${i + 1}`), [`DST_${tag}`, `SRC_${tag}`]));
  assert.ok(!read.names.some(entry => entry.names.some(name => /=|^SOT\d/.test(name))), "ratings and packages are no names");
});

test("案例 20 線名剛好印在電阻編號正上方：那是線的名字，不是電阻的標示字；電阻自己那條線隔開的才是它自己的字", () => {
  const k = netlist(), s = sheet();
  // A line with its name on top (black, as on the reference); a resistor hangs under it with its number just below.
  const u = s.chip("U5", 360, 96, ["7"]);
  s.wire([200, 100], [250, 100]); s.wire([250, 100], u["7"]); s.dot(250, 100);
  s.word("FILTER_OUT_A", 230, 99);
  const r = s.resistor("R53", 262, 110, { refAt: [262, 106] });
  s.wire([250, 100], [250, 110], r.left);
  s.wire(r.right, [330, 110]); s.word("SENSE_RET_A", 300, 109, OWN.name);
  // A resistor whose own line runs between its number and its value: the value is still the resistor's.
  const r2 = s.resistor("R51", 100, 200, { refAt: [100, 199.5] });
  s.wire([60, 200], r2.left); s.wire(r2.right, [150, 200]);
  s.word("SHORT_PIN", 110, 205.4);
  const read = k.readCircuitPageNetlist(s.page, 22, ROLES);
  assert.deepEqual(namesOf(read, "U5.7"), ["FILTER_OUT_A"]);
  assert.ok(lineOf(read, "U5.7").some(key => key.startsWith("R53.")), "R53 hangs on U5 pin 7's line");
  assert.ok(!read.names.some(entry => entry.names.includes("SHORT_PIN")), "R51's value is no name");
});

test("案例 21 晶片的藍色腳位名印到外框外面、剛好在 GND 那條線上：是腳位名不是線名，也不能因此把 GND 拿掉", () => {
  const k = netlist(), s = sheet(), BLUE = "#0000cc";
  const numbers = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"];
  const u = s.chip("U1", 300, 100, numbers);
  numbers.forEach((number, i) => s.word(`GNDBALL_01${i}`, 302, u[number][1] + 1.2, BLUE, 3.5));
  // Three ground buses, each gathering three balls and ending in its own GND symbol; a ball's name sits on each bus.
  [240, 230, 220].forEach((x, bus) => {
    const ys = numbers.slice(bus * 3, bus * 3 + 3).map(number => u[number][1]);
    ys.forEach((y, i) => { s.wire([u[numbers[bus * 3 + i]][0], y], [x, y]); if (i) s.wire([x, ys[i - 1]], [x, y]); if (i === 1) s.dot(x, y); });
    s.wire([x, ys[2]], [x, 190]);
    s.word("GND", x - 4, 196);
    s.word(`GNDBALL_000${bus * 3 + 1}`, 250, ys[0] - 0.8, BLUE, 3.5);
  });
  // A line far from the chip named in the same blue keeps its name (ChatGPT's example).
  const u2 = s.chip("U2", 700, 400, ["1"]);
  s.wire([560, 404], u2["1"]); s.word("FAR_SIGNAL", 580, 403, BLUE, 3.5);
  const read = k.readCircuitPageNetlist(s.page, 77, ROLES);
  for (const key of ["U1.A1", "U1.A4", "U1.A7"]) assert.deepEqual(namesOf(read, key), ["GND"], key);
  assert.deepEqual(namesOf(read, "U2.1"), ["FAR_SIGNAL"]);
});

test("案例 22 區塊標題（大字的 12V_MAIN、CPU1 CORE）和佈線備註（PLEASE MINIMIZE THE STUB）拆成一個個字，也不是線名", () => {
  const k = netlist(), s = sheet();
  const tags = ["A", "B", "C", "D", "E", "F", "G", "H"];
  tags.forEach((tag, i) => { s.wire([100, 100 + i * 12], [300, 100 + i * 12]); s.word(`LINE_${tag}`, 110, 99 + i * 12); });
  s.word("12V_MAIN", 200, 99, OWN.text, 13.2);
  let x = 150;
  for (const word of ["PLEASE", "MINIMIZE", "THE", "STUB"]) { s.word(word, x, 111); x += word.length * 4.4 * 0.6 + 1.6; }
  s.word("CPU1", 160, 123, OWN.text, 8.2); s.word("CORE", 160 + 4 * 8.2 * 0.6 + 2, 123, OWN.text, 8.2);
  // The user's sheets print line names in black, like their notes and titles.
  const read = k.readCircuitPageNetlist(s.page, 19, { ...ROLES, name: OWN.text });
  const all = plain(read.names.map(entry => entry.names.join("/")).sort());
  assert.deepEqual(all, tags.map(tag => `LINE_${tag}`));
});

test("案例 23 接地符號旁的字：晶片框內的腳位名 A0 不是接地符號的編號；電阻標示字 COMMON 剛好排在 GND 旁也不算一句話", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U7", 300, 100, ["4", "5", "6"]);
  ["VS", "A0", "SDA"].forEach((name, i) => s.word(name, 302, u[["4", "5", "6"][i]][1] + 1.2, OWN.text, 3.5));
  // Pin 5 goes down to a ground symbol: a stem drawn like a pin and three bars, GND under it.
  s.wire(u["5"], [281, u["5"][1]], [281, 116.2]);
  s.line(281, 116.2, 281, 121, OWN.pin);
  s.line(276.2, 121, 285.8, 121, OWN.body, 0.36, 7000); s.line(277.6, 122.4, 284.4, 122.4, OWN.body, 0.36, 7000); s.line(279.1, 123.9, 282.9, 123.9, OWN.body, 0.36, 7000);
  s.word("GND", 277, 129);
  // A resistor standing beside it, its number on its right and COMMON under the number, ending just before GND.
  s.line(260.05, 118, 263.95, 118, OWN.body, 0.36, 7001); s.line(263.95, 118, 263.95, 130, OWN.body, 0.36, 7001);
  s.line(263.95, 130, 260.05, 130, OWN.body, 0.36, 7001); s.line(260.05, 130, 260.05, 118, OWN.body, 0.36, 7001);
  s.line(262, 118, 262, 112, OWN.pin); s.line(262, 130, 262, 136, OWN.pin);
  s.word("R9", 264.95, 124.6); s.word("COMMON", 260.2, 129, OWN.text, 4.3);
  const read = k.readCircuitPageNetlist(s.page, 18, ROLES);
  assert.deepEqual(namesOf(read, "U7.5"), ["GND"]);
});

test("案例 24 虛擬短路（VS）、跳線兩腳在兩版編號相反：電路一樣，不算接法不同", () => {
  const k = netlist(), box = { x: 0.1, y: 0.1, width: 0.01, height: 0.01 };
  const net = (page, lines) => ({ page, roles: {}, stats: { dots: 0, unnumberedPins: 0 }, names: lines.map((line, index) => ({ net: index, names: line.names })),
    pins: lines.flatMap((line, index) => line.pins.map(key => { const [ref, pin] = key.split("."); return { ref, pin, net: index, box }; })) });
  const base = net(23, [{ names: ["AGND_A"], pins: ["VS4.1", "C1.1", "C2.1"] }, { names: ["GND"], pins: ["VS4.2", "C3.1", "R5.1"] }]);
  const work = net(23, [{ names: ["AGND_A"], pins: ["VS4.2", "C1.1", "C2.1"] }, { names: ["GND"], pins: ["VS4.1", "C3.1", "R5.1"] }]);
  assert.equal(k.compareCircuitNetlists([base], [work]).differences.length, 0);
});

test("案例 25 同一個字在同一個位置印兩次（官方 CPU 板的球號 D3）：只算一個字，多出來那份不能當成零件編號", async () => {
  // pdf.js only needs these two names to load outside a browser; nothing is drawn.
  globalThis.DOMMatrix ??= class DOMMatrix { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }); } };
  globalThis.Path2D ??= class Path2D {};
  const reader = loader()("src/components/circuit-changes/circuitPdfNetlistReader.ts");
  const item = (str, x, y) => ({ str, transform: [4, 0, 0, 4, x, y], width: str.length * 2.4, height: 4 });
  const page = {
    getViewport: () => ({ width: 200, height: 100, transform: [1, 0, 0, -1, 0, 100] }),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    getTextContent: async () => ({ items: [item("D3", 10, 50), item("D3", 10, 50), item("G3", 30, 50), item("D3", 60, 50)] }),
  };
  const read = await reader.readCircuitVectorPage({ getPage: async () => page }, 1);
  assert.deepEqual(plain(read.texts.map(text => text.str)), ["D3", "G3", "D3"], "the same word elsewhere stays");
});

test("案例 26 圓圈電源符號的名字剛好掛在一條訊號線正下方：是電源符號那條線的名字，不是訊號線的", () => {
  const k = netlist(), s = sheet();
  const signal = s.chip("U4", 185, 144, ["2"]), power = s.chip("U3", 80, 192, ["1"]);
  s.wire([27, 148], signal["2"]); s.word("SIG_SCL", 100, 147);
  // The power symbol's line comes up from U3 and ends 11 pt under the signal; its name hangs 1 pt under the signal line.
  s.wire(power["1"], [58, 196], [58, 159]);
  s.word("PWR_STBY", 50, 153);
  const read = k.readCircuitPageNetlist(s.page, 104, ROLES);
  assert.deepEqual(namesOf(read, "U3.1"), ["PWR_STBY"]);
  assert.deepEqual(namesOf(read, "U4.2"), ["SIG_SCL"]);
});

test("案例 27 接地符號的 GND 剛好排在電容標示字（0.1uF、16V、10%、NO STUFF）那一列下面：GND 是接地符號的名字，不是電容的字", () => {
  const k = netlist(), s = sheet();
  // The number, then its value beside it heading a column of its own (as the reference prints its capacitors).
  const c = s.resistor("C9", 300, 100, { refAt: [290, 96] });
  s.word("0.1uF", 299, 96); s.word("16V", 302, 100.4); s.word("10%", 302, 104.8); s.word("NO STUFF", 302, 109.2);
  s.wire(c.left, [260, 100]); s.word("SIG_X", 265, 99, OWN.name);
  // The right pin goes down to a ground symbol whose GND lines up under the capacitor's words.
  s.wire(c.right, [332, 100], [332, 106]);
  s.line(327, 107, 337, 107, OWN.body, 0.36, 7100); s.line(328.5, 108.4, 335.5, 108.4, OWN.body, 0.36, 7100);
  s.word("GND", 322, 113.6);
  const read = k.readCircuitPageNetlist(s.page, 104, ROLES);
  assert.deepEqual(namesOfPart(read, "C9"), ["GND", "SIG_X"]);
});

test("案例 28 上下疊放的晶片：編號印在自己上方、中間隔著型號、封裝、NO STUFF 幾行；下一顆的編號雖然離這顆外框更近，還是下一顆的", () => {
  const k = netlist(), s = sheet();
  const box = (x, y, numbers) => {
    const id = 8000 + y;
    s.line(x, y, x + 40, y, OWN.body, 0.36, id); s.line(x + 40, y, x + 40, y + 30, OWN.body, 0.36, id); s.line(x + 40, y + 30, x, y + 30, OWN.body, 0.36, id); s.line(x, y + 30, x, y, OWN.body, 0.36, id);
    numbers.forEach((number, i) => { const py = y + 4 + i * 7.2; s.line(x, py, x - 14, py, OWN.pin); s.word(number, x - 9, py - 0.8, OWN.text, 3.5); });
  };
  box(300, 100, ["1", "2", "3"]); box(300, 160, ["1", "2", "3"]);
  for (const [ref, baseline] of [["U50", 84], ["U51", 144]]) { s.word(ref, 300, baseline); s.word("TEMP_IC", 300, baseline + 4.4); s.word("SOT23_8", 300, baseline + 8.8); s.word("NO STUFF", 300, baseline + 13.2); }
  const read = k.readCircuitPageNetlist(s.page, 106, ROLES);
  const rows = ref => plain(read.pins.filter(pin => pin.ref === ref).map(pin => pin.box.y * s.page.height < 140 ? "upper" : "lower"));
  assert.deepEqual(rows("U50"), ["upper", "upper", "upper"]);
  assert.deepEqual(rows("U51"), ["lower", "lower", "lower"]);
});

test("案例 29 型號（NCT3936U、PJT7828）和元件裡的小字端子名（T1、T2）長得像零件編號，但都不是", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  for (const word of ["NCT3936U", "PJT7828"]) assert.notEqual(local.circuitTokenType(word), "refdes", word);
  for (const word of ["U75", "LED12", "RS9", "TP7"]) assert.equal(local.circuitTokenType(word), "refdes", word);
  const s = sheet();
  s.resistor("R1", 100, 100); s.resistor("R2", 200, 100); s.resistor("R3", 300, 100);
  // A shunt drawn without its number nearby, its sense terminals marked in tiny letters beside it.
  s.resistor("", 400, 100);
  s.page.texts.push({ str: "T1", colour: OWN.text, size: 1.4, rotated: false, x0: 399, x1: 401, y0: 103, y1: 104.4 });
  const read = k.readCircuitPageNetlist(s.page, 15, ROLES);
  assert.deepEqual(plain([...new Set(read.pins.map(pin => pin.ref))].sort()), ["R1", "R2", "R3"]);
});

test("案例 30 一個線尾只印一個名字：跨頁名字離自己的箭頭 14 點、離旁邊接地符號的線尾只有 9 點，接地符號那裡已經有 GND，跨頁名字回到自己的線尾", () => {
  const k = netlist(), s = sheet();
  // An off-page line from U6 ending at 97.2 (its arrow), its name printed well past the arrow.
  const u = s.chip("U6", 170, 66, ["1"]);
  s.wire(u["1"], [97.2, 70]);
  s.word("OFFPAGE_SIGNAL_DATA_A", 39.1, 70.8, OWN.name, 3.5);
  // R5's line goes down to a ground symbol whose GND sits just over that name.
  const r = s.resistor("R5", 97, 50.5);
  s.wire(r.left, [81.6, 50.5], [81.6, 58.3]);
  s.word("GND", 78.1, 66.1, OWN.text, 3.5);
  const read = k.readCircuitPageNetlist(s.page, 106, ROLES);
  assert.deepEqual(namesOf(read, "U6.1"), ["OFFPAGE_SIGNAL_DATA_A"]);
  assert.ok(namesOfPart(read, "R5").includes("GND") && !namesOfPart(read, "R5").includes("OFFPAGE_SIGNAL_DATA_A"));
});

test("案例 31 電容那一列中間的 16V 旁邊剛好有一個線尾：夾在 0.1uF 和 10% 中間，還是電容的耐壓，不是那條線的名字", () => {
  const k = netlist(), s = sheet();
  const c = s.resistor("C10", 400, 100, { refAt: [390, 96] });
  s.word("0.1uF", 399, 96); s.word("16V", 402, 100.4); s.word("10%", 402, 104.8);
  s.wire(c.left, [360, 100]); s.wire(c.right, [450, 100]);
  // A short line from below ends right in front of the 16V.
  const u = s.chip("U7", 470, 120, ["1"]);
  s.wire(u["1"], [410, 124], [410, 103.5]);
  const read = k.readCircuitPageNetlist(s.page, 27, ROLES);
  assert.ok(!read.names.some(entry => entry.names.includes("16V")), plain(read.names.map(entry => entry.names.join("/"))).join(" | "));
});

test("案例 32 容值正下方的電壓（0.1uF 下面的 16V）是那顆電容的耐壓：就算它剛好坐在一條線上、編號又配錯，也不是線名", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U8", 300, 96, ["1"]);
  s.wire([150, 100], u["1"]); s.word("DATA_LINE", 160, 99, OWN.name);
  // A capacitor's value and rating printed over that line, far from any number.
  s.word("0.1uF", 220, 94.6); s.word("16V", 220, 99);
  // 5V is no usual rating: printed on a rail under a capacitance, it is still the rail's name (ChatGPT review).
  const u2 = s.chip("U2", 300, 156, ["1"]);
  s.wire([150, 160], u2["1"]);
  s.word("0.1uF", 220, 154.6); s.word("5V", 220, 159);
  const read = k.readCircuitPageNetlist(s.page, 106, ROLES);
  assert.deepEqual(namesOf(read, "U8.1"), ["DATA_LINE"]);
  assert.deepEqual(namesOf(read, "U2.1"), ["5V"]);
});

test("案例 33 線名坐在一條線上、剛好排在電容那一列（… NO STUFF）正下方：坐在別的線上的字是那條線的名字，不是電容的字", () => {
  const k = netlist(), s = sheet();
  s.resistor("C11", 300, 120, { refAt: [286, 116] });
  s.word("0.1uF", 299, 116); s.word("16V", 302, 120.4); s.word("10%", 302, 124.8); s.word("NO STUFF", 302, 129.2);
  // A sensor's data line passes under the column, its name sitting on the line right below NO STUFF.
  const u = s.chip("U9", 380, 130.6, ["4"]);
  s.wire([250, 134.6], u["4"]);
  s.word("SENSOR_DATA", 310, 133.6);
  const read = k.readCircuitPageNetlist(s.page, 156, ROLES);
  assert.deepEqual(namesOf(read, "U9.4"), ["SENSOR_DATA"]);
});

test("案例 34 測試點畫成一支腳加一個小圓圈，腳的末端差 0.7 點沒碰到圓圈：還是一顆一支腳的測試點", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U2", 600, 97.04, ["1"]);
  s.wire(u["1"], [754.2, 101.04]);
  s.line(754.2, 101.04, 758.16, 101.04, OWN.pin);
  // The circle, drawn as four curves, its left point level with the pin's end but 1.9 pt lower.
  for (const [x1, y1, x2, y2] of [[761.88, 102.9, 760.02, 100.98], [760.02, 100.98, 758.16, 102.9], [758.16, 102.9, 760.02, 104.82], [760.02, 104.82, 761.88, 102.9]]) s.page.segments.push({ x1, y1, x2, y2, colour: OWN.body, width: 0.36, path: 9100, curved: true });
  s.page.rings.push({ x: 760.02, y: 102.9, size: 3.84, colour: OWN.body });
  s.word("TP7", 763.5, 100.4, OWN.text, 3.5);
  const read = k.readCircuitPageNetlist(s.page, 89, ROLES);
  assert.ok(lineOf(read, "U2.1").includes("TP7.1"), plain(read.pins.map(pin => `${pin.ref}.${pin.pin}`)).join(" "));
});

test("案例 35 一排直立電阻：腳號都印在左邊、編號印在右邊，編號離下一顆比離自己近，也不能整排錯開", () => {
  const k = netlist(), s = sheet();
  const refs = ["R81", "R82", "R83", "R84"];
  refs.forEach((ref, i) => {
    const cx = 100 + i * 16.4, id = 9200 + i;
    s.line(cx - 1.2, 202, cx + 1.2, 202, OWN.body, 0.36, id); s.line(cx + 1.2, 202, cx + 1.2, 214, OWN.body, 0.36, id);
    s.line(cx + 1.2, 214, cx - 1.2, 214, OWN.body, 0.36, id); s.line(cx - 1.2, 214, cx - 1.2, 202, OWN.body, 0.36, id);
    s.line(cx, 198.2, cx, 202, OWN.pin); s.line(cx, 214, cx, 217.7, OWN.pin);
    s.word("1", cx - 4.3, 199.3, OWN.text, 2.6); s.word("2", cx - 4.3, 218.5, OWN.text, 2.6);
    s.word(ref, cx + 3.9, 204.6, OWN.text, 3.5);
    s.wire([cx, 217.7], [cx, 230 + i * 6], [60, 230 + i * 6]); s.word(`SIG_${"ABCD"[i]}`, 62, 229 + i * 6, OWN.name);
    s.wire([cx, 198.2], [cx, 190]);
    if (i) s.wire([cx - 16.4, 190], [cx, 190]);
    if (i && i < refs.length - 1) s.dot(cx, 190);
  });
  s.word("RAIL_X", 102, 189, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 89, ROLES);
  refs.forEach((ref, i) => assert.deepEqual(namesOfPart(read, ref), ["RAIL_X", `SIG_${"ABCD"[i]}`], ref));
  // A sheet that prints pin numbers and number on the same side (left): each number 2.7 pt from its own resistor, the
  // next resistor 5 pt away on the other side, still goes to its own (ChatGPT's example).
  const k2 = netlist(), s2 = sheet();
  [["R71", 210], ["R72", 193.58]].forEach(([ref, cx], i) => {
    const id = 9400 + i;
    s2.line(cx - 1.2, 202, cx + 1.2, 202, OWN.body, 0.36, id); s2.line(cx + 1.2, 202, cx + 1.2, 214, OWN.body, 0.36, id);
    s2.line(cx + 1.2, 214, cx - 1.2, 214, OWN.body, 0.36, id); s2.line(cx - 1.2, 214, cx - 1.2, 202, OWN.body, 0.36, id);
    s2.line(cx, 198.2, cx, 202, OWN.pin); s2.line(cx, 214, cx, 217.7, OWN.pin);
    s2.word("1", cx - 4.3, 199.3, OWN.text, 2.6); s2.word("2", cx - 4.3, 218.5, OWN.text, 2.6);
    s2.word(ref, cx - 1.2 - 2.72 - 3 * 3.5 * 0.6, 204.6, OWN.text, 3.5);
  });
  const left = k2.readCircuitPageNetlist(s2.page, 89, ROLES);
  const at = ref => plain([...new Set(left.pins.filter(pin => pin.ref === ref).map(pin => Math.round(pin.box.x * s2.page.width + 2)))]);
  // Both read with their two pins (an empty list would pass every()).
  assert.deepEqual([pinsOf(left, "R71"), pinsOf(left, "R72")], [["1", "2"], ["1", "2"]]);
  assert.ok(at("R71").every(x => Math.abs(x - 210) < 2) && at("R72").every(x => Math.abs(x - 194) < 2), `${at("R71")} ${at("R72")}`);
  // A dense row printed like the pin numbers (each number 2.72 pt from its own resistor, 2.90 pt from the next one on its
  // left, the last next to a part without a number) and one resistor far away in another row printed the other way
  // round: that one does not turn the habit of the dense row (ChatGPT's example).
  const k3 = netlist(), s3 = sheet();
  [["R71", 210], ["R72", 195.68], ["", 181.36], ["R73", 400]].forEach(([ref, cx], i) => {
    const id = 9500 + i, y = i < 3 ? 202 : 400;
    s3.line(cx - 1.2, y, cx + 1.2, y, OWN.body, 0.36, id); s3.line(cx + 1.2, y, cx + 1.2, y + 12, OWN.body, 0.36, id);
    s3.line(cx + 1.2, y + 12, cx - 1.2, y + 12, OWN.body, 0.36, id); s3.line(cx - 1.2, y + 12, cx - 1.2, y, OWN.body, 0.36, id);
    s3.line(cx, y - 3.8, cx, y, OWN.pin); s3.line(cx, y + 12, cx, y + 15.7, OWN.pin);
    s3.word("1", cx - 4.3, y - 2.7, OWN.text, 2.6); s3.word("2", cx - 4.3, y + 16.5, OWN.text, 2.6);
    if (ref) s3.word(ref, i < 3 ? cx - 1.2 - 2.72 - 3 * 3.5 * 0.6 : cx + 3.9, y + 2.6, OWN.text, 3.5);
  });
  const mixed = k3.readCircuitPageNetlist(s3.page, 89, ROLES);
  const at3 = ref => plain([...new Set(mixed.pins.filter(pin => pin.ref === ref).map(pin => Math.round(pin.box.x * s3.page.width + 2)))]);
  assert.deepEqual([pinsOf(mixed, "R71"), pinsOf(mixed, "R72"), pinsOf(mixed, "R73")], [["1", "2"], ["1", "2"], ["1", "2"]]);
  assert.ok(at3("R71").every(x => Math.abs(x - 210) < 2) && at3("R72").every(x => Math.abs(x - 196) < 2), `${at3("R71")} ${at3("R72")}`);
  // The dense row has one clear label of its own on the pin-number side (R70, alone at its left); three resistors in
  // other rows print theirs on the other side. The sheet's habit does not move the dense row (ChatGPT review 2026-12-02).
  const k4 = netlist(), s4 = sheet();
  [["R71", 210, 202], ["R72", 195.68, 202], ["R70", 150, 202], ["R73", 400, 300], ["R74", 400, 360], ["R75", 400, 420]].forEach(([ref, cx, y], i) => {
    const id = 9600 + i, left = y === 202;
    s4.line(cx - 1.2, y, cx + 1.2, y, OWN.body, 0.36, id); s4.line(cx + 1.2, y, cx + 1.2, y + 12, OWN.body, 0.36, id);
    s4.line(cx + 1.2, y + 12, cx - 1.2, y + 12, OWN.body, 0.36, id); s4.line(cx - 1.2, y + 12, cx - 1.2, y, OWN.body, 0.36, id);
    s4.line(cx, y - 3.8, cx, y, OWN.pin); s4.line(cx, y + 12, cx, y + 15.7, OWN.pin);
    s4.word("1", cx - 4.3, y - 2.7, OWN.text, 2.6); s4.word("2", cx - 4.3, y + 16.5, OWN.text, 2.6);
    s4.word(ref, left ? cx - 1.2 - 2.72 - 3 * 3.5 * 0.6 : cx + 3.9, y + 2.6, OWN.text, 3.5);
  });
  const habit = k4.readCircuitPageNetlist(s4.page, 89, ROLES);
  const at4 = ref => plain([...new Set(habit.pins.filter(pin => pin.ref === ref).map(pin => Math.round(pin.box.x * s4.page.width + 2)))]);
  assert.deepEqual([pinsOf(habit, "R71"), pinsOf(habit, "R72")], [["1", "2"], ["1", "2"]]);
  assert.ok(at4("R71").every(x => Math.abs(x - 210) < 2) && at4("R72").every(x => Math.abs(x - 196) < 2), `${at4("R71")} ${at4("R72")}`);
});

test("案例 36 兩個測試點上下疊在一起只差 1 點（腳都朝左）：是兩顆，不是一顆電容；兩個方框、腳朝兩邊的虛擬短路才是一顆", () => {
  const k = netlist(), s = sheet();
  const box = (x0, y0, x1, y1, id) => { s.line(x0, y0, x1, y0, OWN.body, 0.36, id); s.line(x1, y0, x1, y1, OWN.body, 0.36, id); s.line(x1, y1, x0, y1, OWN.body, 0.36, id); s.line(x0, y1, x0, y0, OWN.body, 0.36, id); };
  // Two test points, boxes 1 pt apart, both pins to the left onto two different lines.
  box(414, 216.6, 429.4, 220.4, 9300); s.line(409.1, 218.5, 414, 218.5, OWN.pin); s.wire([330, 218.5], [409.1, 218.5]); s.word("SENSE_P", 340, 217.5, OWN.name);
  box(414, 221.4, 429.4, 225.3, 9301); s.line(409.1, 223.3, 414, 223.3, OWN.pin); s.wire([330, 223.3], [409.1, 223.3]); s.word("SENSE_N", 360, 222.3, OWN.name);
  s.word("TP62", 432, 219.6, OWN.text, 3.5); s.word("TP63", 432, 225, OWN.text, 3.5);
  // A virtual short: two boxes 0.7 pt apart, one pin out to each side.
  box(534.9, 305.4, 542.4, 312.3, 9302); box(543.1, 305.4, 550.5, 312.3, 9303);
  s.line(534.9, 308.8, 523.3, 308.8, OWN.pin); s.line(550.5, 308.8, 562.2, 308.8, OWN.pin);
  s.word("VS8", 538, 303, OWN.text, 3.5);
  // Two more test points stacked 1 pt apart, one pin to the left and one to the right (ChatGPT's example): still two.
  box(614, 216.6, 629.4, 220.4, 9304); s.line(609.1, 218.5, 614, 218.5, OWN.pin); s.wire([560, 218.5], [609.1, 218.5]); s.word("SENSE_Q", 570, 217.5, OWN.name);
  box(614, 221.4, 629.4, 225.3, 9305); s.line(629.4, 223.3, 634.3, 223.3, OWN.pin); s.wire([634.3, 223.3], [700, 223.3]); s.word("SENSE_R", 650, 222.3, OWN.name);
  s.word("TP64", 600, 214, OWN.text, 3.5); s.word("TP65", 600, 229, OWN.text, 3.5);
  const read = k.readCircuitPageNetlist(s.page, 72, ROLES);
  assert.deepEqual(namesOfPart(read, "TP62"), ["SENSE_P"]);
  assert.deepEqual(namesOfPart(read, "TP63"), ["SENSE_N"]);
  assert.deepEqual(pinsOf(read, "VS8"), ["1", "2"]);
  assert.deepEqual([namesOfPart(read, "TP64"), namesOfPart(read, "TP65")].map(names => names.length), [1, 1], plain(read.pins.map(pin => `${pin.ref}.${pin.pin}`)).join(" "));
});

test("案例 37 跨頁接頭框裡印的方向字（OUT、IN、BI）在每條線的線尾，但不是線名，不能把各條線接成一條", () => {
  const k = netlist(), s = sheet();
  ["A", "B"].forEach((tag, i) => {
    const y = 300 + i * 40, u = s.chip(`U${3 + i}`, 400, y - 4, ["1"]);
    s.wire([120, y], u["1"]); s.word(`SENSE_${tag}`, 140, y - 1);
    s.word(i ? "IN" : "OUT", 110, y + 1.5);
  });
  // The same word printed along a line is that line's name (ChatGPT's example), also with the end of another line 8 pt
  // from it (ChatGPT review 2026-12-02).
  const u5 = s.chip("U5", 400, 376, ["1"]);
  s.wire([120, 380], u5["1"]); s.word("OUT", 250, 379);
  s.wire([262, 388], [262, 420]);
  // A connector's direction word with sheet numbers beside it (OUT 5,6) links no sheets.
  s.word("5,6", 110 + 3 * 4.4 * 0.6 + 1, 301.5);
  // A port drawn in wire ink on a line (the all-black reference): OUT inside its outline, whose short strokes join no pin.
  const u7 = s.chip("U7", 400, 456, ["1"]);
  s.wire([120, 460], u7["1"]); s.word("SENSE_C", 140, 459);
  s.word("OUT", 250, 459); s.wire([248, 453.5], [262, 453.5], [266, 456.5]);
  // OUT 16 pt past the end of its line is still the connector's word (ChatGPT review 2026-12-02).
  const u8 = s.chip("U8", 400, 496, ["1"]);
  s.wire([140, 500], u8["1"]); s.word("OUT", 140 - 16 - 3 * 4.4 * 0.6, 501.5);
  const read = k.readCircuitPageNetlist(s.page, 71, { ...ROLES, name: OWN.text });
  assert.deepEqual(namesOf(read, "U8.1"), []);
  assert.deepEqual(namesOf(read, "U3.1"), ["SENSE_A"]);
  assert.deepEqual(namesOf(read, "U4.1"), ["SENSE_B"]);
  assert.deepEqual(namesOf(read, "U5.1"), ["OUT"]);
  assert.deepEqual(namesOf(read, "U7.1"), ["SENSE_C"]);
  assert.deepEqual(plain((read.offPage ?? []).map(entry => entry.name)), []);
});

test("案例 38 電源名掛在一條線下方 2 點、旁邊的線尾被更近的名字拿走：電源名留給它掛著的那條線，不會消失", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U20", 300, 100, ["1", "2"]);
  s.wire(u["1"], [150, u["1"][1]]);
  s.wire(u["2"], [215, u["2"][1]]);
  // 5V hangs 2 pt under pin 1's line; pin 2's line ends 10 pt from it, with SIG_B printed right at that end.
  s.word("5V", 200, u["1"][1] + 2 + 4.4, OWN.name);
  s.word("SIG_B", 213 - 5 * 4.4 * 0.6, u["2"][1] + 1.3, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U20.2"), ["SIG_B"]);
  assert.deepEqual(namesOf(read, "U20.1"), ["5V"]);
});

test("案例 40 一條接了兩顆零件的線上有三個字：其中一個也是另外兩條線唯一的名字，不能拿來把三條線接成一條", () => {
  const k = netlist(), s = sheet();
  const u = s.chip("U30", 300, 100, ["1", "2", "3"], { pitch: 20 });
  const r = s.resistor("R30", 150, u["1"][1]);
  s.wire(r.right, u["1"]); s.wire(r.left, [100, u["1"][1]]);
  s.word("REAL_A", 175, u["1"][1] - 1, OWN.name); s.word("REAL_B", 215, u["1"][1] - 1, OWN.name); s.word("NOTE_X", 250, u["1"][1] - 1, OWN.name);
  s.wire(u["2"], [150, u["2"][1]]); s.word("NOTE_X", 180, u["2"][1] - 1, OWN.name);
  s.wire(u["3"], [150, u["3"][1]]); s.word("NOTE_X", 180, u["3"][1] - 1, OWN.name);
  // The shared name printed right at the line's free end is the line's (ChatGPT review 2026-12-02): U31 pin 1 and U32 on
  // one line ending free at its left, SHARED_Y printed by that end.
  const v = s.chip("U31", 300, 300, ["1", "2"], { pitch: 20 }), w = s.chip("U32", 240, v["1"][1] + 30, ["1"]);
  s.wire(v["1"], [120, v["1"][1]]); s.wire([200, v["1"][1]], [200, w["1"][1]], w["1"]); s.dot(200, v["1"][1]);
  s.word("REAL_C", 210, v["1"][1] - 1, OWN.name); s.word("REAL_D", 250, v["1"][1] - 1, OWN.name); s.word("SHARED_Y", 121, v["1"][1] - 1, OWN.name);
  s.wire(v["2"], [150, v["2"][1]]); s.word("SHARED_Y", 180, v["2"][1] - 1, OWN.name);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U30.1"), ["REAL_A", "REAL_B"]);
  assert.deepEqual(namesOf(read, "U30.2"), ["NOTE_X"]);
  assert.deepEqual(namesOf(read, "U31.1"), ["REAL_C", "REAL_D", "SHARED_Y"]);
});

test("案例 41 電容標示那一列的容值下面印 12V（不是常見耐壓），剛好壓在一條經過的線上：還是那顆電容的耐壓，不是那條線的名字", () => {
  const k = netlist(), s = sheet();
  s.resistor("C12", 300, 200, { refAt: [262, 196] });
  // 12V centred under 0.1uF (its left edge 2.6 pt in: ChatGPT review 2026-12-02).
  s.word("0.1uF", 271, 196); s.word("12V", 273.64, 200.4);
  // Another line passes just under the 12V, from U12 round to U13, touching nothing of C12.
  const u12 = s.chip("U12", 150, 226, ["1"]), u13 = s.chip("U13", 320, 236, ["1"]);
  s.wire(u12["1"], [120, 230], [120, 201], [285, 201], [285, 240], u13["1"]);
  // A third line ends 5 pt from the 12V (ChatGPT review 2026-12-02): still the capacitor's rating.
  const u14 = s.chip("U14", 360, 176, ["1"]);
  s.wire(u14["1"], [274, 180], [274, 192]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(namesOf(read, "U12.1"), []);
  assert.deepEqual(namesOf(read, "U14.1"), []);
  assert.deepEqual(pinsOf(read, "C12"), ["1", "2"]);
});

test("案例 42 兩版只差在遠處多了幾行大字註解：同一頁的兩版用同一把尺來讀，打叉的零件兩邊都一樣", () => {
  const k = loader()("src/components/circuit-changes/circuitPdfNetlist.ts");
  const build = notes => {
    const s = sheet(), u = s.chip("U1", 300, 100, ["1", "2"]), r = s.resistor("R1", 200, u["1"][1]);
    s.wire(r.right, u["1"]); s.wire(r.left, [150, u["1"][1]]); s.word("SIG_A", 160, u["1"][1] - 1, OWN.name);
    s.wire(u["2"], [150, u["2"][1]]); s.word("SIG_B", 160, u["2"][1] - 1, OWN.name);
    // A not-fitted cross over R1, its strokes 6.2 pt long.
    s.line(203.8, 101.8, 208.2, 106.2, OWN.name, 0.36, 9700); s.line(203.8, 106.2, 208.2, 101.8, OWN.name, 0.36, 9701);
    for (let i = 0; i < notes; i++) s.word("NOTE", 600, 400 + i * 8, OWN.text, 6);
    return s.page;
  };
  const crossed = read => plain((read.crossed ?? []).map(entry => entry.ref));
  // Read alone, the larger lettering of the second page widens its windows and the cross no longer counts there.
  const alone = [build(0), build(12)].map(page => k.readCircuitPageNetlist(page, 1, ROLES));
  assert.notDeepEqual(crossed(alone[0]), crossed(alone[1]), "without one ruler the two pages read differently");
  const pair = [build(0), build(12)];
  k.shareCircuitPageScale(pair);
  const [left, right] = pair.map(page => k.readCircuitPageNetlist(page, 1, ROLES));
  assert.deepEqual(crossed(left), crossed(right));
  // The same pages printed all black (the reference): told apart by drawing order on a copy, which keeps the ruler.
  const black = notes => {
    const page = build(notes), wires = page.segments.filter(s => s.colour === OWN.wire);
    page.segments = [...wires.map((s, i) => ({ ...s, path: i, width: 0.29 })), ...page.segments.filter(s => s.colour !== OWN.wire).map(s => ({ ...s, path: s.path + 100 }))].map(s => ({ ...s, colour: "#000000" }));
    page.dots.push({ x: 160, y: 104, size: 1.8, colour: "#000000" }, { x: 175, y: 104, size: 1.8, colour: "#000000" });
    return page;
  };
  const blackPair = [black(0), black(12)];
  k.shareCircuitPageScale(blackPair);
  const [b0, b1] = blackPair.map(page => k.readCircuitPageNetlist(page, 1));
  assert.equal(b0.roles.wire, "#wire", "read by drawing order");
  assert.deepEqual(crossed(b0), crossed(b1));
});

test("案例 43 電阻的腳旁邊印著隔壁電晶體的腳號 5（閘極畫成導線、沒有腳）：電阻的腳只有 1 和 2，不是第 5 腳", () => {
  const k = netlist(), s = sheet(), cx = 200;
  s.line(cx - 1.2, 202, cx + 1.2, 202, OWN.body, 0.36, 9800); s.line(cx + 1.2, 202, cx + 1.2, 214, OWN.body, 0.36, 9800);
  s.line(cx + 1.2, 214, cx - 1.2, 214, OWN.body, 0.36, 9800); s.line(cx - 1.2, 214, cx - 1.2, 202, OWN.body, 0.36, 9800);
  s.line(cx, 198.2, cx, 202, OWN.pin); s.line(cx, 214, cx, 217.7, OWN.pin);
  s.word("5", cx + 1.5, 199.3, OWN.text, 2.6); s.word("2", cx - 4.3, 218.5, OWN.text, 2.6);
  s.word("R43", cx + 3.9, 208.6, OWN.text, 3.5);
  const u = s.chip("U43", 300, 186, ["1"]);
  s.wire([cx, 198.2], [cx, 190], u["1"]); s.wire([cx, 217.7], [cx, 230]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "R43"), ["1", "2"]);
  assert.deepEqual(lineOf(read, "U43.1"), ["R43.1", "U43.1"]);
});

test("案例 44 電阻一端印著真的 1、另一端旁邊也有別人的 1：同一顆零件不會有兩個第 1 腳", () => {
  const k = netlist(), s = sheet(), cx = 200;
  s.line(cx - 1.2, 202, cx + 1.2, 202, OWN.body, 0.36, 9900); s.line(cx + 1.2, 202, cx + 1.2, 214, OWN.body, 0.36, 9900);
  s.line(cx + 1.2, 214, cx - 1.2, 214, OWN.body, 0.36, 9900); s.line(cx - 1.2, 214, cx - 1.2, 202, OWN.body, 0.36, 9900);
  s.line(cx, 198.2, cx, 202, OWN.pin); s.line(cx, 214, cx, 217.7, OWN.pin);
  s.word("1", cx - 4.3, 199.3, OWN.text, 2.6); s.word("1", cx + 1.5, 218.5, OWN.text, 2.6);
  s.word("R44", cx + 3.9, 208.6, OWN.text, 3.5);
  const u = s.chip("U44", 300, 186, ["1"]);
  s.wire([cx, 198.2], [cx, 190], u["1"]); s.wire([cx, 217.7], [cx, 230]);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.deepEqual(pinsOf(read, "R44"), ["1", "2"]);
});

test("案例 39 一片電容板旁邊有兩片可以配：配法不只一種就不合併，不會三片變一顆", () => {
  const k = netlist(), s = sheet();
  // The left plate's pin points left; two plates on its right, their pins pointing right, 1 pt above and below its axis.
  s.line(300, 99.2, 300, 100.8, OWN.body, 0.36, 9601); s.line(300, 100, 292, 100, OWN.pin);
  s.line(302, 98.2, 302, 99.8, OWN.body, 0.36, 9602); s.line(302, 99, 310, 99, OWN.pin);
  s.line(303.2, 100.2, 303.2, 101.8, OWN.body, 0.36, 9603); s.line(303.2, 101, 311.2, 101, OWN.pin);
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  assert.equal(read.stats.parts, 3, "three plates, not one part of three pins");
});

test("案例 45 兩顆電容上下疊得很近，電容板頭尾相接成一長條：還是一列一顆，不會變成兩顆直立、腳都在同一邊的電容", () => {
  // Cross-check with another AI, 2026-12-02 (the user's riser sheet, C8 over C9 3.8 pt apart): each column of plates joined
  // into one part with both pins on one side, and which number went where followed a label moved by a point.
  const k = netlist(), s = sheet();
  const rows = [98, 101.8];
  rows.forEach((y, index) => {
    s.line(300, y - 1.9, 300, y + 1.9, OWN.body, 0.36, 9700 + index); s.line(300, y, 292, y, OWN.pin);
    s.line(302, y - 1.9, 302, y + 1.9, OWN.body, 0.36, 9710 + index); s.line(302, y, 310, y, OWN.pin);
  });
  s.word("C21", 296, 93.5, OWN.text, 3.5); s.word("C22", 296, 108.5, OWN.text, 3.5);
  // Far ends on resistors well apart, so each row's line is told by the resistor on it.
  const left = [s.resistor("R31", 250, 80), s.resistor("R32", 250, 125)], right = [s.resistor("R33", 330, 80), s.resistor("R34", 330, 125)];
  rows.forEach((y, index) => {
    s.wire(left[index].right, [280 + index * 4, left[index].right[1]], [280 + index * 4, y], [292, y]);
    s.wire([310, y], [318 + index * 4, y], [318 + index * 4, right[index].left[1]], right[index].left);
  });
  const read = k.readCircuitPageNetlist(s.page, 1, ROLES);
  const mates = ref => plain(read.pins.filter(pin => pin.ref === ref).map(pin => read.pins.filter(other => other.net === pin.net && other.ref !== ref).map(other => other.ref).join(",")).sort());
  assert.deepEqual(mates("C21"), ["R31", "R33"], "C21 is the upper row, from R31 to R33");
  assert.deepEqual(mates("C22"), ["R32", "R34"], "C22 is the lower row, from R32 to R34");
});

test("案例 46 一疊電阻上下只差 3.9 pt，編號同時壓到自己那列和上一列：照和自己腳號同一行來配，和 PDF 畫的先後無關", () => {
  // Cross-check with another AI, 2026-12-02 (the user's riser sheet): R9 and R10 swapped on one revision and not the next,
  // the same text in both; the tie went by the order the strokes were drawn.
  // The same words in the same order every time (as on both revisions); only the order the strokes are drawn in changes.
  // Two-letter numbers over three-letter ones, as on the real sheet: the longer ones reach nearer and are placed first.
  const refs = ["R6", "R7", "R12", "R13"], rows = [198.2, 202.1, 206.0, 209.9], x = 486;
  const build = order => {
    const s = sheet();
    rows.forEach((y, index) => { s.word("1", x - 4, y - 0.8, OWN.text, 3.5); s.word("2", x + 14, y - 0.8, OWN.text, 3.5); s.word(refs[index], x - 17.8, y - 0.8, OWN.text, 3.5); });
    const u = s.chip("U9", 560, 180, ["1", "2", "3", "4"]);
    const draw = index => {
      const y = rows[index], id = 9800 + index;
      s.line(x, y - 1.2, x + 12, y - 1.2, OWN.body, 0.36, id); s.line(x + 12, y - 1.2, x + 12, y + 1.2, OWN.body, 0.36, id);
      s.line(x + 12, y + 1.2, x, y + 1.2, OWN.body, 0.36, id); s.line(x, y + 1.2, x, y - 1.2, OWN.body, 0.36, id);
      s.line(x, y, x - 6, y, OWN.pin); s.line(x + 12, y, x + 18, y, OWN.pin);
      const pin = u[String(index + 1)];
      s.wire([x + 18, y], [515 + index * 4, y], [515 + index * 4, pin[1]], pin);
    };
    for (const index of order) draw(index);
    return netlist().readCircuitPageNetlist(s.page, 1, ROLES);
  };
  for (const order of [[0, 1, 2, 3], [3, 2, 1, 0], [1, 0, 3, 2], [2, 3, 0, 1]]) {
    const read = build(order);
    for (const [index, ref] of refs.entries()) assert.ok(lineOf(read, `${ref}.2`).includes(`U9.${index + 1}`), `${ref} is row ${index + 1} when drawn in the order ${order.join("")}: ${JSON.stringify(lineOf(read, `${ref}.2`))}`);
  }
});

test("案例 47 線用測試點的編號命名（線上印 TP 編號、測試點旁也印一次）：線上那個是名字，不是讀不到的零件，這一頁不算判讀有問題", () => {
  // Cross-check with another AI, 2026-12-02 (the user's riser sheet): eight such labels made the page 「判讀有問題」, so
  // nothing on it was compared by pins.
  const k = netlist(), s = sheet();
  ["R61", "R62", "R63"].forEach((ref, index) => {
    const y = 100 + index * 30, r = s.resistor(ref, 300, y);
    s.wire(r.right, [420, y]);
    // The same number printed on the wire far from the part, as a line label.
    s.word(ref, 380, y - 0.8, OWN.name);
  });
  const read = k.readCircuitPageNetlist(s.page, 3, ROLES);
  assert.equal(read.stats.refWords, read.stats.refsRead, `every number printed for a part went to it: ${JSON.stringify(read.stats)}`);
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
});

// ---- 2026-12-02, the user's E1.S board (reference sheets against their own redraw): 「這都哪裡不一樣了」. Each of these read
// two drawings of the same circuit differently, and listed parts as wired wrongly. ----

test("案例 48 一疊電阻上下只差 3.6 pt，其中一顆連字一起偏右 0.4 pt：編號照整疊一起配（總距離最小），不會和上一列對調", () => {
  // Nearest-first gave the shifted resistor's number to the row above (0.4 pt nearer than that row's own number), and that
  // row's number went a row down: two series resistors read exchanged in one drawing only.
  const k = netlist(), s = sheet(), rows = [165.6, 169.2, 172.8, 180.0], refs = ["R71", "R72", "R73", "R74"];
  const u = s.chip("U9", 760, 150, ["1", "2", "3", "4"]);
  rows.forEach((y, index) => {
    const dx = index === 2 ? 0.4 : 0, x = 648 + dx, id = 9900 + index;
    s.line(x, y - 1.1, x + 8, y - 1.1, OWN.body, 0.36, id); s.line(x + 8, y - 1.1, x + 8, y + 1.1, OWN.body, 0.36, id);
    s.line(x + 8, y + 1.1, x, y + 1.1, OWN.body, 0.36, id); s.line(x, y + 1.1, x, y - 1.1, OWN.body, 0.36, id);
    s.line(x, y, x - 6, y, OWN.pin); s.line(x + 8, y, x + 14, y, OWN.pin);
    s.word(refs[index], 629.6 + dx, y - 0.5, OWN.text, 3.2); s.word("1", 640.1 + dx, y - 0.8, OWN.text, 3.3); s.word("2", 657.7 + dx, y - 0.8, OWN.text, 3.3);
    const pin = u[String(index + 1)];
    s.wire([x + 14, y], [700 + index * 6, y], [700 + index * 6, pin[1]], pin);
  });
  const read = k.readCircuitPageNetlist(s.page, 16, ROLES);
  for (const [index, ref] of refs.entries()) assert.ok(lineOf(read, `${ref}.2`).includes(`U9.${index + 1}`), `${ref} is row ${index + 1}: ${JSON.stringify(lineOf(read, `${ref}.2`))}`);
});

test("案例 49 跨頁符號的線名對齊自己那條線的中心印，下一條線（低 3.6 pt）剛好從字的下面經過：名字是線尾那條線的，不是下面那條", () => {
  // Both drawings read the connector's name onto the next line down, so that line had two names and the right one none.
  const k = netlist(), s = sheet();
  const a = s.resistor("R21", 660, 169.2, { refAt: [662, 160] }), b = s.resistor("R22", 700, 172.8, { refAt: [702, 184] });   // apart sideways: two parts
  s.wire([612, 169.2], a.left);                       // the connector's line ends 3.6 pt right of its name
  s.wire([520, 172.8], b.left);                       // the next line runs on to the left, under that name
  s.word("SIG_PWROFF", 578.9, 170.85, OWN.text, 3.3); // centred on 169.2, 1.95 pt over the line below
  s.word("SIG_SDA", 524, 172.3, OWN.text, 3.3);       // the lower line's own name, sitting on it
  const read = k.readCircuitPageNetlist(s.page, 16, ROLES);
  assert.deepEqual(namesOf(read, "R21.1"), ["SIG_PWROFF"]);
  assert.deepEqual(namesOf(read, "R22.1"), ["SIG_SDA"]);
});

test("案例 50 兩個測試點上下貼在一起畫（外形相接），各有自己的第 1 腳：是兩顆，不是一顆有兩支腳", () => {
  // One pad took both pins (guessed 1 and 2) and the other pad's number was left over: every such pair was listed as wired
  // differently from the drawing that draws its pads apart.
  const k = netlist(), s = sheet(), rows = [414.0, 417.6], refs = ["TP31", "TP32"];
  const u = s.chip("U3", 330, 400, ["1", "2"], { pitch: 3.6 });
  rows.forEach((y, index) => {
    const id = 9950;                                   // one shape: the two pads share an edge
    s.line(241.2, y - 1.8, 244.8, y - 1.8, OWN.body, 0.36, id); s.line(244.8, y - 1.8, 244.8, y + 1.8, OWN.body, 0.36, id);
    s.line(244.8, y + 1.8, 241.2, y + 1.8, OWN.body, 0.36, id); s.line(241.2, y + 1.8, 241.2, y - 1.8, OWN.body, 0.36, id);
    s.line(244.8, y, 248.4, y, OWN.pin);
    s.word("1", 249.1, y - 0.8, OWN.text, 3.3); s.word(refs[index], 228.6, y - 0.5, OWN.text, 3.2);
    const pin = u[String(index + 1)];
    s.wire([248.4, y], [290 + index * 5, y], [290 + index * 5, pin[1]], pin);
  });
  const read = k.readCircuitPageNetlist(s.page, 16, ROLES);
  assert.deepEqual(pinsOf(read, "TP31"), ["1"]); assert.deepEqual(pinsOf(read, "TP32"), ["1"]);
  assert.ok(lineOf(read, "TP31.1").includes("U3.1") && lineOf(read, "TP32.1").includes("U3.2"), JSON.stringify([lineOf(read, "TP31.1"), lineOf(read, "TP32.1")]));
});

test("案例 51 廠商料號（結尾 -GP）不是線名，也不會和旁邊的線名連成一句話", () => {
  const k = netlist(), s = sheet();
  // A chip's part number under one of its sections, by pins nothing is wired to: it named those pins, so they read as joined.
  s.chip("U7", 300, 100, ["1", "2"]);
  s.word("CTRL77AB-1-GP", 280, 126, OWN.text, 3.3);
  // A resistor's part number printed past its far pin, right before the name of the line there.
  const r = s.resistor("R29", 300, 200);
  s.wire(r.right, [420, 200]);
  s.word("47R5J-3-GP", 320, 199.5, OWN.text, 3.3); s.word("SENSE_AIN0", 343.5, 199.5, OWN.name, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 29, ROLES);
  assert.ok(!read.names.some(entry => entry.names.some(name => /CTRL77/.test(name))), JSON.stringify(plain(read.names)));
  assert.deepEqual(namesOf(read, "R29.2"), ["SENSE_AIN0"]);
});

test("案例 52 串聯電阻前面那段線的線名，印在電阻編號正前方、同一行、同樣是黑字：是線名，不是電阻的數值", () => {
  const k = netlist(), s = sheet();
  const r = s.resistor("R6", 300, 100, { refAt: [269.5, 99.6] });
  s.wire([240, 100], r.left); s.wire(r.right, [380, 100]);
  s.word("USBX_SEL_DN", 250, 99.2, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 15, ROLES);
  assert.deepEqual(namesOf(read, "R6.1"), ["USBX_SEL_DN"]);
});

test("案例 53 圓形電源符號橫著畫（線往右出去），名字印在符號左邊對齊；另一條線的線名就印在它正上方：兩條線各有各的名字", () => {
  // The signal's name is 2 pt from the rail's symbol and 11 pt from its own line's end: nearest-first named the rail with
  // it, joining the two lines in one drawing only.
  const k = netlist(), s = sheet();
  const rail = s.resistor("R41", 760, 406.8, { refAt: [762, 420] }), signal = s.resistor("R42", 720, 403.2, { refAt: [722, 396] });   // apart sideways: two parts
  s.page.rings.push({ x: 638.2, y: 406.7, size: 2.0, colour: OWN.name });
  s.wire([640.8, 406.8], rail.left);
  s.wire([653.4, 403.2], signal.left);
  s.word("DEV_P3V3SB", 614, 408.1, OWN.name, 3.2);              // left of the symbol, in line with it
  s.word("SENSE_DETECT9_AIN0X", 608.4, 404.5, OWN.name, 3.2);    // in line with its own line's end, right over the symbol
  const read = k.readCircuitPageNetlist(s.page, 16, ROLES);
  assert.deepEqual(namesOf(read, "R41.1"), ["DEV_P3V3SB"]);
  assert.deepEqual(namesOf(read, "R42.1"), ["SENSE_DETECT9_AIN0X"]);
});

test("案例 54 兩個電源符號並排，兩個名字在 PDF 裡存成同一段字（中間一個空白）：是兩個名字，各歸各的線", () => {
  // One string is no name (a name is one word), so neither rail was named and the pull-ups on them read as wired
  // differently from the drawing that stores the two names apart.
  const k = netlist(), s = sheet();
  const first = s.resistor("R81", 560, 63.4, { refAt: [562, 72] }), second = s.resistor("R82", 620, 56.2, { refAt: [622, 50] });
  s.wire([506.5, 42.1], [506.5, 63.4], first.left);
  s.wire([522, 41.8], [522, 56.2], second.left);
  s.word("RAIL_AA RAIL_BB", 497.5, 37, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 45, ROLES);
  assert.deepEqual(namesOf(read, "R81.1"), ["RAIL_AA"]);
  assert.deepEqual(namesOf(read, "R82.1"), ["RAIL_BB"]);
});

/** A triangle power symbol pointing up at (x, y), as the user's library draws it; returns where its line starts. */
const triangleAt = (s, x, y) => {
  s.line(x + 1.1, y + 2.8, x - 1.1, y + 2.8, OWN.text); s.line(x - 1.1, y + 2.8, x, y, OWN.text); s.line(x, y, x + 1.1, y + 2.8, OWN.text);
  s.line(x, y + 2.8, x, y + 3.6, OWN.text);
  return [x, y + 3.6];
};
/** A ground symbol hanging down from (x, y): `stem` long in black, then bars of the widths given, 1.1 pt apart. */
const groundAt = (s, x, y, widths, stem = 0) => {
  if (stem) s.line(x, y, x, y + stem, OWN.text);
  widths.forEach((width, index) => s.line(x - width / 2, y + stem + index * 1.1, x + width / 2, y + stem + index * 1.1, OWN.text));
};

test("案例 55 反相腳（OE#）在腳和零件外框之間畫一個小圓圈：這支腳還是這顆零件的", () => {
  // The pin's stroke ends on the circle, not on the outline, so the pin belonged to no part and every such pin was listed
  // as missing from the drawing that draws its negated pins with a circle.
  const k = netlist(), s = sheet();
  const u = s.chip("U9", 300, 100, ["1", "2"], { pitch: 14.4 });
  const y = u["1"][1] + 7.2;                              // a third pin, negated: circle of 2.4 pt at the outline
  s.page.rings.push({ x: 298.8, y, size: 2.4, colour: OWN.body });
  s.line(297.6, y, 286, y, OWN.pin); s.word("6", 291, y - 0.8, OWN.text, 3.5);
  const r = s.resistor("R51", 240, y);
  s.wire(r.right, [286, y]);
  const y7 = y + 14.4;                                    // the other library: a disc filled white, stored like a junction dot
  s.page.dots.push({ x: 298.98, y: y7, size: 2.04, colour: "#ffffff" });
  s.line(297.96, y7, 286, y7, OWN.pin); s.word("7", 291, y7 - 0.8, OWN.text, 3.5);
  const r2 = s.resistor("R52", 240, y7);
  s.wire(r2.right, [286, y7]);
  const read = k.readCircuitPageNetlist(s.page, 13, ROLES);
  assert.deepEqual(pinsOf(read, "U9"), ["1", "2", "6", "7"]);
  assert.deepEqual(lineOf(read, "U9.6"), ["R51.2", "U9.6"]);
  assert.deepEqual(lineOf(read, "U9.7"), ["R52.2", "U9.7"]);
});

test("案例 56 接地符號沒有印 GND：依符號的形狀認（由長到短的橫槓），掛在線尾或線的轉角都算，兩種畫法都要認得", () => {
  // Pull-downs each on their own ground symbol read as unconnected in one drawing and joined (by one printed GND) in the
  // other, so every one of them was listed as wired differently.
  const k = netlist(), s = sheet();
  const a = s.resistor("R91", 300, 100), b = s.resistor("R92", 300, 140), c = s.resistor("R93", 300, 180), d = s.resistor("R94", 380, 180);
  s.wire(a.right, [340, 100], [340, 110]); groundAt(s, 340, 110, [7.2, 5, 2.8, 0.8]);            // the user's library: four bars on the line's end
  s.wire(b.right, [340, 140], [340, 150]); groundAt(s, 340, 150, [3.6, 2.2, 0.8], 2);            // the reference: a 2 pt stem, then three bars
  s.wire(c.right, [350, 180]); s.wire([350, 180], d.left); groundAt(s, 350, 180, [3.6, 2.2, 0.8], 2);   // hung where two pieces of a line meet
  const read = k.readCircuitPageNetlist(s.page, 44, ROLES);
  for (const pin of ["R91.2", "R92.2", "R93.2", "R94.1"]) assert.deepEqual(namesOf(read, pin), ["GND"], pin);
  for (const pin of ["R91.1", "R92.1", "R93.1", "R94.2"]) assert.deepEqual(namesOf(read, pin), [], pin);
});

test("案例 57 廠商料號（一長串英數字、兩處以上有數字，或帶連字號）不是線名", () => {
  // A switch's part number under it, by the end of its ground pin's line, named that line; a diode's, past its far pin,
  // named the line there.
  const k = netlist(), s = sheet();
  const a = s.resistor("R96", 300, 100), b = s.resistor("R97", 300, 140), c = s.resistor("R98", 300, 180);
  s.wire(a.right, [360, 100]); s.word("SW3ABC221RSER", 362, 101.2, OWN.text, 3.3);
  s.wire(b.right, [360, 140]); s.word("ESD1E0B04XYZT", 362, 141.2, OWN.text, 3.3);
  s.wire(c.right, [360, 180]); s.word("QN138DW-7-F", 362, 181.2, OWN.text, 3.3);
  // On these sheets the names of lines are printed in black, like the part numbers.
  const read = k.readCircuitPageNetlist(s.page, 13, { ...ROLES, name: OWN.text });
  assert.deepEqual(plain(read.names), []);
});

test("案例 58 電源名稱印在接地的線尾旁邊：那條線是 GND，不會被叫成電源", () => {
  const k = netlist(), s = sheet();
  const r = s.resistor("R99", 300, 100);
  s.wire(r.right, [340, 100], [340, 110]); groundAt(s, 340, 110, [7.2, 5, 2.8, 0.8]);
  s.word("RAIL_P3V3X", 344, 112, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 28, ROLES);
  assert.deepEqual(namesOf(read, "R99.2"), ["GND"]);
});

test("案例 59 三角形電源符號站在電源線的轉角（或線的中段）上，名字印在尖端正上方：只有最近的那個字是它的名字", () => {
  // No free end under the symbol, so the rail's pull-ups had no rail name; and a signal's name 8 pt over the triangle was
  // taken with the rail's own name 3 pt over it, joining the signal to the rail.
  const k = netlist(), s = sheet();
  const foot = triangleAt(s, 500, 100);
  const one = s.resistor("R61", 486, 150), two = s.resistor("R62", 526, 170), other = s.resistor("R63", 546, 92);
  s.wire(one.left, [480, foot[1]], foot); s.wire(foot, [520, foot[1]], two.left);       // two pieces meeting under the symbol
  s.word("RAIL_P3V3X", 490, 99.2, OWN.text, 3.3);
  s.wire([470, 92], other.left); s.word("SIG_ALERT_N", 490, 91.5, OWN.text, 3.3);
  const through = triangleAt(s, 700, 100);                                              // one piece drawn through under the symbol
  const three = s.resistor("R64", 686, 150);
  s.wire(three.left, [680, through[1]], [720, through[1]]);
  s.word("RAIL_P1V8X", 690, 99.2, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 22, ROLES);
  assert.deepEqual(namesOf(read, "R61.1"), ["RAIL_P3V3X"]);
  assert.deepEqual(lineOf(read, "R61.1"), ["R61.1", "R62.1"]);
  assert.deepEqual(namesOf(read, "R63.1"), ["SIG_ALERT_N"]);
  assert.deepEqual(namesOf(read, "R64.1"), ["RAIL_P1V8X"]);
});

test("案例 60 跨頁符號（«，兩筆斜線、沒有第三邊）不是三角形電源符號：旁邊的字是下面那條線的線名", () => {
  // The name of a switch's output, printed by the mark at the end of its select line, went to the select line.
  const k = netlist(), s = sheet();
  const u = s.chip("U4", 300, 100, ["9", "8"], { pitch: 3.6 }), y9 = u["9"][1], y8 = u["8"][1];
  s.wire([236, y9], u["9"]);
  for (const x of [235.9, 234.1]) { s.line(x, y9, x - 1.8, y9 - 1.8, OWN.text); s.line(x, y9, x - 1.8, y9 + 1.8, OWN.text); }
  s.word("SIG_SEL_EN", 208, y9 + 1.2, OWN.name, 3.3);
  const r = s.resistor("R71", 150, y8);
  s.wire(r.right, u["8"]); s.word("SIG_SW_DP", 240, y8 - 0.5, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 13, ROLES);
  assert.deepEqual(namesOf(read, "U4.8"), ["SIG_SW_DP"]);
  assert.ok(!namesOf(read, "U4.9").includes("SIG_SW_DP"), JSON.stringify(namesOf(read, "U4.9")));
});

test("案例 61 電源名稱長得像零件編號（兩個字母加四個數字）：三角形或圓形電源符號的名字還是電源名稱；零件色的圓圈旁邊是編號的才是測試點", () => {
  // The rail read as no name in the drawing with triangles, and the circles were taken for test pads in the other.
  const k = netlist(), s = sheet();
  const a = s.resistor("R65", 360, 200), b = s.resistor("R66", 460, 200), c = s.resistor("R67", 660, 200);
  const foot = triangleAt(s, 400, 180);
  s.wire(a.right, [400, 200], foot); s.word("AV1833", 394, 179.2, OWN.text, 3.3);
  s.page.rings.push({ x: 500, y: 181, size: 2.04, colour: OWN.text });                  // the reference's round symbol, in black
  s.line(500, 182, 500, 183.5, OWN.text);
  s.wire(b.right, [500, 200], [500, 183.5]); s.word("AV1833", 494, 178.5, OWN.name, 3.3);
  s.page.rings.push({ x: 600, y: 200, size: 3.5, colour: OWN.body });                   // a test pad, in the ink of the parts
  s.wire([601.8, 200], c.left); s.word("TP77", 594, 197, OWN.text, 3.3); s.word("SIG_TESTPT", 575, 201.2, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 36, ROLES);
  assert.deepEqual(namesOf(read, "R65.2"), ["AV1833"]);
  assert.deepEqual(namesOf(read, "R66.2"), ["AV1833"]);
  assert.deepEqual(plain((read.roundPower ?? []).map(mark => mark.name)), ["AV1833"]);
  assert.ok(!read.pins.some(pin => pin.ref === "AV1833"), "the rail's name was taken for a part");
});

test("案例 62 電晶體的閘極在圓圈裡和通道分開畫（不相連）：閘極那支腳還是這顆電晶體的", () => {
  // The gate with its pin read as a part of its own without a number, and the transistor as having no gate pin: both
  // gates of every dual transistor were listed as pins only the other drawing has.
  const k = netlist(), s = sheet(), cx = 221.35, cy = 301.45, r = 7.3;
  const arc = [[cx + r, cy], [cx, cy - r], [cx - r, cy], [cx, cy + r], [cx + r, cy]];
  for (let i = 1; i < arc.length; i++) s.page.segments.push({ x1: arc[i - 1][0], y1: arc[i - 1][1], x2: arc[i][0], y2: arc[i][1], colour: OWN.body, width: 0.36, path: 7000, curved: true });
  // Source and drain leads joined by the channel; the gate's plate 1.8 pt over it, touching nothing.
  s.line(214.2, 302.4, 219, 302.4, OWN.body); s.line(219, 302.4, 219, 297, OWN.body); s.line(216, 297, 227, 297, OWN.body);
  s.line(224, 297, 224, 302.4, OWN.body); s.line(224, 302.4, 228.6, 302.4, OWN.body);
  s.line(225, 295.2, 217.8, 295.2, OWN.body); s.line(217.8, 295.2, 217.8, 291.6, OWN.body);
  s.line(214.2, 302.4, 203.4, 302.4, OWN.pin); s.line(228.6, 302.4, 239.4, 302.4, OWN.pin); s.line(217.8, 291.6, 217.8, 280.8, OWN.pin);
  s.word("4", 209.9, 301.6, OWN.text, 3.3); s.word("3", 231.1, 301.6, OWN.text, 3.3);
  s.page.texts.push({ str: "5", colour: OWN.text, size: 3.3, rotated: true, x0: 213.7, x1: 217.0, y0: 287.3, y1: 289.1 });
  s.word("Q44", 202.3, 293.6, OWN.text, 3.2);
  const gate = s.resistor("R45", 150, 270), drain = s.resistor("R46", 280, 302.4);
  s.wire([217.8, 280.8], [217.8, 270], gate.right); s.wire([239.4, 302.4], drain.left); s.wire([203.4, 302.4], [190, 302.4]);
  const read = k.readCircuitPageNetlist(s.page, 29, ROLES);
  assert.deepEqual(pinsOf(read, "Q44"), ["3", "4", "5"]);
  assert.deepEqual(lineOf(read, "Q44.5"), ["Q44.5", "R45.2"]);
});

test("案例 63 IC 的編號用大字印在 IC 和它上面的電容中間，離電容比離 IC 還近：U 開頭的編號是那顆多腳的 IC 的", () => {
  // The capacitor took the chip's number, its own number (12 pt over it, past its value) was left over, and the chip had none.
  const k = netlist(), s = sheet();
  s.chip("U28", 300, 189, ["1", "2", "3", "4", "5", "6"]);
  // Its number in large letters, 0.84 pt over the chip; a capacitor lying 0.24 pt over that number.
  Object.assign(s.page.texts.find(text => text.str === "U28"), { size: 6.8, x0: 300, x1: 320.2, y0: 181.3, y1: 188.16 });
  const top = 174.66, bottom = 181.06, mid = (top + bottom) / 2;
  s.line(306, top, 306, bottom, OWN.body); s.line(308.4, top, 308.4, bottom, OWN.body);
  s.line(306, mid, 302.4, mid, OWN.pin); s.line(308.4, mid, 312, mid, OWN.pin);
  s.word("1", 302.6, mid - 0.8, OWN.text, 3.3); s.word("2", 310, mid - 0.8, OWN.text, 3.3);
  s.word("C28", 306, top - 12, OWN.text, 3.2);
  const left = s.resistor("R31", 246, mid), right = s.resistor("R32", 366, mid);
  s.wire([302.4, mid], left.right); s.wire([312, mid], right.left);
  const read = k.readCircuitPageNetlist(s.page, 28, ROLES);
  assert.deepEqual(pinsOf(read, "U28"), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(pinsOf(read, "C28"), ["1", "2"]);
});

test("案例 64 不上件的零件用另一種顏色畫本體（淺綠色，腳還是原來的腳色）：照樣是零件", () => {
  // Their outlines were not outlines, so each read as a number with no part: seven resistors of one sheet, and the sheet
  // was marked as read badly.
  const k = netlist(), s = sheet(), green = "#80ff80";
  const fitted = s.resistor("R71", 300, 100);
  s.wire([260, 100], fitted.left); s.wire(fitted.right, [360, 100]);
  for (const [ref, y] of [["R72", 140], ["R73", 180]]) {
    const id = 8000 + y;                                  // the same resistor, its outline in light green
    s.line(300, y - 2, 312, y - 2, green, 0.36, id); s.line(312, y - 2, 312, y + 2, green, 0.36, id); s.line(312, y + 2, 300, y + 2, green, 0.36, id); s.line(300, y + 2, 300, y - 2, green, 0.36, id);
    s.line(300, y, 294, y, OWN.pin); s.line(312, y, 318, y, OWN.pin); s.word(ref, 300, y - 4);
    s.wire([260, y], [294, y]); s.wire([318, y], [360, y]);
  }
  s.wire([260, 100], [260, 180]); s.dot(260, 140);
  const read = k.readCircuitPageNetlist(s.page, 23, ROLES);
  assert.deepEqual(pinsOf(read, "R72").length, 2); assert.deepEqual(pinsOf(read, "R73").length, 2);
  assert.equal(read.stats.unnamedParts, 0);
});

test("案例 65 兩個圓形測試點上下疊著畫（圓圈只差 0.1 pt），各接一條線：是兩顆，各有自己的編號", () => {
  // The circles' outlines met, so the two pads read as one part of two pins and the second pad's number was left over.
  const k = netlist(), s = sheet(), r = 1.74;
  const u = s.chip("U5", 700, 100, ["1", "2"], { pitch: 3.6 });
  [["TP61", 111.5], ["TP62", 115.1]].forEach(([ref, cy], index) => {
    const cx = 635.3, arc = [[cx + r, cy], [cx, cy - r], [cx - r, cy], [cx, cy + r], [cx + r, cy]];
    for (let i = 1; i < arc.length; i++) s.page.segments.push({ x1: arc[i - 1][0], y1: arc[i - 1][1], x2: arc[i][0], y2: arc[i][1], colour: OWN.body, width: 0.36, path: 8100 + index, curved: true });
    s.line(cx - r, cy, cx - r - 3.6, cy, OWN.pin);       // each pad's pin leaves to the left
    s.word(ref, 637.2, cy + 1.4, OWN.text, 3.2);
    const pin = u[String(index + 1)];
    s.wire([cx - r - 3.6, cy], [600 - index * 6, cy], [600 - index * 6, 60 + index * 6], [680, 60 + index * 6], [680, pin[1]], pin);
  });
  const read = k.readCircuitPageNetlist(s.page, 23, ROLES);
  assert.equal(pinsOf(read, "TP61").length, 1); assert.equal(pinsOf(read, "TP62").length, 1);
  assert.ok(lineOf(read, "U5.1").some(pin => pin.startsWith("TP61.")) && lineOf(read, "U5.2").some(pin => pin.startsWith("TP62.")), JSON.stringify([lineOf(read, "U5.1"), lineOf(read, "U5.2")]));
});

test("案例 66 連接器的腳號寫成 1A／1B（或 1_1／1_2）：是腳號；保險絲旁邊的 1A 是額定電流，不是腳號", () => {
  // Read as no number, a 28-pin connector left a fifth of the sheet's pins unnumbered and the sheet was not compared by pins.
  const k = netlist(), s = sheet();
  const a = s.chip("J7", 300, 100, ["1A", "2A", "3A", "4A"]), b = s.chip("J8", 300, 200, ["1_1", "2_1", "3_1", "4_1"]);
  const f = s.resistor("F3", 300, 300);
  s.word("1A", 301, 299.2, OWN.text, 3.3);                // a rating printed on the part
  s.wire([240, 300], f.left); s.wire(f.right, [360, 300]);
  for (const ends of [a, b]) for (const end of Object.values(ends)) s.wire([240, end[1]], end);
  const read = k.readCircuitPageNetlist(s.page, 38, ROLES);
  assert.deepEqual(pinsOf(read, "J7"), ["1A", "2A", "3A", "4A"]);
  assert.deepEqual(pinsOf(read, "J8"), ["1_1", "2_1", "3_1", "4_1"]);
  assert.ok(!pinsOf(read, "F3").includes("1A"), JSON.stringify(pinsOf(read, "F3")));
  assert.equal(read.stats.unnumberedPins, 0);
});

test("案例 67 圓形的零件（安裝孔）：腳停在包住圓的方框邊上、沒有碰到圓弧，也是它的腳；圓裡的斜線填充和一筆斜線交叉不是打叉", () => {
  // Only the pin drawn to the end of an arc was the hole's; and the slanted lead of that pin crossing one stroke of the
  // hatching read as the part crossed out (not fitted), in one drawing and not in the other.
  const k = netlist(), s = sheet(), cx = 128.5, cy = 143.5, r = 17.65;
  const arc = [[cx + r, cy], [cx, cy - r], [cx - r, cy], [cx, cy + r], [cx + r, cy]];
  for (let i = 1; i < arc.length; i++) s.page.segments.push({ x1: arc[i - 1][0], y1: arc[i - 1][1], x2: arc[i][0], y2: arc[i][1], colour: OWN.body, width: 0.36, path: 8200, curved: true });
  for (const dx of [-6, 0, 6]) s.line(121 + dx, 140, 135 + dx, 154, OWN.body);      // the hatching: three strokes one way
  s.line(123, 152, 133, 142, OWN.body);                                               // a lead the other way, across the middle one
  const rows = { left: [["2", 141.1], ["3", 146.2], ["4", 151.2]], right: [["9", 136.1], ["8", 141.1], ["7", 146.2], ["6", 151.2]] };
  for (const [number, y] of rows.left) { s.line(cx - r, y, cx - r - 15.1, y, OWN.pin); s.word(number, cx - r - 9, y - 0.8, OWN.text, 3.3); s.wire([cx - r - 15.1, y], [80, y]); }
  for (const [number, y] of rows.right) { s.line(cx + r, y, cx + r + 15.1, y, OWN.pin); s.word(number, cx + r + 6, y - 0.8, OWN.text, 3.3); s.wire([cx + r + 15.1, y], [176, y]); }
  s.word("J7", 122, 123, OWN.text, 3.3);
  const read = k.readCircuitPageNetlist(s.page, 10, ROLES);
  assert.deepEqual(pinsOf(read, "J7"), ["2", "3", "4", "6", "7", "8", "9"]);
  assert.deepEqual(plain(read.crossed ?? []), []);
});

test("案例 68 相鄰三支腳（間距 3.6 pt）的腳尾都打了不接的小叉：一排小叉每一個都是叉，不是填充斜線", () => {
  // Guard for case 67: strokes running the same way beside each other are a hatching only where the stroke crossing them
  // runs alone; three marks in a row lost all three while that rule looked at one arm only (2026-12-02).
  const k = netlist(), s = sheet();
  const u = s.chip("U6", 300, 100, ["19", "20", "21", "22"], { pitch: 3.6 });
  for (const number of ["19", "20", "21"]) { const [x, y] = u[number]; s.line(x - 1.6, y - 1.6, x + 1.6, y + 1.6, "#804000"); s.line(x - 1.6, y + 1.6, x + 1.6, y - 1.6, "#804000"); }
  s.wire([240, u["22"][1]], u["22"]);
  const read = k.readCircuitPageNetlist(s.page, 34, ROLES);
  assert.deepEqual(plain(read.pins.filter(pin => pin.noConnect).map(pin => pin.pin).sort()), ["19", "20", "21"]);
});

test("案例 69 零件框裡的腳名（A0、A1、A2）在位址表的表頭又印了一次：不是沒對到零件的零件編號，這一頁照樣讀得好", () => {
  // Three "numbers with no part" of four made the sheet 「判讀有問題」, and it was not compared by pins at all.
  const k = netlist(), s = sheet();
  const u = s.chip("U30", 300, 100, ["5", "6", "7"]);
  ["A2", "A1", "A0"].forEach((name, index) => s.word(name, 304, u[String(5 + index)][1] + 1.2, "#0000cc", 3.2));   // pin names, inside the outline
  ["A2", "A1", "A0"].forEach((name, index) => s.word(name, 150 + index * 14, 220, OWN.text, 7.6));                 // the address table's heads
  for (const end of Object.values(u)) s.wire([240, end[1]], end);
  const read = k.readCircuitPageNetlist(s.page, 30, ROLES);
  assert.deepEqual(pinsOf(read, "U30"), ["5", "6", "7"]);
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
});

test("案例 70 跨頁符號很長，線名離線尾 28 pt、正好對齊線尾：是那條線的名字；坐在自己線上的名字不會被遠處對齊的另一條線尾拿走", () => {
  const k = netlist(), s = sheet();
  const a = s.resistor("R81", 500, 329.4);
  s.wire([415.8, 329.4], a.left);
  s.word("SIG_TEMP_SDA", 365, 330.7, OWN.name, 3.2);        // in line with the end at 415.8, 27.8 pt before it
  const own = s.resistor("R82", 366, 400), far = s.resistor("R83", 182, 397.9);
  s.wire([300, 400], own.left); s.word("SIG_WP", 310, 399.5, OWN.text, 3.2);     // sits on its own line
  s.wire(far.right, [262, 397.9]);                          // another line ends 48 pt left of that name, in line with its letters (24 pt drawn at half size)
  const read = k.readCircuitPageNetlist(s.page, 33, ROLES);
  assert.deepEqual(namesOf(read, "R81.1"), ["SIG_TEMP_SDA"]);
  assert.deepEqual(namesOf(read, "R82.1"), ["SIG_WP"]);
  assert.deepEqual(namesOf(read, "R83.2"), []);
});

test("案例 71 線的標籤長得像零件編號（LED1、LED2、LED3），同一個字在線的兩頭各印一次：是線的標籤，不是沒對到零件的零件編號", () => {
  // Six "numbers with no part" made the sheet 「判讀有問題」 in both drawings, and it was not compared by pins.
  const k = netlist(), s = sheet();
  const u = s.chip("U46", 300, 100, ["1", "2", "3"]);
  ["LED1", "LED2", "LED3"].forEach((label, index) => {
    const y = u[String(index + 1)][1], r = s.resistor(`R${61 + index}`, 150, y);
    s.wire(r.right, u[String(index + 1)]);
    s.word(label, 176, y - 0.5, OWN.text, 3.2); s.word(label, 250, y - 0.5, OWN.text, 3.2);      // on the line, near each end
  });
  const read = k.readCircuitPageNetlist(s.page, 46, ROLES);
  assert.deepEqual(pinsOf(read, "U46"), ["1", "2", "3"]);
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
});

/** A page pair as the comparison hands it to the summary, read from two drawn sheets. */
const pagePair = (k, basePage, workPage, number = 1) => {
  const base = k.readCircuitPageNetlist(basePage, number, ROLES), work = k.readCircuitPageNetlist(workPage, number, ROLES);
  return { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: number, work: number }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) };
};

test("案例 72 兩顆零件標成同一個位號（複製零件後沒有重新編號）：兩顆都讀到、列為位號重複，不能讓第一顆代表全部", () => {
  // Owner 2026-12-03: 「為什麼他會有重複的名稱，但是你抓不到這個是嚴重問題必須處理」. The second part's pins were dropped without
  // a word, the comparison said nothing differed, and the page passed.
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = loader()("src/components/circuit-changes/circuitCheckRules.ts");
  const draw = second => {
    const s = sheet(), u = s.chip("U7", 300, 100, ["1", "2", "3", "4"]);
    const a = s.resistor("R12", 200, u["1"][1]); s.wire(a.right, u["1"]); s.wire([150, a.left[1]], a.left); s.word("VIN_A", 152, a.left[1] - 1, OWN.name, 3.6);
    const b = s.resistor(second, 200, u["3"][1]); s.wire(b.right, u["3"]); s.wire([150, b.left[1]], b.left); s.word("VIN_B", 152, b.left[1] - 1, OWN.name, 3.6);
    return s.page;
  };
  const diff = pagePair(k, draw("R13"), draw("R12"));
  assert.deepEqual(plain(diff.netlists.work.pins.filter(pin => pin.ref === "R12").map(pin => `${pin.pin}${pin.copy ? "#" + pin.copy : ""}`).sort()), ["1", "1#1", "2", "2#1"], "both resistors are read, the second marked as another part");
  assert.equal(diff.netlists.work.drawn.filter(part => part.ref === "R12").length, 2);
  assert.deepEqual(plain(k.circuitReadingProblems(diff.netlists.work)), []);
  const found = k.findCircuitDuplicateParts([diff.netlists.work]);
  assert.deepEqual(plain(found.map(part => [part.ref, part.copies.length])), [["R12", 2]]);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([diff.netlists.base])), []);
  assert.deepEqual(plain(diff.pins.duplicates.work.map(part => part.ref)), ["R12"]);
  assert.ok(!Object.keys(diff.pins.agreeing).includes("R12"), "neither R12 is compared pin by pin: which is which cannot be told");
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null), finding = summary.findings.find(item => item.title.startsWith("位號重複："));
  assert.equal(finding?.title, "位號重複：比對版有 2 顆零件都標成 R12");
  assert.equal(rules.circuitFindingSeverity(finding, { source: "local" }), "critical");
  assert.equal(rules.circuitFindingRule(finding), "C1");
  assert.ok(finding.workingBox && finding.officialBox, "both resistors boxed in the checked drawing, the one R12 in the reference");
  assert.match(finding.workingEvidence, /比對版有 2 顆零件都標成 R12：第 1 頁.+；第 1 頁.+/);
  assert.match(finding.suggestion, /沒有比對它們的接法/);
  assert.ok(!summary.passed, "a page with a duplicated Ref Des never passes");
  // The reference alone drawing it so is to judge, and still said.
  const reversed = pagePair(k, draw("R12"), draw("R13")), other = local.summarizeCircuitLocalDiff(reversed, null, 40, null).findings.find(item => item.title.startsWith("位號重複："));
  assert.equal(other?.title, "位號重複：基準版有 2 顆零件都標成 R12");
  assert.equal(rules.circuitFindingSeverity(other, { source: "local" }), "judge");
  // Both drawings alike: the checked drawing is still to fix.
  const both = local.summarizeCircuitLocalDiff(pagePair(k, draw("R12"), draw("R12")), null, 40, null).findings.find(item => item.title.startsWith("位號重複："));
  assert.equal(both?.title, "位號重複：比對版有 2 顆零件都標成 R12，基準版也一樣");
  assert.equal(rules.circuitFindingSeverity(both, { source: "local" }), "critical");
});

test("案例 73 四個測試點都標成 TP1；另一顆同位號的零件畫在別頁：同頁與跨頁都列出，各寫在哪一頁", () => {
  // Four test points all numbered TP1 on one sheet of the user's own riser board (an early revision), found 2026-12-03.
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const points = names => { const s = sheet(); names.forEach((name, index) => { const end = s.chip(name, 300 + (index % 2) * 200, 100 + Math.floor(index / 2) * 150, ["1"]); s.wire([end["1"][0] - 30, end["1"][1]], end["1"]); }); return s.page; };
  const read = k.readCircuitPageNetlist(points(["TP1", "TP1", "TP1", "TP1", "TP9"]), 4, ROLES);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([read]).map(part => [part.ref, part.copies.length])), [["TP1", 4]]);
  // Drawn apart on the sheet, each of the four is a finding with its own box, so the drawing shows all of them.
  const alone = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 4, work: 4 }, netlists: { base: k.readCircuitPageNetlist(points(["TP1", "TP2", "TP3", "TP4", "TP9"]), 4, ROLES), work: read } };
  const four = local.summarizeCircuitLocalDiff({ ...alone, pins: k.compareCircuitNetlists([alone.netlists.base], [alone.netlists.work]) }, null, 40, null).findings.filter(item => item.title.startsWith("位號重複："));
  assert.deepEqual(plain(four.map(item => item.title)), [1, 2, 3, 4].map(n => `位號重複：比對版有 4 顆零件都標成 TP1（這一頁的第 ${n} 顆，共 4 顆）`));
  assert.equal(new Set(four.map(item => JSON.stringify(item.workingBox))).size, 4, "four boxes, one on each test point");
  assert.equal(new Set(four.map(item => JSON.stringify(item.officialBox))).size, 1, "the reference's one TP1 each time");
  // Across sheets: only the pages read together can tell.
  const resistorPage = (number, ref) => { const s = sheet(), u = s.chip(`U${number}`, 300, 100, ["1", "2"]), r = s.resistor(ref, 200, u["1"][1]); s.wire(r.right, u["1"]); return k.readCircuitPageNetlist(s.page, number, ROLES); };
  const three = resistorPage(3, "R12"), seven = resistorPage(7, "R12"), eight = resistorPage(8, "R30");
  assert.deepEqual(plain(k.findCircuitDuplicateParts([three])), []);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([three, seven, eight]).map(part => [part.ref, part.copies.map(copy => copy.page)])), [["R12", [3, 7]]]);
  const diffOf = (base, work) => ({ textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: base.page, work: work.page }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) });
  const diffs = [diffOf(resistorPage(3, "R12"), three), diffOf(resistorPage(7, "R13"), seven), diffOf(resistorPage(8, "R30"), eight)];
  const cross = local.indexCircuitPageContents(diffs);
  assert.deepEqual(plain(cross.duplicates.work.map(part => part.ref)), ["R12"]);
  assert.deepEqual(plain(cross.duplicates.base), []);
  for (const diff of diffs.slice(0, 2)) {
    const titles = local.summarizeCircuitLocalDiff(diff, null, 40, cross).findings.map(item => item.title).filter(title => title.startsWith("位號重複："));
    assert.deepEqual(plain(titles), ["位號重複：比對版有 2 顆零件都標成 R12（第 3、7 頁）"], `page ${diff.pages.work}`);
  }
  assert.ok(!local.summarizeCircuitLocalDiff(diffs[2], null, 40, cross).findings.some(item => item.title.startsWith("位號重複：")), "a page with none of the parts says nothing");
  // On different sheets each page pair still compares its own R12 (there is one per page).
  assert.ok(Object.keys(diffs[0].pins.agreeing).includes("R12"));
});

test("案例 74 一顆零件分成幾段畫（連接器分兩段、運算放大器兩個單元都畫電源腳）：是同一顆，不是位號重複", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const draw = () => {
    const s = sheet();
    // A connector in two halves, each printing the connector's number; an amplifier whose two units both draw pins 4 and 8.
    for (const [ref, x, y, numbers] of [["J5", 200, 80, ["1", "2", "3", "4"]], ["J5", 200, 180, ["5", "6", "7", "8"]], ["U9", 500, 80, ["1", "2", "3", "4", "8"]], ["U9", 500, 200, ["5", "6", "7", "4", "8"]]]) {
      const ends = s.chip(ref, x, y, numbers);
      for (const end of Object.values(ends)) s.wire([end[0] - 30, end[1]], end);
    }
    return s.page;
  };
  const diff = pagePair(k, draw(), draw());
  assert.equal(diff.netlists.work.drawn.filter(part => part.ref === "J5").length, 2, "two drawn sections of J5");
  assert.deepEqual(plain(k.findCircuitDuplicateParts([diff.netlists.work])), []);
  assert.equal(diff.pins.duplicates, undefined);
  assert.equal(diff.pins.agreeing.J5, 8, "every pin of both halves is compared");
  assert.ok(!local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.some(item => item.title.startsWith("位號重複：")));
});

test("案例 75 零件旁邊印的型號字長得像位號（每個測試點的位號旁都印 TPD30T）：不是位號，不搶零件，也不算位號重複", () => {
  // On a reference board the word named whichever test point was left over, the test points' own numbers moved
  // one place down their column, and one "number" stood on parts of several sheets (2026-12-03).
  const k = netlist();
  const column = (names, typed = true) => {
    const s = sheet();
    names.forEach((name, index) => {
      const y = 100 + index * 40, end = s.chip(name, 300, y, ["1"]);
      s.wire([end["1"][0] - 30, end["1"][1]], end["1"]);
      if (typed) s.word("TPD30T", 322, y - 2);          // on the line of the part's own number, right of it
    });
    return s.page;
  };
  const read = k.readCircuitPageNetlist(column(["TP61", "TP62", "TP63", "TP64"]), 14, ROLES);
  assert.deepEqual(plain(read.typeWords), ["TPD30"]);
  assert.deepEqual(plain(read.drawn.map(part => part.ref).sort()), ["TP61", "TP62", "TP63", "TP64"]);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([read])), []);
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
  // Printed once on another sheet, beside a part with no number of its own, the page alone cannot tell; the drawing's other
  // sheets can, and the two parts it names there are not one Ref Des given twice.
  const lone = number => { const s = sheet(), end = s.chip("TPD30T", 300, 100, ["1"]); s.wire([end["1"][0] - 30, end["1"][1]], end["1"]); return k.readCircuitPageNetlist(s.page, number, ROLES); };
  const a = lone(24), b = lone(27);
  assert.equal(k.findCircuitDuplicateParts([a, b]).length, 1, "two sheets alone: one number on two parts");
  assert.deepEqual(plain(k.findCircuitDuplicateParts([read, a, b])), [], "with the sheet that shows it is a type word: not a number at all");
  // Two parts really given one Ref Des each stand alone at their part, and stay numbers.
  const twice = k.readCircuitPageNetlist(column(["TP61", "TP61", "TP63"], false), 15, ROLES);
  assert.equal(twice.typeWords, undefined);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([twice]).map(part => part.ref)), ["TP61"]);
});

/**
 * Copies of one small circuit down a sheet (a chip, a series resistor on pin 1, a capacitor from pin 3 or 4 to ground),
 * each with its own Ref Des and its own line names: what the owner's boards repeat channel after channel.
 */
const channels = (copies, { pitch = 20 } = {}) => {
  const s = sheet();
  copies.forEach(copy => {
    const top = 80 + (copy.slot ?? copy.channel - 1) * 150, n = copy.channel, named = copy.named !== false;
    const u = s.chip(copy.chip, 300, top, ["1", "2", "3", "4"], { pitch });
    const r = s.resistor(copy.series, 200, u["1"][1]);
    s.wire(r.right, u["1"]); s.wire([150, r.left[1]], r.left);
    if (named) s.word(`CH${n}_IN`, 152, r.left[1] - 1, OWN.name, 3.6);
    s.wire([150, u["2"][1]], u["2"]);
    if (named) s.word(`CH${n}_EN`, 152, u["2"][1] - 1, OWN.name, 3.6);
    const on = copy.capPin ?? "3", free = on === "3" ? "4" : "3", c = s.resistor(copy.cap, 230, u[on][1]);
    s.wire(c.right, u[on]); s.wire([190, c.left[1]], c.left); s.word("GND", 172, c.left[1] - 1, OWN.name, 3.6);
    s.wire([150, u[free][1]], u[free]);
    if (named) s.word(`CH${n}_OUT`, 152, u[free][1] - 1, OWN.name, 3.6);
  });
  return s.page;
};
const copyOf = (channel, by = 0, more = {}) => ({ channel, chip: `U${channel + by}`, series: `R${channel + by}`, cap: `C${channel + by}`, ...more });

test("案例 76 同一組電路畫了幾份、比對版用自己的位號又整頁重畫：依每支腳接的線認出是同一顆，每一份都逐腳比對", () => {
  // Owner 2026-12-03: 「同一組相同的電路…唯獨他的location不同就會第一組的有被抓到，但是第二組以後的都沒有抓到」. Parts were compared
  // only where both drawings print the same Ref Des: a part numbered another way was compared with nothing.
  const k = netlist();
  const base = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2), copyOf(3)]), 5, ROLES);
  // Every part renumbered (+20), the copies in the opposite order down the sheet.
  const relaid = more => k.readCircuitPageNetlist(channels([1, 2, 3].map(n => copyOf(n, 20, { slot: 3 - n, ...(more?.[n] ?? {}) }))), 5, ROLES);
  const same = relaid();
  assert.equal(k.compareCircuitNetlists([base], [same]).compared, 0, "numbered another way, nothing is compared by Ref Des alone");
  const pairs = k.matchCircuitPartsByLines([base], [same]);
  assert.deepEqual(plain(pairs.map(pair => `${pair.base}>${pair.work}`)), ["C1>C21", "C2>C22", "C3>C23", "R1>R21", "R2>R22", "R3>R23", "U1>U21", "U2>U22", "U3>U23"]);
  const called = k.renumberCircuitNetlist(same, new Map(pairs.map(pair => [pair.work, pair.base])));
  assert.deepEqual(plain(called.pins.filter(pin => pin.ref === "C2").map(pin => pin.own)), ["C22", "C22"], "the number the drawing prints is kept");
  const compared = k.compareCircuitNetlists([base], [called]);
  assert.equal(compared.compared, base.pins.length);
  assert.deepEqual(plain(compared.differences), []);
  assert.deepEqual(plain(k.findCircuitDuplicateParts([called])), [], "duplicates go by the numbers printed");
  // The capacitor of the second and third copy on pin 4 instead of pin 3: still those capacitors, and the pin is listed.
  const wrong = relaid({ 2: { capPin: "4" }, 3: { capPin: "4" } }), again = k.matchCircuitPartsByLines([base], [wrong]);
  assert.equal(again.length, 9, plain(again.map(pair => `${pair.base}>${pair.work}`)).join(" "));
  const differences = k.compareCircuitNetlists([base], [k.renumberCircuitNetlist(wrong, new Map(again.map(pair => [pair.work, pair.base])))]).differences;
  assert.deepEqual(plain([...new Set(differences.map(entry => entry.ref))].sort()), ["C2", "C3"], "the difference of every copy, not only the first");
  // Nothing to tell the copies apart (no line names): no part is taken for another.
  const blind = more => k.readCircuitPageNetlist(channels([1, 2, 3].map(n => copyOf(n, more, { named: false }))), 5, ROLES);
  assert.deepEqual(plain(k.matchCircuitPartsByLines([blind(0)], [blind(20)])), []);
  // A part the checked drawing adds on a line of its own is nobody's renumbered part.
  const extra = channels([copyOf(1), copyOf(2)]), added = sheet();
  added.page.segments.push(...channels([copyOf(1), copyOf(2, 20)]).segments); added.page.texts.push(...channels([copyOf(1), copyOf(2, 20)]).texts);
  const lone = added.resistor("R90", 600, 100); added.wire([560, 100], lone.left); added.wire(lone.right, [660, 100]); added.word("SPARE_A", 562, 99, OWN.name, 3.6); added.word("SPARE_B", 640, 99, OWN.name, 3.6);
  const found = k.matchCircuitPartsByLines([k.readCircuitPageNetlist(extra, 5, ROLES)], [k.readCircuitPageNetlist(added.page, 5, ROLES)]);
  assert.deepEqual(plain(found.map(pair => pair.work).sort()), ["C22", "R22", "U22"]);
});

test("案例 77 位號在同一個位置被改掉、或零件挪了一格又改號：是同一顆零件；兩個位號互換、換成別種零件、另一版也有這個位號都不算", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const read = copies => k.readCircuitPageNetlist(channels(copies, { pitch: 12 }), 6, ROLES);
  const base = read([copyOf(1), copyOf(2)]);
  /** The label over a part, as the word comparison hands it over (a share of the page). */
  const label = (str, netlist, ref) => { const pins = netlist.pins.filter(pin => (pin.own ?? pin.ref) === ref), x = Math.min(...pins.map(pin => pin.box.x)), y = Math.min(...pins.map(pin => pin.box.y)); return { str, x: x + 0.008, y: y - 0.004, width: 0.012, height: 0.007 }; };
  const rewritten = (work, from, to) => ({ kind: "changed", before: label(from, base, from), after: label(to, work, to) });
  // In place: the second copy's resistor and capacitor carry other numbers.
  const work = read([copyOf(1), { channel: 2, chip: "U2", series: "R22", cap: "C22" }]);
  const placed = local.findCircuitRenumberedParts({ base, work }, [rewritten(work, "R2", "R22"), rewritten(work, "C2", "C22")]);
  assert.deepEqual(plain(placed), [{ base: "R2", work: "R22" }, { base: "C2", work: "C22" }]);
  // Not when the checked drawing has an R2 of its own elsewhere, nor when the reference has an R22.
  const taken = read([{ channel: 1, chip: "U1", series: "R2", cap: "C1" }, { channel: 2, chip: "U2", series: "R22", cap: "C2" }]);
  assert.deepEqual(plain(local.findCircuitRenumberedParts({ base, work: taken }, [rewritten(taken, "R2", "R22")])), [], "R2 still names a part of the checked drawing");
  // Not another kind of part in its place.
  const other = read([copyOf(1), { channel: 2, chip: "U2", series: "L22", cap: "C2" }]);
  assert.deepEqual(plain(local.findCircuitRenumberedParts({ base, work: other }, [rewritten(other, "R2", "L22")])), []);
  // Moved to the next pin's row (2 % of the page) and renumbered: the nearest part of its kind that only this drawing has.
  const moved = read([copyOf(1), { channel: 2, chip: "U2", series: "R2", cap: "C22", capPin: "4" }]);
  assert.deepEqual(plain(local.findCircuitNearbyRenumberedParts({ base, work: moved })), [{ base: "C2", work: "C22" }]);
  assert.deepEqual(plain(local.findCircuitNearbyRenumberedParts({ base, work: base })), []);
  // The words of the checked drawing, for giving values and not-fitted marks to parts: called by the reference's numbers.
  assert.deepEqual(plain(local.renumberCircuitTexts([{ str: "R22" }, { str: "U22A" }, { str: "R220" }, { str: "10KOhm" }], [{ base: "R2", work: "R22" }, { base: "U2", work: "U22" }]).map(item => item.str)), ["R2", "U2A", "R220", "10KOhm"]);
});

test("案例 78 改號零件的項目寫出兩個位號；依接線或位置認出的改號只列一項「位號改了」，不再列成兩顆各只有一版有的零件", () => {
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = loader()("src/components/circuit-changes/circuitCheckRules.ts");
  const base = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2)]), 7, ROLES);
  const printed = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2, 20, { capPin: "4" })]), 7, ROLES);
  const pairs = k.matchCircuitPartsByLines([base], [printed]);
  const work = k.renumberCircuitNetlist(printed, new Map(pairs.map(pair => [pair.work, pair.base])));
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 7, work: 7 }, netlists: { base, work },
    renumbered: pairs.map(pair => ({ ...pair, by: "lines" })), pins: k.compareCircuitNetlists([base], [work]) };
  // The capacitor's end went from U2 pin 3 to pin 4: a finding naming both Ref Des (2026-12-17; its ends 1 and 2 have no order).
  const titles = plain(local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.map(item => item.title));
  const end = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings.find(item => /^C2（比對版C22） 有一端接到別條線/.test(item.title));
  assert.ok(end, titles.join(" | "));
  assert.equal(rules.circuitFindingRule(end), "C2");
  assert.equal(rules.circuitFindingSeverity(end, { source: "local" }), "critical");
  // A renumbered part whose pins are still judged (an inductor in the capacitor's place): its finding names both Ref Des.
  const inductorBase = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2, 0, { cap: "L2" })]), 7, ROLES);
  const inductorPrinted = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2, 20, { capPin: "4", cap: "L22" })]), 7, ROLES);
  const inductorPairs = k.matchCircuitPartsByLines([inductorBase], [inductorPrinted]);
  const inductorWork = k.renumberCircuitNetlist(inductorPrinted, new Map(inductorPairs.map(pair => [pair.work, pair.base])));
  const inductorDiff = { ...diff, netlists: { base: inductorBase, work: inductorWork }, renumbered: inductorPairs.map(pair => ({ ...pair, by: "lines" })), pins: k.compareCircuitNetlists([inductorBase], [inductorWork]) };
  const inductorTitles = plain(local.summarizeCircuitLocalDiff(inductorDiff, null, 40, null).findings.map(item => item.title));
  assert.ok(inductorTitles.some(title => /^L2（比對版L22） (?:第 2 腳|有一端)接的地方不一樣/.test(title)), inductorTitles.join(" | "));
  const wired = local.summarizeCircuitLocalDiff(inductorDiff, null, 40, null).findings.find(item => item.title.startsWith("L2（比對版L22）"));
  assert.equal(rules.circuitFindingRule(wired), "C2");
  assert.equal(rules.circuitFindingSeverity(wired, { source: "local" }), "critical");
  assert.match(wired.workingEvidence, /比對版把 L2 編成 L22/);
  // Two parts 「only one drawing has」 that are one renumbered part: said once.
  const finding = title => ({ category: "label-name", priority: "high", certainty: "suspected", title, location: "", officialEvidence: "", workingEvidence: "", suggestion: "", officialBox: null, workingBox: null });
  const merged = local.nameCircuitRenumberedFindings(diff, [finding("本頁只在基準版讀到的零件編號：R2"), finding("本頁只在比對版讀到的零件編號：R22"), finding("本頁只在比對版讀到的零件編號：R90"), finding("位號改了：U2 → U22")]);
  // … and a renumbered part the words said nothing about (C2 → C22) is listed too: every renumbered part once.
  assert.deepEqual(plain(merged.map(item => item.title)), ["位號改了：R2 → R22", "本頁只在比對版讀到的零件編號：R90", "位號改了：U2 → U22", "位號改了：C2 → C22"]);
  assert.equal(rules.circuitFindingSeverity(merged[0], { source: "local" }), "critical");
  // A page with no renumbered part comes back as it was.
  const plainDiff = { ...diff, netlists: { base, work: base }, renumbered: undefined, pins: k.compareCircuitNetlists([base], [base]) };
  assert.deepEqual(plain(local.summarizeCircuitLocalDiff(plainDiff, null, 40, null).findings.filter(item => /比對版[A-Z]/.test(item.title))), []);
});

test("案例 79 比對版把位號整串往後挪（基準版的 R1、R2、R3 印成 R2、R3、R4）：同一個位號在兩版是不同的零件，依接的線對回去；對不回去的列「位號對不上」", () => {
  // Two revisions of the user's own riser board (2026-12-03): compared by number alone, every part of the chain was
  // compared with its neighbour (25 pins 「joined elsewhere」 on one sheet, none of them real, and a 102 kΩ → 0 Ω that was
  // two different resistors).
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts"), rules = loader()("src/components/circuit-changes/circuitCheckRules.ts");
  const base = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2), copyOf(3)]), 8, ROLES);
  // The resistors shifted by one (R1 → R2, R2 → R3, R3 → R4); chips and capacitors keep their numbers.
  const shifted = k.readCircuitPageNetlist(channels([1, 2, 3].map(n => ({ channel: n, chip: `U${n}`, series: `R${n + 1}`, cap: `C${n}` }))), 8, ROLES);
  const byNumber = k.compareCircuitNetlists([base], [shifted]);
  assert.ok(byNumber.differences.some(entry => entry.ref === "R2"), "by number alone R2 is compared with another resistor");
  const pairs = k.matchCircuitPartsByLines([base], [shifted]);
  assert.deepEqual(plain(pairs.map(pair => `${pair.base}>${pair.work}`)), ["R1>R2", "R2>R3", "R3>R4"]);
  const work = k.renumberCircuitNetlist(shifted, new Map(pairs.map(pair => [pair.work, pair.base])));
  assert.deepEqual(plain([...new Set(work.pins.filter(pin => pin.own).map(pin => `${pin.own}>${pin.ref}`))].sort()), ["R2>R1", "R3>R2", "R4>R3"], "called by the reference's numbers in one pass");
  const compared = k.compareCircuitNetlists([base], [work]);
  assert.equal(compared.compared, base.pins.length);
  assert.deepEqual(plain(compared.differences), []);
  // The same drawing compared with itself tells nothing to renumber, whatever its numbers.
  assert.deepEqual(plain(k.matchCircuitPartsByLines([base], [base])), []);
  // A part whose number another part now goes by, and that matches nothing itself: a number nobody prints, and said.
  const odd = channels([{ channel: 1, chip: "U1", series: "R2", cap: "C1" }, { channel: 2, chip: "U2", series: "R9", cap: "C2", named: false }]);
  const twoBase = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2)]), 8, ROLES), twoWork = k.readCircuitPageNetlist(odd, 8, ROLES);
  const called = k.renumberCircuitNetlist(twoWork, new Map([["R2", "R1"]]));
  assert.deepEqual(plain([...new Set(called.pins.map(pin => pin.ref))].filter(ref => /^R/.test(ref)).sort()), ["R1", "R9"]);
  const clash = k.renumberCircuitNetlist(k.readCircuitPageNetlist(channels([{ channel: 1, chip: "U1", series: "R2", cap: "C1" }, { channel: 2, chip: "U2", series: "R1", cap: "C2", named: false }]), 8, ROLES), new Map([["R2", "R1"]]));
  const spare = [...new Set(clash.pins.filter(pin => pin.own === "R1").map(pin => pin.ref))];
  assert.equal(spare.length, 1);
  assert.ok(k.isCircuitPlaceholderRef(spare[0]), "the checked drawing's own R1 no longer shares the number R1");
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 8, work: 8 }, netlists: { base: twoBase, work: clash }, renumbered: [{ base: "R1", work: "R2", by: "lines" }], pins: k.compareCircuitNetlists([twoBase], [clash]) };
  const findings = local.summarizeCircuitLocalDiff(diff, null, 40, null).findings, titles = plain(findings.map(item => item.title));
  assert.ok(titles.includes("位號改了：R1 → R2"), titles.join(" | "));
  assert.ok(titles.includes("位號對不上：基準版的 R2 在比對版對不到同一顆零件"), titles.join(" | "));
  assert.ok(titles.includes("位號對不上：比對版的 R1 在基準版對不到同一顆零件"), titles.join(" | "));
  assert.ok(!titles.some(title => /9\d{5}/.test(title)), "the number nobody prints never shows");
  assert.equal(rules.circuitFindingSeverity(findings.find(item => item.title.startsWith("位號對不上：")), { source: "local" }), "judge");
});

test("案例 80 電阻值和誤差黏在一起寫（100KOHM1%）：是電阻值，和 100KOhm 是同一個值", () => {
  const local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  assert.equal(local.circuitLabelKey("100KOHM1%"), "R:100000");
  assert.equal(local.circuitLabelKey("100KOHM1%"), local.circuitLabelKey("100KOhm"));
  assert.equal(local.circuitLabelKey("4.7kOHM_5%"), "R:4700");
  assert.equal(local.circuitLabelKey("0Ohm"), "R:0");
  assert.equal(local.circuitLabelKey("1%"), "1%", "a tolerance alone is no value");
  assert.equal(local.circuitLabelKey("50OHM_NETCLASS2"), "50OHM_NETCLASS2", "a net class name is no resistor value");
});

test("案例 81 沒有重畫的頁，位號整串往後挪：同一個位置的零件是同一顆（接法完全相同的幾顆電容，靠接線分不出來，靠位置）", () => {
  // Four copies of one circuit on a sheet of the user's riser board: the decoupling capacitors of all four are joined
  // alike, and by their lines alone the first copy's were paired with the fourth's (seen on the page picture, 2026-12-03).
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const read = copies => k.readCircuitPageNetlist(channels(copies, { pitch: 12 }), 9, ROLES);
  const base = read([copyOf(1), copyOf(2)]);
  const work = read([{ channel: 1, chip: "U1", series: "R2", cap: "C1" }, { channel: 2, chip: "U2", series: "R3", cap: "C2" }]);
  const label = (str, netlist, ref) => { const pins = netlist.pins.filter(pin => pin.ref === ref), x = Math.min(...pins.map(pin => pin.box.x)), y = Math.min(...pins.map(pin => pin.box.y)); return { str, x: x + 0.008, y: y - 0.004, width: 0.012, height: 0.007 }; };
  const changes = [{ kind: "changed", before: label("R1", base, "R1"), after: label("R2", work, "R2") }, { kind: "changed", before: label("R2", base, "R2"), after: label("R3", work, "R3") }];
  assert.deepEqual(plain(local.findCircuitRenumberedParts({ base, work }, changes)), [], "a number the other drawing prints too is left to the caller");
  const shifted = local.findCircuitRenumberedParts({ base, work }, changes, true);
  assert.deepEqual(plain(shifted), [{ base: "R1", work: "R2" }, { base: "R2", work: "R3" }]);
  const called = k.renumberCircuitNetlist(work, new Map(shifted.map(pair => [pair.work, pair.base])));
  assert.ok(k.circuitRenumberingCost(base, called) < k.circuitRenumberingCost(base, work), "called so, the sheet is explained better");
  assert.deepEqual(plain(k.compareCircuitNetlists([base], [called]).differences), []);
});

test("案例 82 兩欄密集的電阻中間夾兩個單腳測試點（列距 3.6 pt、字高 3.2 pt，每顆旁邊有位號、NI、數值）：位號照和自己腳號同一行配，不會配到隔壁欄或上下列", () => {
  // A reference board (2026-12-04): the right column's numbers are printed left of their resistors, over the pin-2
  // end of the left column, touching that row's outline; nearest-first gave three of them to the left column, and the left
  // column's numbers, the test points' and the right column's moved one place each. Every number sits on the text line of
  // its own part's pin numbers; the row it touches has its pin numbers a line higher.
  const k = netlist(), s = sheet(), size = 3.2;
  const at = (str, centreX, centreY) => s.word(str, centreX - str.length * size * 0.3, centreY + size / 2, OWN.text, size);
  const resistor = (x, y, id) => {
    s.line(x + 3, y - 1.1, x + 15, y - 1.1, OWN.body, 0.36, id); s.line(x + 15, y - 1.1, x + 15, y + 1.1, OWN.body, 0.36, id);
    s.line(x + 15, y + 1.1, x + 3, y + 1.1, OWN.body, 0.36, id); s.line(x + 3, y + 1.1, x + 3, y - 1.1, OWN.body, 0.36, id);
    s.line(x, y, x + 3, y, OWN.pin); s.line(x + 15, y, x + 18, y, OWN.pin);
    at("1", x + 0.2, y - 2.5); at("2", x + 17.9, y - 2.5);
  };
  const left = [[127.8, "R4501"], [138.6, "R4502"], [160.2, "R3"], [171.0, "R13"], [192.6, "R5"], [203.4, "R15"]];
  const right = [[135.0, "R4511"], [142.2, "R4512"], [167.4, "R6"], [174.6, "R46"], [199.8, "R7"], [207.0, "R9"]];
  const points = [[181.8, "TP301"], [185.4, "TP302"]];
  left.forEach(([y, ref], index) => {
    resistor(320, y, 9700 + index);
    s.word("NI", 302.2, y - 2.5 + size / 2, OWN.text, size); s.word(ref, 308.2, y - 2.5 + size / 2, OWN.text, size);
    s.word("100KOHM 1%", 339.8, y - 2.5 + size / 2, OWN.text, size);       // its value, printed over the right column
  });
  right.forEach(([y, ref], index) => {
    resistor(343, y, 9720 + index);
    // The upper of each pair on its pin numbers' line, the lower one a little lower, both left of the resistor.
    const upper = index % 2 === 0, line = y - 2.5 + (upper ? 0 : 1.1);
    s.word("NI", upper ? 322.3 : 327.3, line + size / 2, OWN.text, size); s.word(ref, upper ? 328 : 332.6, line + size / 2, OWN.text, size);
    s.word("100KOHM1%", 362.5, y - 2.5 + size / 2, OWN.text, size);
  });
  points.forEach(([y, ref], index) => {
    const id = 9740 + index;
    s.line(327.2, y - 1.4, 330.4, y - 1.4, OWN.body, 0.36, id); s.line(330.4, y - 1.4, 330.4, y + 1.4, OWN.body, 0.36, id);
    s.line(330.4, y + 1.4, 327.2, y + 1.4, OWN.body, 0.36, id); s.line(327.2, y + 1.4, 327.2, y - 1.4, OWN.body, 0.36, id);
    s.line(323.6, y, 327.2, y, OWN.pin);
    at("1", 323.8, y - 2.5); s.word(ref, 313.2, y - 2.5 + size / 2, OWN.text, size); at("TPD30T", 337.6, y - 2.5);
  });
  const read = k.readCircuitPageNetlist(s.page, 34, ROLES);
  const placed = plain(read.drawn.map(part => `${part.ref}@${((part.box.x + part.box.width / 2) * 842).toFixed(0)},${((part.box.y + part.box.height / 2) * 595).toFixed(0)}`).sort());
  const want = [...left.map(([y, ref]) => [ref, 329, y]), ...right.map(([y, ref]) => [ref, 352, y]), ...points.map(([y, ref]) => [ref, 327, y])];
  for (const [ref, x, y] of want) {
    const part = read.drawn.find(item => item.ref === ref);
    assert.ok(part && Math.abs((part.box.x + part.box.width / 2) * 842 - x) < 4 && Math.abs((part.box.y + part.box.height / 2) * 595 - y) < 1.8, `${ref} names the part at ${x},${y}: ${placed.join(" ")}`);
  }
  assert.equal(read.stats.refWords, read.stats.refsRead, `every number went to a part: ${JSON.stringify(read.stats)}`);
});

test("案例 83 腳旁邊沒印腳號的三腳零件（電晶體），兩版都畫在同一個地方、同一個位號：不是「只有一版有的零件」，不會自己配自己變成「位號改了：Q7 → Q7」", () => {
  // 2026-12-24: on a real 56-page schematic every page holding a transistor drawn without pin numbers got a red
  // 「位號改了：Q7 → Q7」 as soon as anything else on the page changed (123 such lines over 39 changed pages).
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const draw = () => {
    const s = sheet();
    const u = s.chip("U1", 300, 100, ["1", "2", "3"]);
    const r = s.resistor("R5", 200, u["1"][1]);
    s.wire(r.right, u["1"]); s.wire(r.left, [150, u["1"][1]]); s.word("QA_IN_A", 152, u["1"][1] - 1, OWN.name, 3.6);
    s.wire([240, u["2"][1]], u["2"]); s.word("QA_IN_B", 242, u["2"][1] - 1, OWN.name, 3.6);
    s.wire([240, u["3"][1]], u["3"]); s.word("QA_IN_C", 242, u["3"][1] - 1, OWN.name, 3.6);
    // The transistor: three pins, no number printed beside any of them.
    const q = s.chip("Q7", 300, 300, ["1", "2", "3"], { numbered: false });
    s.wire([240, q["1"][1]], q["1"]); s.word("QA_GATE", 242, q["1"][1] - 1, OWN.name, 3.6);
    return s.page;
  };
  const base = k.readCircuitPageNetlist(draw(), 9, ROLES), work = k.readCircuitPageNetlist(draw(), 9, ROLES);
  assert.ok(base.drawn.some(part => part.ref === "Q7"), "the transistor is a part the page draws");
  assert.deepEqual(pinsOf(base, "Q7"), [], "none of its pins has a number, so none is read as a pin");
  assert.deepEqual(plain(local.findCircuitNearbyRenumberedParts({ base, work })), [], "a part both drawings draw under one number is not renumbered");
});

test("案例 84 有改號零件、項目又超過 40 筆的頁：清單重新切過以後，「另外還有幾筆」的數字跟著改，報告存得進去（之前整頁變成比對失敗）", () => {
  // 2026-12-24: 4 of 8 pages of two real revisions of a board ended as 「比對失敗：結果少了該有的內容，所以沒有存進系統」.
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts"), review = loader()("src/components/circuit-changes/circuitPdfAiReview.ts");
  const base = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2)]), 7, ROLES);
  const printed = k.readCircuitPageNetlist(channels([copyOf(1), copyOf(2, 20)]), 7, ROLES);
  const pairs = k.matchCircuitPartsByLines([base], [printed]);
  assert.equal(pairs.length, 3, "the second copy's chip, resistor and capacitor are numbered another way");
  const work = k.renumberCircuitNetlist(printed, new Map(pairs.map(pair => [pair.work, pair.base])));
  const word = (str, index) => ({ str, x: 0.02 + (index % 10) * 0.09, y: 0.62 + Math.floor(index / 10) * 0.05, width: 0.05, height: 0.012 });
  for (const count of [10, 39, 45]) {
    const textChanges = Array.from({ length: count }, (_, index) => ({ kind: "changed", before: word(`QA_OLD_${index}`, index), after: word(`QA_NEW_${index}`, index) }));
    const diff = { textComparable: true, graphicsComparable: true, sizeChanged: false, textChanges, regions: [], pages: { base: 7, work: 7 }, netlists: { base, work },
      renumbered: pairs.map(pair => ({ ...pair, by: "lines" })), pins: k.compareCircuitNetlists([base], [work]) };
    const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
    assert.equal(summary.omitted, summary.additionalFindings.length, `${count} words changed: the count past the summary is the list past the summary`);
    assert.equal(summary.findings.length + summary.additionalFindings.length >= count + 3, true, "every changed word and every renumbered part is listed");
    const report = review.buildCircuitLocalReport({ official: { id: "official", name: "official.pdf", page: 7 }, working: { id: "working", name: "working.pdf", page: 7 }, userName: "RD", diff });
    assert.equal(report.findings.length + (report.additionalLocalFindings?.length ?? 0), summary.findings.length + summary.additionalFindings.length, "the stored report holds every finding");
  }
});

/** A box part with no Ref Des word: pins on its left side, each number printed on top of its pin. */
const bare = (s, id, x, y, numbers, { pitch = 7.2, width = 40 } = {}) => {
  const height = numbers.length * pitch + 6, ends = {};
  s.line(x, y, x + width, y, OWN.body, 0.36, id); s.line(x + width, y, x + width, y + height, OWN.body, 0.36, id);
  s.line(x + width, y + height, x, y + height, OWN.body, 0.36, id); s.line(x, y + height, x, y, OWN.body, 0.36, id);
  numbers.forEach((number, index) => { const py = y + 4 + index * pitch; s.line(x, py, x - 14, py, OWN.pin); if (number) s.word(number, x - 9, py - 0.8, OWN.text, 3.5); ends[number || index] = [x - 14, py]; });
  return { ends, top: y, bottom: y + height, left: x, right: x + width };
};

test("案例 85 連接器的固定腳、電源腳印的是字加數字（MNT1、MNT2；PWR1_1、PWR1_2）：那是它自己的腳號，不是零件編號、也不是線名", () => {
  // 2026-12-24, a real 56-page schematic checked against its own netlist: 2,091 of 7,619 pins had no number. The words on
  // the mounting pins were shaped like a Ref Des, so they were no pin number, and one of them named the connector: eight
  // connectors on one page "all numbered" by the same word, listed in red as one number on several parts when the
  // drawing was compared with itself. The words on a board connector's power pins were read as line names.
  const k = netlist(), s = sheet();
  const j = s.chip("J9", 300, 100, ["1", "2", "3", "4", "MNT1", "MNT2"]);
  const r = s.resistor("R5", 200, j["1"][1]);
  s.wire(r.right, j["1"]);
  s.wire([240, j.MNT1[1]], j.MNT1); s.word("QA_SHIELD", 242, j.MNT1[1] - 1, OWN.name, 3.6);
  const p = s.chip("J10", 300, 300, ["PWR1_1", "PWR1_2", "PWR2_1", "PWR2_2"]);
  s.wire([240, p.PWR1_1[1]], p.PWR1_1); s.word("QA_12V_A", 242, p.PWR1_1[1] - 1, OWN.name, 3.6);
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  assert.deepEqual(pinsOf(read, "J9"), ["1", "2", "3", "4", "MNT1", "MNT2"], "the mounting pins are pins of the connector, numbered by their words");
  assert.deepEqual(pinsOf(read, "MNT1"), [], "no part is called by a pin's word");
  assert.deepEqual(namesOf(read, "J9.MNT1"), ["QA_SHIELD"]);
  assert.deepEqual(pinsOf(read, "J10"), ["PWR1_1", "PWR1_2", "PWR2_1", "PWR2_2"], "the power pins are numbered by their words");
  assert.deepEqual(namesOf(read, "J10.PWR1_1"), ["QA_12V_A"], "and the word on a pin is not the name of its line");
  assert.deepEqual(plain(k.findCircuitDuplicateParts([read])), [], "nothing is one number on several parts");
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
});

test("案例 86 電源連接器的接點用「區塊-位置」編號（X-K3_1、X-K3_2、Y-K8、Y-K9）：一串同樣開頭的字各壓在一支腳上，就是腳號", () => {
  // 2026-12-24, the user's own board: 172 of the 230 pins of one sheet were contacts numbered this way, none was read.
  const k = netlist(), s = sheet();
  const j = s.chip("J9", 300, 100, ["X-K3_1", "X-K3_2", "X-K3_3", "Y-K8", "Y-K9", "1"], { pitch: 6 });
  s.wire([200, j["X-K3_2"][1]], j["X-K3_2"]); s.word("QA_54V", 204, j["X-K3_2"][1] - 1, OWN.name, 3.6);
  // A word of a series standing alone on a part is nobody's pin number: a note over one pin of a chip.
  const u = s.chip("U4", 300, 300, ["1", "2", ""]);
  s.word("Z-K1", 291, 300 + 4 + 2 * 7.2 - 0.8, OWN.text, 3.5);
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  assert.deepEqual(pinsOf(read, "J9"), ["1", "X-K3_1", "X-K3_2", "X-K3_3", "Y-K8", "Y-K9"]);
  assert.deepEqual(namesOf(read, "J9.X-K3_2"), ["QA_54V"]);
  assert.deepEqual(pinsOf(read, "U4"), ["1", "2"], "one word of a kind on a part is not a series");
  assert.ok(u);
});

test("案例 87 圖上有幾個大字標題長得像零件編號（BAY0～BAY4）：真正的零件編號小很多，照樣讀得到", () => {
  // 2026-12-24: five slot names in a legend at 7.6 pt beside three connector numbers at 3.2 pt made 7.6 pt "the usual size
  // of a Ref Des"; the three numbers were dropped as too small and none of the sheet's 320 pins was read, without a word.
  const k = netlist(), s = sheet();
  const parts = ["U1", "U2", "U3"].map((ref, index) => s.chip(ref, 300, 100 + index * 80, ["1", "2", "3"]));
  [60, 110, 160, 210, 260].forEach((x, index) => s.word(`BAY${index}`, x, 40, "#008000", 10));
  s.wire([240, parts[0]["1"][1]], parts[0]["1"]); s.word("QA_IN_A", 242, parts[0]["1"][1] - 1, OWN.name, 3.6);
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  for (const ref of ["U1", "U2", "U3"]) assert.deepEqual(pinsOf(read, ref), ["1", "2", "3"], `${ref} is read`);
  assert.equal(read.stats.unnamedParts, 0);
});

test("案例 88 雙電晶體的外框裡，貼著上緣印一個腳位名稱（E2）；零件自己的編號印在外框外面：零件叫自己的編號", () => {
  // 2026-12-24: the pin name, 3.2 pt high with its middle 0.83 pt under the top edge, was not "inside" the part, touched
  // it and named it; the part's own number, 2 pt above, was left over. Four pages each had a part called by that pin name,
  // listed in red as one number on four parts.
  const k = netlist(), s = sheet();
  const q = s.chip("Q7", 300, 100, ["1", "2", "3", "4", "5", "6"]);
  s.word("E2", 325, 100 + 0.83 + 1.62, "#0000cc", 3.24);
  s.wire([240, q["1"][1]], q["1"]); s.word("QA_GATE", 242, q["1"][1] - 1, OWN.name, 3.6);
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  assert.deepEqual(pinsOf(read, "Q7"), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(pinsOf(read, "E2"), [], "the pin name names no part");
});

test("案例 89 電晶體的腳印的是 G、D、S，二極體印 A、K：那就是腳號；不成組的字母不算；另一版印 1、2、3 時不列紅色", () => {
  // 2026-12-24: 110 pins of 38 transistors and diodes of a real schematic had letters for numbers and were not compared.
  const k = netlist(), local = loader()("src/components/circuit-changes/circuitPdfLocalDiff.ts");
  const draw = lettered => {
    const s = sheet();
    const q = s.chip("Q7", 300, 100, lettered ? ["G", "D", "S"] : ["1", "2", "3"]);
    s.wire([240, Object.values(q)[0][1]], Object.values(q)[0]); s.word("QA_GATE", 242, Object.values(q)[0][1] - 1, OWN.name, 3.6);
    const d = s.chip("D3", 300, 200, ["A", "K"]);
    s.wire([240, d.K[1]], d.K); s.word("QA_CLAMP", 242, d.K[1] - 1, OWN.name, 3.6);
    s.chip("U4", 300, 300, ["A", "B", "C"]);
    const u = s.chip("U1", 300, 400, ["1", "2", "3"]);
    s.wire([240, u["1"][1]], u["1"]); s.word("QA_IN_A", 242, u["1"][1] - 1, OWN.name, 3.6);
    return k.readCircuitPageNetlist(s.page, 9, ROLES);
  };
  const base = draw(true), work = draw(false);
  assert.deepEqual(pinsOf(base, "Q7"), ["D", "G", "S"]);
  assert.deepEqual(namesOf(base, "Q7.G"), ["QA_GATE"]);
  assert.deepEqual(pinsOf(base, "D3"), ["A", "K"]);
  assert.deepEqual(namesOf(base, "D3.K"), ["QA_CLAMP"]);
  assert.deepEqual(pinsOf(base, "U4"), [], "A, B and C are no transistor's and no diode's pins");
  // One drawing letters the transistor's pins, the other numbers them: nothing to fix is listed for that.
  const diff = { textComparable: true, graphicsComparable: true, textChanges: [], regions: [], sizeChanged: false, pages: { base: 9, work: 9 }, netlists: { base, work }, pins: k.compareCircuitNetlists([base], [work]) };
  const summary = local.summarizeCircuitLocalDiff(diff, null, 40, null);
  assert.deepEqual([...summary.findings, ...summary.additionalFindings].filter(finding => local.circuitNeedsFix?.(finding)).map(finding => finding.title), []);
});

test("案例 90 三支腳的零件，編號印在自己外框裡面的角落：沒有別的編號可拿時，外框裡唯一像編號的字就是它的編號", () => {
  // 2026-12-24: a transistor's number set in the corner of its symbol's outline, beside the circle, was passed over as a
  // pin label, and the transistor had no number (four on one sheet).
  const k = netlist(), s = sheet();
  const q = bare(s, 9001, 300, 100, ["1", "2", "3"]);
  s.word("Q7", 318, 112);
  s.wire([240, q.ends["1"][1]], q.ends["1"]); s.word("QA_GATE", 242, q.ends["1"][1] - 1, OWN.name, 3.6);
  // A part with two such words inside stays without a number: they are pin labels.
  bare(s, 9002, 300, 300, ["1", "2", "3"]);
  s.word("A1", 318, 312, "#0000cc"); s.word("A2", 318, 320, "#0000cc");
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  assert.deepEqual(pinsOf(read, "Q7"), ["1", "2", "3"]);
  assert.deepEqual(namesOf(read, "Q7.1"), ["QA_GATE"]);
  assert.deepEqual(pinsOf(read, "A1"), []);
  assert.equal(read.stats.unnamedParts, 1);
});

test("案例 91 連接器的編號是 J 加一串字母（JQAPORT1）：是零件編號", () => {
  // 2026-12-24: connectors named for what they plug into had no number; a pin's word named them instead.
  const k = netlist(), s = sheet();
  const j = s.chip("JQAPORT1", 300, 100, ["1", "2", "3", "4"]);
  s.wire([240, j["1"][1]], j["1"]); s.word("QA_IN_A", 242, j["1"][1] - 1, OWN.name, 3.6);
  const read = k.readCircuitPageNetlist(s.page, 9, ROLES);
  assert.deepEqual(pinsOf(read, "JQAPORT1"), ["1", "2", "3", "4"]);
  assert.deepEqual(namesOf(read, "JQAPORT1.1"), ["QA_IN_A"]);
});

test("案例 92 文字層在寬字母後面多塞一個空白（零件編號 SWD0 變成「SW D0」、線名 QA_SW_EN 變成「QA_SW _EN」）：以實際畫出來的字為準", async () => {
  // 2026-12-24, the user's own boards: the text layer writes a space wherever the drawing leaves a tenth of the letter
  // height between two letters, and one font's W is followed by just that. Two parts numbered that way had no number, and
  // a line name with a W in it lost everything before the gap.
  globalThis.DOMMatrix ??= class DOMMatrix { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }); } };
  globalThis.Path2D ??= class Path2D {};
  const reader = loader()("src/components/circuit-changes/circuitPdfNetlistReader.ts");
  const runs = [{ x1: 10, y1: 50, text: "SWD0", kern: 0.107 }, { x1: 10, y1: 70, text: "QA NOTE", kern: 0.02 }, { x1: 10, y1: 90, text: "TWOWORDS", kern: 0.3 }];
  assert.equal(reader.circuitWordAsDrawn("SW D0", [10, 50], runs), "SWD0", "the gap after the W is no space");
  assert.equal(reader.circuitWordAsDrawn("QA NOTE", [10, 70], runs), "QA NOTE", "a space the page draws stays");
  assert.equal(reader.circuitWordAsDrawn("TWO WORDS", [10, 90], runs), "TWO WORDS", "two words set apart by a real gap stay two words");
  assert.equal(reader.circuitWordAsDrawn("SW D0", [40, 50], runs), "SW D0", "another string elsewhere is not touched");
  // The whole way, from the page's drawing commands.
  const { OPS } = await import("pdfjs-dist");
  const glyphs = (text, kernAfter) => [...text].flatMap((unicode, index) => [{ unicode, width: 600 }, ...(index < text.length - 1 ? [-(kernAfter[index] ?? 20)] : [])]);
  const page = {
    getViewport: () => ({ width: 200, height: 100, transform: [1, 0, 0, -1, 0, 100] }),
    getOperatorList: async () => ({ fnArray: [OPS.beginText, OPS.setFont, OPS.setTextMatrix, OPS.showSpacedText], argsArray: [[], ["f1", 4], [1, 0, 0, 1, 10, 50], [glyphs("SWD0", { 1: 107 })]] }),
    getTextContent: async () => ({ items: [{ str: "SW D0", transform: [4, 0, 0, 4, 10, 50], width: 11, height: 4 }] }),
  };
  const read = await reader.readCircuitVectorPage({ getPage: async () => page }, 1);
  assert.deepEqual(plain(read.texts.map(text => text.str)), ["SWD0"]);
});

test("案例 93 零件用自己取的名字當編號（J_DEMO_0、FAULT_LED1），型號印在外框左下角：零件拿到編號、腳都比得到，名字和型號都不是線名；讀不到編號的零件會說出來", () => {
  // 2026-12-24, the user's own board: two connectors of 88 pins and four small parts were numbered in words. Without a
  // number none of their pins was compared (184 of the sheet's 230), nothing said so, and the names and types, free words
  // then, named the lines beside them: the type under each connector named the line of the pin next to it, and the two
  // lines were joined by that name.
  const k = netlist();
  const draw = named => {
    const s = sheet(), connectors = [];
    for (const [index, x] of [300, 500].entries()) {
      const j = bare(s, 9001 + index, x, 100, ["1", "2", "3", "4", "5", "6"]);
      if (named) s.word(`J_DEMO_${index}`, x + 12, j.top - 0.6);
      s.word("QA_SLOT_6P", x + 0.4, j.bottom + 4.43);
      // A pin out of the bottom edge, its line running down past the type.
      const px = x + 26;
      s.line(px, j.bottom, px, j.bottom + 14, OWN.pin);
      s.page.texts.push({ str: "7", colour: OWN.text, size: 3.5, rotated: true, x0: px - 4.3, x1: px - 0.8, y0: j.bottom + 5, y1: j.bottom + 7.1 });
      s.wire([px, j.bottom + 14], [px, j.bottom + 60]);
      s.wire([x - 60, j.ends["1"][1]], j.ends["1"]); s.word(`QA_IN_${index}`, x - 58, j.ends["1"][1] - 1, OWN.name, 3.6);
      connectors.push(j);
    }
    const lamp = bare(s, 9010, 300, 400, ["1", "2"]);
    if (named) s.word("FAULT_LED1", 300, lamp.top - 1.6);
    s.wire([240, lamp.ends["1"][1]], lamp.ends["1"]); s.word("QA_LAMP", 242, lamp.ends["1"][1] - 1, OWN.name, 3.6);
    const u = s.chip("U1", 300, 500, ["1", "2", "3"]);
    s.wire([240, u["1"][1]], u["1"]); s.word("QA_IN_A", 242, u["1"][1] - 1, OWN.name, 3.6);
    return k.readCircuitPageNetlist(s.page, 9, ROLES);
  };
  const read = draw(true);
  for (const ref of ["J_DEMO_0", "J_DEMO_1"]) assert.deepEqual(pinsOf(read, ref), ["1", "2", "3", "4", "5", "6", "7"], `${ref} has its number and its pins`);
  assert.deepEqual(pinsOf(read, "FAULT_LED1"), ["1", "2"]);
  assert.deepEqual(namesOf(read, "J_DEMO_0.1"), ["QA_IN_0"]);
  const names = read.names.flatMap(entry => entry.names);
  for (const word of ["J_DEMO_0", "J_DEMO_1", "FAULT_LED1", "QA_SLOT_6P"]) assert.ok(!names.includes(word), `${word} is a part's word, not a line's name`);
  assert.notDeepEqual(lineOf(read, "J_DEMO_0.7"), lineOf(read, "J_DEMO_1.7"), "the two connectors' lines are not joined by the type printed under both");
  assert.equal(read.stats.unnamedParts, 0);
  assert.deepEqual(plain(k.circuitReadingProblems(read)), []);
  // With no name printed over them the parts have no number, and the page says how many pins that leaves out.
  const blind = draw(false);
  assert.deepEqual(pinsOf(blind, "U1"), ["1", "2", "3"]);
  assert.equal(blind.stats.namelessPins, 16);
  assert.deepEqual(plain(k.circuitReadingProblems(blind)), ["16 支腳的零件讀不到編號（共 19 支）"]);
});

test("案例 94 線名印在哪裡要跟著記下來：線名有問題時框的是那個字，不是線上隨便一支腳；接地符號給的名字沒有字可以框", () => {
  // 2026-12-24, owner: 「圈出來的東西也不夠準確」. A line whose name was wrong was boxed at one of its pins, wherever on the
  // sheet that pin was: of the boxes that missed the change in a benchmark of 1,063 single changes, 50 of 54 were these.
  // The reading now says where it found each name of a line, so the name itself is boxed.
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["1", "2", "3"]);
  s.wire([200, u["1"][1]], u["1"]); s.word("QA_CLK", 210, u["1"][1] - 1, OWN.name, 3.6);
  // One line named at two places: the first in reading order is the one kept.
  s.wire([120, u["2"][1]], u["2"]); s.word("QA_DATA", 130, u["2"][1] - 1, OWN.name, 3.6); s.word("QA_DATA", 230, u["2"][1] - 1, OWN.name, 3.6);
  s.wire([240, u["3"][1]], u["3"]); s.wire([240, u["3"][1]], [240, u["3"][1] + 10]); groundAt(s, 240, u["3"][1] + 10, [7.2, 5, 2.8, 0.8]);
  const read = k.readCircuitPageNetlist(s.page, 3, ROLES);
  const placeOf = (key, name) => { const [ref, pin] = key.split("."), net = read.pins.find(item => item.ref === ref && item.pin === pin).net, entry = read.names.find(item => item.net === net); return plain(entry.at?.[entry.names.indexOf(name)] ?? null); };
  const near = (box, x0, baseline, size, letters) => box && Math.abs(box.x - x0 / 842) < 1e-6 && Math.abs(box.y - (baseline - size) / 595) < 1e-6 && Math.abs(box.width - letters * size * 0.6 / 842) < 1e-6 && Math.abs(box.height - size / 595) < 1e-6;
  assert.ok(near(placeOf("U1.1", "QA_CLK"), 210, u["1"][1] - 1, 3.6, 6), JSON.stringify(placeOf("U1.1", "QA_CLK")));
  assert.ok(near(placeOf("U1.2", "QA_DATA"), 130, u["2"][1] - 1, 3.6, 7), "the first of the two places the name is printed at");
  assert.deepEqual(namesOf(read, "U1.3"), ["GND"]);
  assert.equal(placeOf("U1.3", "GND"), null, "a ground symbol's line is called GND by its symbol: no word to box");
  // Drawn at another size the places are the same shares of the page.
  const twice = loader()("src/components/circuit-changes/circuitPdfNetlist.ts").readCircuitPageNetlist(scaled(s.page, 2), 3, ROLES), twiceEntry = twice.names.find(item => item.names.includes("QA_CLK"));
  assert.ok(near(plain(twiceEntry.at[twiceEntry.names.indexOf("QA_CLK")]), 210, u["1"][1] - 1, 3.6, 6), "twice the size, the same place on the page");
});

test("案例 95 線名後面緊接著印要去的頁碼，文字層把兩個黏成一個字（線名長到碰到頁碼）：線名和頁碼各是各的字，線才有名字", async () => {
  // 2026-12-24, two revisions of one of the user's own boards: a line name long enough to reach the sheet number printed
  // behind it came out of the text layer as one string, "name 6". A word with a space in it is no line name, so the line
  // had none in those two revisions only, and pins joined the same way in every revision read as joined to nothing
  // there. The page draws the number as a piece of its own: by a command of its own, or after a gap in the name's.
  globalThis.DOMMatrix ??= class DOMMatrix { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }); } };
  globalThis.Path2D ??= class Path2D {};
  const reader = loader()("src/components/circuit-changes/circuitPdfNetlistReader.ts");
  const { OPS } = await import("pdfjs-dist");
  const glyphs = (text, kernAfter = {}) => [...text].flatMap((unicode, index) => [{ unicode, width: 600 }, ...(index < text.length - 1 ? [-(kernAfter[index] ?? 20)] : [])]);
  // What n letters take along the line at 4 pt: 2.4 a letter and 0.08 between two.
  const wide = n => n * 2.4 + (n - 1) * 0.08;
  const fnArray = [OPS.beginText, OPS.setFont], argsArray = [[], ["f1", 4]];
  const draw = (x, y, list) => { fnArray.push(OPS.setTextMatrix, OPS.showSpacedText); argsArray.push([1, 0, 0, 1, x, y], [list]); };
  // Row 1: the name and the number, each by a command of its own, half a point apart.
  draw(10, 80, glyphs("QA_BUS_SSIF_CLK")); draw(10 + wide(15) + 0.5, 80, glyphs("6"));
  // Row 2: one command for both, a quarter of a letter height left between them.
  draw(10, 70, glyphs("QA_BUS_SSIF_DAT6", { 14: 250 }));
  // Row 3: a note the page itself writes with a space. Row 4: a plain word and a number, two commands.
  draw(10, 60, glyphs("QA_MODE 3"));
  draw(10, 50, glyphs("SLOT")); draw(10 + wide(4) + 0.5, 50, glyphs("3"));
  const item = (str, x, y, width) => ({ str, transform: [4, 0, 0, 4, x, y], width, height: 4 });
  const page = {
    getViewport: () => ({ width: 200, height: 100, transform: [1, 0, 0, -1, 0, 100] }),
    getOperatorList: async () => ({ fnArray, argsArray }),
    getTextContent: async () => ({ items: [item("QA_BUS_SSIF_CLK 6", 10, 80, wide(15) + 0.5 + 2.4), item("QA_BUS_SSIF_DAT 6", 10, 70, wide(15) + 1 + 2.4), item("QA_MODE 3", 10, 60, wide(9)), item("SLOT 3", 10, 50, wide(4) + 0.5 + 2.4)] }),
  };
  const read = await reader.readCircuitVectorPage({ getPage: async () => page }, 1);
  assert.deepEqual(plain(read.texts.map(text => text.str)), ["QA_BUS_SSIF_CLK", "6", "QA_BUS_SSIF_DAT", "6", "QA_MODE 3", "SLOT 3"]);
  // Each where it is drawn.
  const close = (value, wanted) => Math.abs(value - wanted) < 0.01;
  const [clk, afterClk, dat, afterDat] = read.texts;
  assert.ok(close(clk.x0, 10) && close(clk.x1, 10 + wide(15)) && close(afterClk.x0, 10 + wide(15) + 0.5) && close(afterClk.x1, 10 + wide(15) + 0.5 + 2.4), JSON.stringify([clk, afterClk]));
  assert.ok(close(dat.x0, 10) && close(dat.x1, 10 + wide(15)) && close(afterDat.x0, 10 + wide(15) + 1) && close(afterDat.x1, 10 + wide(15) + 1 + 2.4), JSON.stringify([dat, afterDat]));
  // On a sheet: the name alone names its line; with the number in the same word it named nothing.
  const k = netlist();
  const named = glued => {
    const s = sheet(), u = s.chip("U1", 300, 100, ["1"]);
    s.wire([200, u["1"][1]], u["1"]);
    if (glued) s.word("6 QA_BUS_SSIF_CLK", 200 - 11 - 17 * 4.4 * 0.6, u["1"][1] + 1.5, OWN.name);
    else { s.word("QA_BUS_SSIF_CLK", 200 - 11 - 15 * 4.4 * 0.6, u["1"][1] + 1.5, OWN.name); s.word("6", 200 - 11 - 17 * 4.4 * 0.6, u["1"][1] + 1.5, OWN.name); }
    return namesOf(k.readCircuitPageNetlist(s.page, 4, ROLES), "U1.1");
  };
  assert.deepEqual(named(false), ["QA_BUS_SSIF_CLK"]);
  assert.deepEqual(named(true), []);
});

test("案例 96 換頁符號旁的線名印得比隔壁高一點（線穿過字母的下半截）：還是它那條線線尾的名字，不能變成隔兩排那條線的第二個名字", () => {
  // 2026-12-24, five revisions of one of the user's own boards: an off-page name whose line ran through the lower half of
  // its letters (1.1 pt under the middle of the word's box, the box being the font's whole height) was not taken as in
  // line with the end of its own line, 11 pt away. The end of the line two rows down was 0.2 pt nearer and took it: that
  // line had two names, the name's own line none. Seven revisions of another board lost a name the same way.
  const k = netlist(), s = sheet();
  const u = s.chip("U1", 300, 100, ["7", "8", "9", "10"], { pitch: 5 });
  s.wire([226, u["7"][1]], u["7"]); s.wire([226, u["8"][1]], u["8"]); s.wire([221, u["10"][1]], u["10"]);
  const name = (str, endX, baseline) => s.word(str, endX - 11 - str.length * 4.4 * 0.6, baseline, OWN.name);
  name("QA_BUS2_CLK", 226, u["7"][1] + 1.5);   // the usual place: the line through the middle of the box
  name("QA_BUS2_DAT", 226, u["8"][1] + 1.1);   // set 0.4 pt higher against its line
  s.word("QA_LAMP_L", 240, u["10"][1] - 1, OWN.name, 3.6);   // the line two rows down is named along itself
  const read = k.readCircuitPageNetlist(s.page, 3, ROLES);
  assert.deepEqual(namesOf(read, "U1.7"), ["QA_BUS2_CLK"]);
  assert.deepEqual(namesOf(read, "U1.8"), ["QA_BUS2_DAT"], "the name level with the end of its own line");
  assert.deepEqual(namesOf(read, "U1.10"), ["QA_LAMP_L"], "and not a second name of the line two rows down");
});

test("案例 97 線名很長、字尾一路印到電阻位號前面（位號印在線下面、腳的旁邊）：還是這條線的線名，不是電阻自己的字", () => {
  // 2026-12-24, the benchmark on one of the user's own boards: a line's name of 16 letters ended 2.8 pt short of the
  // number of the resistor the line runs into, which is printed under the line beside the resistor's pin. The two words
  // only come near each other end to end, one on the line and one under it; but the line is the resistor's own, so it
  // did not part them, and the name was taken for one of the resistor's words. The line had no name, and the same line
  // called by another line's name in the checked drawing read as joined the same. Two letters shorter it was read.
  const k = netlist(), s = sheet(), roles = { ...ROLES, name: OWN.text };
  const r6 = s.resistor("R6", 170, 150), r5 = s.resistor("R5", 260, 150, { refAt: [252.7, 154] });
  s.wire(r6.right, r5.left);
  s.word("4.7K", 252.7, 159.1);
  const name = "QA_LONG_NAME_ONE";   // ends at 249.9, 2.8 pt before the number
  s.word(name, 249.9 - name.length * 4.4 * 0.6, 148.4);
  const read = k.readCircuitPageNetlist(s.page, 3, roles);
  assert.deepEqual(namesOfPart(read, "R5"), [name]);
  assert.deepEqual(namesOfPart(read, "R6"), [name]);
  assert.ok(read.partWords?.includes("4.7K"), "the value under the number is still the resistor's");
  assert.ok(!read.partWords?.includes(name), "and the line's name is not one of its words");
});
