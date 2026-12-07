import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("./rlcPriority.ts", import.meta.url), "utf8").catch(() => "");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const domain = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const record = (id, maker = "Example A", mpn = "R-10K", extra = {}) => ({ id, manufacturer: maker, manufacturerPartNumber: mpn, partNumber: "REAL-1", virtualAlternative: "", refDes: "R1", displayRef: "R1", partUsageStatus: "", sourcingStatus: "Approved", ...extra });
const group = (key, name = "RES 10K 1% 0603 0.1W", records = [record(key)], ref = "R1") => ({ key, name, displayRef: ref, records, primaryRecord: records[0], sectionName: "Board", assemblyName: "Main" });
const qualified = (projectId, spec, candidate, rank = 1) => ({ ...domain.createRlcPriorityRule(projectId, spec, candidate), customerApproval: "approved", avl: "not-required", engineering: "approved", rank });

test("RLC scope is determined by actual references, including PR/PC/PL", () => {
  assert.equal(typeof domain.getRlcKind, "function");
  for (const [ref, expected] of [["R1", "R"], ["PR12", "R"], ["PC3", "C"], ["PL9", "L"], ["R1-R9", "R"], ["U1", null], ["J1", null], ["Q1", null], ["CR1", null], ["R1, U1", null], ["R1-C2", null]]) {
    assert.equal(domain.getRlcKind(group("g", "10K", [record("1", undefined, undefined, { refDes: ref })], ref)), expected, ref);
  }
});

test('board-qualified BOM references keep their actual RLC kind', () => {
  for (const [ref, expected] of [['C354_C0P1', 'C'], ['C2_1VR8_C0P1, C3_C0P2', 'C'], ['PR12_BOARD2', 'R'], ['L1_C0P1-L9_C0P1', 'L'], ['R1_C0P1,U1_C0P1', null], ['C1_C0P1-R2_C0P1', null]]) {
    assert.equal(domain.getRlcKind(group('board', '10K', [record('r', undefined, undefined, { refDes: ref })], ref)), expected, ref);
  }
});

test("LB and PLB inductors keep the same L scope, including board suffixes and ranges", () => {
  for (const ref of ['LB48', 'lb48', 'PLB48_C0P1', 'LB48, L49', 'LB48-LB50', 'LB48~50']) {
    assert.equal(domain.getRlcKind(group('lb', 'CHIP BEAD 33OHM', [record('lb', undefined, undefined, { refDes: ref })], ref)), 'L', ref);
  }
  for (const ref of ['LB48, R49', 'LBL48', 'RB48', 'CB48', 'LB48-C50']) {
    assert.equal(domain.getRlcKind(group('bad', 'CHIP BEAD', [record('bad', undefined, undefined, { refDes: ref })], ref)), null, ref);
  }
});

test("full specs merge references while ratings, packages and unit case remain distinct", () => {
  const groups = domain.buildRlcPriorityGroups([
    group("a"), group("b", "  RES 10K   1% 0603 0.1W  ", [record("b", "Example B", "R-B", { refDes: "R2" })], "R2"),
    group("c", "RES 10K 1% 0402 0.1W"), group("d", "RES 10K 1% 0603 0.25W"), group("e", "RES 10m 0603"), group("f", "RES 10M 0603"),
  ], "project-a", []);
  assert.equal(groups.length, 5);
  assert.deepEqual(groups[0].refs, ["R1", "R2"]);
  assert.equal(groups[0].sourceGroupKeys.length, 2);
  assert.equal(groups[0].manufacturerCount, 2);
  assert.equal(groups[0].candidates.length, 2);
  assert.equal(groups[0].candidates[0].virtualPartNumbers.length, 0, "real number cannot become virtual");
});

