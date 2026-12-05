import assert from "node:assert/strict";
import test from "node:test";
import { bomSpecFieldLabel, bomSpecKindFromRef, compareBomSpecs, formatBomSpecField, formatBomSpecValue, parseBomSpec, parseOwnBomSpec } from "./bomCompareSpec.ts";

const same = (left, right) => {
  const result = compareBomSpecs(parseBomSpec(left), parseBomSpec(right));
  assert.deepEqual(result.differences, [], `${left} vs ${right}`);
  assert.deepEqual(result.unsure, [], `${left} vs ${right}`);
  return result;
};
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-9, `${actual} ≈ ${expected}`);

test("the own and the NV way of writing a capacitor give the same figures", () => {
  const own = parseBomSpec("MLCC 0.1UF/16V(0402) X7R 10%");
  const nv = parseBomSpec("CHIP CAP C 0.1U 16V K0402 X7R");
  for (const spec of [own, nv]) {
    assert.equal(spec.kind, "capacitor");
    close(spec.value, 1e-7);
    assert.equal(spec.voltage, 16);
    assert.equal(spec.size, "0402");
    assert.equal(spec.dielectric, "X7R");
    assert.equal(spec.tolerance, 10);
  }
  const result = same("MLCC 0.1UF/16V(0402) X7R 10%", "CHIP CAP C 0.1U 16V K0402 X7R");
  assert.deepEqual([...result.compared].sort(), ["dielectric", "size", "tolerance", "value", "voltage"]);
});

test("the own and the NV way of writing a resistor give the same figures", () => {
  for (const source of ["RES FILM 10K ohm 1/16W 0402 1%", "CHIP RES 10K F 1/16W 0402"]) {
    const spec = parseBomSpec(source);
    assert.equal(spec.kind, "resistor", source);
    assert.equal(spec.value, 10000, source);
    assert.equal(spec.size, "0402", source);
    assert.equal(spec.tolerance, 1, source);
    assert.equal(spec.power, 1 / 16, source);
  }
  const result = same("RES FILM 10K ohm 1/16W 0402 1%", "CHIP RES 10K F 1/16W 0402");
  assert.ok(result.compared.includes("power"));
});

test("a value glued to the word in front of it is still read", () => {
  const spec = parseBomSpec("RES FILM33.2Kohm 1/16W 0402 1%");
  close(spec.value, 33200);
  assert.equal(spec.size, "0402");
  assert.equal(spec.tolerance, 1);
});

test("a bare resistance with a tolerance letter and a power fraction", () => {
  const spec = parseBomSpec("CHIP RES 2.2 1/8W J 0402");
  close(spec.value, 2.2);
  assert.equal(spec.power, 1 / 8);
  assert.equal(spec.tolerance, 5);
  assert.equal(spec.size, "0402");
});

test("letter-in-the-middle resistor notations: 2R2, 4K7 and R010", () => {
  close(parseBomSpec("RES 2R2 0402").value, 2.2);
  close(parseBomSpec("RES 4K7 0402").value, 4700);
  close(parseBomSpec("RES R010 1206").value, 0.01);
  same("RES 4K7 0402", "RES 4.7K ohm 0402");
});

// The letter-in-the-middle form is read before 「number then unit」, which would stop at 「4U」 and report 4 µF.
test("letter-in-the-middle capacitor notations: 4U7, 4N7 and 2P2", () => {
  close(parseBomSpec("CAP 4U7 6.3V 0603").value, 4.7e-6);
  close(parseBomSpec("CAP 4N7 50V 0402").value, 4.7e-9);
  close(parseBomSpec("CAP 2P2 50V 0402").value, 2.2e-12);
  close(parseBomSpec("CAP 1U0 16V 0402").value, 1e-6);
  same("CAP 4U7 6.3V 0603", "CAP 4.7UF 6.3V 0603");
  // A voltage glued to the value is not a second half of the value.
  close(parseBomSpec("CAP 10U6.3V 0603").value, 10e-6);
  close(parseBomSpec("CAP 100N50V 0402").value, 100e-9);
  close(parseBomSpec("CHIP CAP C 0.1U 16V K0402 X7R").value, 1e-7);
});

