import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const { matchCircuitPdfSheets: match } = loader()("src/components/circuit-changes/circuitPdfAlign.ts");

// Claude's independently authored synthetic sheet identity cases. Only a bound title is used as a title.
const S = (title, printedPage, printedTotal, tokens) => ({ title, printedPage, printedTotal, tokens, isIndex: false, titleSource: "field" });
const ddr = c => ["U5","MT40A512M16","R20","C1","C10",`DDR${c}_DQ0`,`DDR${c}_DQ1`,`DDR${c}_DQS0_P`,`DDR${c}_CK_P`,"VDDQ","GND"];
const vtt = c => ["U8","TPS51200",`DDR${c}_VTT`,`DDR${c}_VREF`,"+1V2","GND"];
const sd = c => [`U${c + 1}01`,"DS280",`SD${c}_TX_P`,`SD${c}_RX_P`,`SD${c}_REFCLK`,"+1V8","GND"];
const POWER = ["U31","TPS54331","L3","VIN_12V","+3V3","GND"];
const AUDIO = ["U40","ALC5640","J8","HP_OUT_L","+3V3","GND"];
const USB = ["U15","USB2514","J9","USB_DP","USB_DM","U16","AP2112","+3V3","GND"];
const ETH = ["U22","RTL8211F","J5","ETH_MDI0_P","U16","AP2112","+3V3","GND"];
const CONN = ["J12","FX23-80S","PCIE_TX0_P","I2C_SCL","GND"];
const strip = s => ({ ...s, printedPage: null, printedTotal: null });

function run(base, work) {
  const out = match(structuredClone(base), structuredClone(work));
  assert.equal(out.length, work.length);
  for (const r of out) {
    assert.ok(typeof r.reason === "string" && r.reason.length > 0);
    assert.ok(r.page === null || (Number.isInteger(r.page) && r.page >= 1 && r.page <= base.length));
  }
  const pages = Array.from(out, r => r.page);
  const hit = pages.filter(p => p !== null);
  assert.equal(new Set(hit).size, hit.length);
  return pages;
}

function expectPages(base, work, expected) {
  assert.ok(expected.some(p => p !== null), "fixture must contain a positive control");
  assert.deepEqual(run(base, work), expected, "original order");
  assert.deepEqual(run(base, [...work].reverse()).reverse(), expected, "reversed work");
  assert.deepEqual(run([...base].reverse(), work), expected.map(p => p && base.length + 1 - p), "reversed baseline");
  assert.deepEqual(run(base.map(strip), work.map(strip)), expected, "no printed numbering");
}

test("B2 revision C1, body capacitor C1 and printed numbering cannot override channel and nets", () => {
  const base = [S("DDR4 C1",3,8,[...ddr(1),"REV","B0"]), S("DDR4 C0",4,8,[...ddr(0),"REV","B0"])];
  const work = [S("DDR4 C0",3,8,[...ddr(0),"REV","C1"]), S("DDR4 C1",4,8,[...ddr(1),"REV","C1"])];
  expectPages(base, work, [2,1]);
});
test("B3 a copied C1 heading with C0 nets remains unresolved", () => {
  const base = [S("DDR4 C0",2,3,ddr(0)),S("DDR4 C1",3,3,ddr(1)),S("POWER",1,3,POWER)];
  const work = [S("POWER",1,3,POWER),S("DDR4 C1",3,3,ddr(0)),S("DDR4 C0",2,3,ddr(0))];
  expectPages(base, work, [3,null,1]);
});
test("B4 two groups of sheets reuse identical printed numbers", () => {
  const base = [S("DDR4 C0",1,2,ddr(0)),S("DDR4 PWR C0",2,2,vtt(0)),S("DDR4 C1",1,2,ddr(1)),S("DDR4 PWR C1",2,2,vtt(1))];
  const work = [base[2],base[3],base[0],base[1]];
  expectPages(base, work, [3,4,1,2]);
});
test("B5 a shared channel power sheet split into two is not a single automatic pair", () => {
  const shared = ["U8","TPS51200","DDR0_VTT","DDR1_VTT","DDR0_VREF","DDR1_VREF","+1V2","GND"];
  const base = [S("DDR VTT C0/C1",6,12,shared),S("AUDIO",7,12,AUDIO)];
  const work = [S("DDR VTT C0",6,13,vtt(0)),S("DDR VTT C1",7,13,["U9",...vtt(1).slice(1)]),S("AUDIO",8,13,AUDIO)];
  expectPages(base, work, [null,null,2]);
});
test("C2 two leftover pages with the same numbers and common LDO cannot become a pair", () => {
  const base = [S("POWER",1,3,POWER),S("USB",2,3,USB),S("AUDIO",3,3,AUDIO)];
  const work = [S("AUDIO",1,3,AUDIO),S("ETHERNET",2,3,ETH),S("POWER",3,3,POWER)];
  expectPages(base, work, [3,null,1]);
});
test("G1 removing channel two and adding channel four cannot pair them", () => {
  const base = [0,1,2,3].map(c => S(`SERDES CH${c}`,c+1,4,sd(c)));
  const work = [3,0,4,1].map((c,i) => S(`SERDES CH${c}`,i+1,4,sd(c)));
  expectPages(base, work, [4,1,null,2]);
});
test("G3 renaming CH3 to CH2 while its original unique device survives signals conflicting identity", () => {
  const base = [0,1,2,3].map(c => S(`SERDES CH${c}`,c+1,4,sd(c)));
  const renamed = ["U401",...sd(2).slice(1)];
  const work = [S("SERDES CH1",1,3,sd(1)),S("SERDES CH0",2,3,sd(0)),S("SERDES CH2",3,3,renamed)];
  expectPages(base, work, [2,1,null]);
});
test("F1 duplicate connector sheets cannot be arbitrarily assigned to a physical baseline page", () => {
  const base = [S("CONNECTOR",1,2,CONN),S("POWER",2,2,POWER)];
  const work = [S("POWER",1,3,POWER),S("CONNECTOR",2,3,CONN),S("CONNECTOR",3,3,CONN)];
  // This system maps physical pages, not canonical duplicate classes. Neither copy has a unique counterpart.
  expectPages(base, work, [2,null,null]);
});

test("a copied unique title and printed page cannot overwrite two clear but incompatible circuit identifiers", () => {
  const control = S("MEMORY POWER RAIL",1,9,POWER);
  const base = [control, S("ANALOG IO BLOCK",5,9,["U550","UNIQUE_UART_A"])];
  const work = [control, S("ANALOG IO BLOCK",5,9,["U970","UNIQUE_PWR_B"])];
  expectPages(base, work, [1,null]);
});