test("defaults remain pending despite Approved sourcing; project rules never leak", () => {
  const base = domain.buildRlcPriorityGroups([group("a")], "a", [])[0];
  assert.equal(base.candidates[0].rule.customerApproval, "pending");
  assert.equal(base.candidates[0].eligible, false);
  const rule = qualified("a", base, base.candidates[0]);
  assert.equal(domain.buildRlcPriorityGroups([group("a")], "a", [rule])[0].recommendation.status, "recommended");
  assert.equal(domain.buildRlcPriorityGroups([group("a")], "b", [rule])[0].recommendation.status, "needs-qualification");
  assert.equal(domain.buildRlcPriorityGroups([group("a")], null, [rule])[0].recommendation.status, "unassigned");
});

test("qualification and source restriction gate candidates before ranking", () => {
  const input = group("a", undefined, [record("1"), record("2", "Example B", "R-B")]);
  const base = domain.buildRlcPriorityGroups([input], "p", [])[0];
  const a = qualified("p", base, base.candidates[0], 1);
  const b = qualified("p", base, base.candidates[1], 9);
  a.engineering = "blocked";
  let result = domain.buildRlcPriorityGroups([input], "p", [a, b])[0];
  assert.equal(result.recommendation.candidateKey, b.candidateKey);
  a.engineering = "approved";
  input.records[0].partUsageStatus = "新設計產品不建議使用";
  result = domain.buildRlcPriorityGroups([input], "p", [a, b])[0];
  assert.equal(result.recommendation.candidateKey, b.candidateKey);
  assert.match(result.candidates[0].exclusionReasons.join(" "), /不建議使用/);
  for (const restriction of ["禁用", "ODM 不建議用料", "NRND", "Disqualified", "不建議採用"]) {
    input.records[0].partUsageStatus = restriction;
    assert.equal(domain.buildRlcPriorityGroups([input], "p", [a, b])[0].candidates[0].eligible, false, restriction);
  }
});

test("unranked, fractional and tied priorities cannot produce an arbitrary winner", () => {
  const input = group("a", undefined, [record("1"), record("2", "Example B", "R-B")]);
  const base = domain.buildRlcPriorityGroups([input], "p", [])[0];
  const a = qualified("p", base, base.candidates[0], null);
  const b = qualified("p", base, base.candidates[1], 1.5);
  assert.equal(domain.buildRlcPriorityGroups([input], "p", [a, b])[0].recommendation.status, "needs-ranking");
  a.rank = b.rank = 2;
  assert.equal(domain.buildRlcPriorityGroups([input], "p", [a, b])[0].recommendation.status, "tied");
  b.rank = 3;
  assert.equal(domain.buildRlcPriorityGroups([input], "p", [a, b])[0].recommendation.candidateKey, a.candidateKey);
});

test("candidate identity spans rows/BOMs; missing source candidates remain visible but excluded", () => {
  const base = domain.buildRlcPriorityGroups([group("old", undefined, [record("old")])], "p", [])[0];
  const rule = qualified("p", base, base.candidates[0]);
  const repeated = domain.buildRlcPriorityGroups([group("new", undefined, [record("new", "example a", "r-10k"), record("next", "EXAMPLE A", "R-10K")])], "p", [rule])[0];
  assert.equal(repeated.candidates.length, 1);
  assert.equal(repeated.candidates[0].rule.rank, 1);
  const missing = domain.buildRlcPriorityGroups([group("different", undefined, [record("3", "Example B", "R-B")])], "p", [rule])[0];
  const old = missing.candidates.find(item => item.key === rule.candidateKey);
  assert.equal(old.inCurrentBom, false);
  assert.equal(old.eligible, false);
  assert.equal(old.rule.rank, 1);
  const absentSpec = domain.buildRlcPriorityGroups([], "p", [rule])[0];
  assert.equal(absentSpec.candidates[0].inCurrentBom, false);
  assert.equal(absentSpec.recommendation.status, "needs-qualification");
});

test("manufacturer and MPN are both required and source BOM is never mutated", () => {
  const input = [group("missing", undefined, [record("1", "", "R-X"), record("2", "Example B", "")])];
  const before = JSON.stringify(input);
  const output = domain.buildRlcPriorityGroups(input, "p", []);
  assert.equal(output[0].candidates.every(item => !item.eligible), true);
  assert.equal(JSON.stringify(input), before);
});