test("EIA tolerance letters F, G, J, K and M are percentages", () => {
  const expected = { F: 1, G: 2, J: 5, K: 10, M: 20 };
  for (const [letter, percent] of Object.entries(expected)) {
    assert.equal(parseBomSpec(`CHIP RES 10K ${letter} 1/16W 0402`).tolerance, percent, `separate ${letter}`);
    assert.equal(parseBomSpec(`CHIP CAP C 0.1U 16V ${letter}0402 X7R`).tolerance, percent, `glued to size ${letter}`);
  }
});

test("C0G and NP0 are the same dielectric", () => {
  for (const name of ["C0G", "COG", "NP0", "NPO"]) assert.equal(parseBomSpec(`CAP 10PF 50V ${name} 0402`).dielectric, "C0G", name);
  same("CAP 10P 50V C0G 0402", "CAP 10PF 50V NP0 0402");
});

test("a 0 ohm link ignores tolerance", () => {
  const result = compareBomSpecs(parseBomSpec("RES FILM 0 ohm 1/16W 0402 5%"), parseBomSpec("CHIP RES 0 F 1/16W 0402"));
  assert.deepEqual(result.differences, []);
  assert.ok(!result.compared.includes("tolerance"));
  assert.ok(result.compared.includes("value"));
  // A non-zero resistor does compare tolerance.
  const other = compareBomSpecs(parseBomSpec("RES FILM 10 ohm 1/16W 0402 5%"), parseBomSpec("CHIP RES 10 F 1/16W 0402"));
  assert.deepEqual(other.differences.map(entry => entry.field), ["tolerance"]);
});

test("1210 OHM is a resistance, not a size", () => {
  const withSize = parseBomSpec("RES 1210 OHM 0402 1%");
  assert.equal(withSize.value, 1210);
  assert.equal(withSize.size, "0402");
  const alone = parseBomSpec("RES 1210 OHM 1%");
  assert.equal(alone.value, 1210);
  assert.equal(alone.size, undefined);
});

test("the power fraction is never read as a value", () => {
  for (const source of ["RES 1/16W 0402 1%", "CHIP RES 1/10W 0603 F"]) {
    const spec = parseBomSpec(source);
    assert.equal(spec.value, undefined, source);
    assert.ok(spec.power > 0, source);
  }
  assert.equal(parseBomSpec("CHIP RES 10K F 1/16W0402").size, "0402", "a fraction glued to the size does not hide it");
  assert.equal(parseBomSpec("CAP 0.1U 1/16W 0402").value, 1e-7, "a capacitor skips a stray power fraction too");
});

test("bead and inductor are one family; capacitor and resistor differ in kind", () => {
  const family = compareBomSpecs(parseBomSpec("BEAD 600OHM 0402"), parseBomSpec("IND 1UH 0402"));
  assert.deepEqual(family.differences, []);
  assert.ok(!family.compared.includes("kind"));
  assert.ok(!family.compared.includes("value"), "impedance and inductance are not compared with each other");
  assert.deepEqual(family.compared, ["size"]);

  const kind = compareBomSpecs(parseBomSpec("CAP 0.1U 16V 0402"), parseBomSpec("RES 10K 0402"));
  assert.deepEqual(kind.compared, ["kind"]);
  assert.deepEqual(kind.differences, [{ field: "kind", own: "電容", nv: "電阻" }]);
  assert.equal(bomSpecFieldLabel("kind"), "種類");
});

test("only figures both sides state are compared", () => {
  const result = compareBomSpecs(parseBomSpec("CAP 0.1U 0402"), parseBomSpec("CAP 0.1U 16V X7R 10%"));
  assert.deepEqual(result.compared, ["value"]);
  assert.deepEqual(result.differences, []);
  assert.deepEqual(compareBomSpecs(parseBomSpec("CONN HEADER 2X5"), parseBomSpec("CAP 0.1U")), { compared: [], differences: [], unsure: [] }, "no kind on one side: nothing compared");
});

