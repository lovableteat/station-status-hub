import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// 判讀範例 (2026-12-01, owner: 「你找到這些問題要做成範例記錄起來，這樣才能夠進步」): every way a real drawing was read wrong,
// redrawn here small enough to see, so a later rule never brings it back. The real sheets (a CPU module reference printed in
// black only, the user's coloured redraws, two revisions of a riser board) stay off this public repository.
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const netlist = () => loader()("src/components/circuit-changes/circuitPdfNetlist.ts");
const plain = value => JSON.parse(JSON.stringify(value));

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