test("resistor or capacitor: Ref Des first, the first word of the name only when the Ref Des says nothing", () => {
  assert.equal(typeof domain.getResistorCapacitorKind, "function");
  const kindOf = (ref, name = "PART") => domain.getResistorCapacitorKind(group("g", name, [record("1", undefined, undefined, { refDes: ref, name })], ref));
  for (const [ref, expected] of [["R1", "R"], ["PR12", "R"], ["R1-R9", "R"], ["C3", "C"], ["PC4", "C"], ["C354_C0P1", "C"], ["L1", null], ["PL9", null], ["LB48", null], ["U1", null], ["RN1", null], ["CN1", null], ["Q1", null]]) {
    assert.equal(kindOf(ref), expected, ref);
  }
  // The Ref Des wins over the name: an inductor or a connector stays in whatever its name says.
  assert.equal(kindOf("L1", "CAP 1UF"), null);
  assert.equal(kindOf("R1", "SHORT PAD"), "R");
  // A capacitor or resistor array placed under another prefix is caught by its name.
  for (const [name, expected] of [["CAP POLY 100UF 16V", "C"], ["MLCC 0.1UF 16V 0402", "C"], ["CAP.TANT 10UF", "C"], ["RES ARRAY 4X10K", "R"], ["Resistor 0R", "R"], ["CHIP CAP C 10UF 6.3V", "C"], ["CHIP RES 0 J 1/16W", "R"], ["SMD CAP 1UF", "C"], ["CHIP BEAD 600", null], ["CHIP", null], ["CAPTURE CLIP", null], ["RESET IC", null], ["CER RES 25MHZ", null], ["", null]]) {
    assert.equal(kindOf("PTX1", name), expected, name);
  }
});

test("the list without resistors and capacitors keeps every other position and its alternatives", () => {
  assert.equal(typeof domain.withoutResistorsAndCapacitors, "function");
  const location = (key, ref, name = "PART", alternatives = 1) => {
    const records = Array.from({ length: alternatives }, (_, index) => record(`${key}-${index}`, `Maker ${index}`, `DEMO-${key}-${index}`, { refDes: ref, name }));
    return group(key, name, records, ref);
  };
  const main = (key, locations) => ({ ...locations[0], key, locations, records: locations.flatMap(item => item.records), displayRef: locations.map(item => item.displayRef).join(", ") });
  const mains = [
    main("res", [location("r1", "R1", "RES 10K"), location("r2", "PR2", "RES 10K")]),
    main("cap", [location("c1", "C1", "MLCC 0.1UF"), location("c2", "PC2", "MLCC 0.1UF", 3)]),
    main("ic", [location("u1", "U1", "LOGIC GATE", 2)]),
    main("bead", [location("l1", "L1", "FERRITE BEAD")]),
    main("header", [location("cn1", "CN1", "HEADER 2X5")]),
    main("poly", [location("x1", "PTX1", "CAP POLY 100UF")]),
    main("mixed", [location("m1", "U5", "LDO"), location("m2", "R5", "LDO")]),
  ];
  const before = JSON.stringify(mains);
  const result = domain.withoutResistorsAndCapacitors(mains);
  assert.deepEqual(result.mains.map(item => item.key), ["ic", "bead", "header", "mixed"]);
  assert.equal(result.resistors, 1);
  assert.equal(result.capacitors, 2);
  assert.equal(result.mains[0], mains[2], "a main row with nothing left out is passed on as it is");
  assert.equal(result.mains[0].records.length, 2, "alternatives stay in the list");
  const mixed = result.mains[3];
  assert.deepEqual(mixed.locations.map(item => item.displayRef), ["U5"]);
  assert.deepEqual(mixed.records.map(item => item.refDes), ["U5"]);
  assert.equal(mixed.displayRef, "U5");
  assert.equal(mixed.primaryRecord.refDes, "U5");
  assert.equal(JSON.stringify(mains), before, "the BOM rows are not changed");
});