test("each differing figure is reported under its own field", () => {
  const base = "CAP 0.1UF 16V 0402 X7R 10%";
  const cases = [
    ["CAP 1UF 16V 0402 X7R 10%", "value", "100 nF", "1 µF"],
    ["CAP 0.1UF 16V 0603 X7R 10%", "size", "0402", "0603"],
    ["CAP 0.1UF 25V 0402 X7R 10%", "voltage", "16 V", "25 V"],
    ["CAP 0.1UF 16V 0402 X5R 10%", "dielectric", "X7R", "X5R"],
    ["CAP 0.1UF 16V 0402 X7R 20%", "tolerance", "10%", "20%"],
  ];
  for (const [nv, field, ownText, nvText] of cases) {
    const result = compareBomSpecs(parseBomSpec(base), parseBomSpec(nv));
    assert.deepEqual(result.differences, [{ field, own: ownText, nv: nvText }], nv);
  }
  const power = compareBomSpecs(parseBomSpec("RES 10K 1/16W 0402"), parseBomSpec("RES 10K 1/10W 0402"));
  assert.deepEqual(power.differences, [{ field: "power", own: "1/16 W", nv: "1/10 W" }]);
  assert.equal(bomSpecFieldLabel("value", "capacitor"), "容值");
  assert.equal(bomSpecFieldLabel("value", "resistor"), "阻值");
  assert.equal(bomSpecFieldLabel("value"), "數值");
  assert.equal(bomSpecFieldLabel("size"), "尺寸");
  assert.equal(bomSpecFieldLabel("dielectric"), "介質");
});

test("a capital M before OHM may be milli or mega: unsure, not a difference", () => {
  const upper = parseBomSpec("RES 10MOHM 0402");
  assert.equal(upper.valueUnsure, true);
  const milli = parseBomSpec("RES 10 mOhm 0402");
  close(milli.value, 0.01);
  assert.equal(milli.valueUnsure, undefined);
  const result = compareBomSpecs(upper, milli);
  assert.deepEqual(result.differences, []);
  assert.deepEqual(result.unsure, ["value"]);
  assert.ok(result.compared.includes("value"));
});

test("parseOwnBomSpec takes only a missing size from the description", () => {
  const filled = parseOwnBomSpec("RES FILM 4.7K ohm 1/16W 1%", "402");
  assert.equal(filled.size, "0402");
  assert.equal(filled.value, 4700);
  const kept = parseOwnBomSpec("RES FILM 4.7K ohm 1/16W 0603 1%", "402 16V 5%");
  assert.equal(kept.size, "0603", "the name's size wins");
  assert.equal(kept.tolerance, 1, "nothing else is taken from the description");
  assert.equal(kept.voltage, undefined);
  const noted = parseOwnBomSpec("MLCC 0.1UF/16V X7R 10%", "0402 tolerance=0.1");
  assert.equal(noted.size, "0402");
  assert.equal(noted.tolerance, 10);
  assert.deepEqual(parseOwnBomSpec("CLOCK BUFFER DEMO1204REXR", "0402"), {}, "a part that is no passive gets nothing from the description");
});

test("kinds from the reference designator, and the formatters", () => {
  assert.equal(bomSpecKindFromRef("C12"), "capacitor");
  assert.equal(bomSpecKindFromRef("PC3"), "capacitor");
  assert.equal(bomSpecKindFromRef("r5"), "resistor");
  assert.equal(bomSpecKindFromRef("PR1"), "resistor");
  assert.equal(bomSpecKindFromRef("L1"), undefined, "L may be a bead");
  assert.equal(bomSpecKindFromRef("U1"), undefined);
  assert.equal(formatBomSpecValue("capacitor", 1e-7), "100 nF");
  assert.equal(formatBomSpecValue("capacitor", 4.7e-6), "4.7 µF");
  assert.equal(formatBomSpecValue("resistor", 0), "0 Ω");
  assert.equal(formatBomSpecValue("resistor", 4700), "4.7 kΩ");
  assert.equal(formatBomSpecValue("resistor", 0.01), "10 mΩ");
  assert.equal(formatBomSpecField(parseBomSpec("RES 10K 1/16W 0402"), "power"), "1/16 W");
  assert.equal(formatBomSpecField(parseBomSpec("RES 10K 0402"), "kind"), "電阻");
});
