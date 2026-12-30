import { test } from "node:test";
import assert from "node:assert/strict";
import { check69Scope, electricalDescription69 } from "./bom69Scope.ts";
import { compareBoms } from "./bomCompare.ts";
import { parse69Bom, guessManual69 } from "./bomCompare69.ts";
import { compare69Lines } from "./bomCompare69Lines.ts";
import { normalizeBomCompareRuns, sameBomCompareLayout } from "./bomCompareBoard.ts";
import { readNvBomItems } from "./bomCompareSources.ts";

test("guard counts full placements once, separates board names, permits valid subassemblies", () => {
  const own = { name:"Project.xlsx", parts: ["PR1", "C25_C0P9", "C25_C1P9"].map(ref => ({ref})) };
  const nv = { items: [{refs: ["PR1", "C25_C0P9"]}, {refs: ["PR1"]}] };
  assert.equal(check69Scope(own,nv,"CPU.xlsx").both,2);
  assert.equal(check69Scope(own,nv,"CPU.xlsx").warning,"");
  assert.match(check69Scope(own,nv,"Baseboard_bom.xlsx","Vera_CPU_Rack_E1.S.xlsx").warning,/E1.S.*Baseboard/);
  assert.match(check69Scope(own,{items:[{refs:["PR1","C25","R2"]}]},"NV.xlsx").warning,/一半/);
  assert.match(check69Scope(own,{items:[{refs:["C25"]}]},"NV.xlsx").warning,/沒有共同/);
});

const rows = [["主件料號","品名","規格","插件位置"],["|---1022-09LD0ZY","RES FILM 110Kohm 1/16W 0402 1%","TEST/MPN0001","PR420"]];
const book = {name:"company.xlsx", sheets:[{name:"69",rows}]};
const mapping = {headerRow:1,partNumber:1,refs:2,description:3};
test("mechanical notes do not supply a resistor value in the 69 to NV comparison", () => {
  const inspect = description => {
    const sheet = {name:"Board",rows:[["Part Number","Part Reference","Description"],["PN","PR420",description]]};
    const row = compareBoms(parse69Bom(book), readNvBomItems(sheet,mapping,{})).rows[0];
    assert.equal(row.nv.description, description);
    return [row,compare69Lines(row)[0]];
  };
  for (const note of ["tolerance=0.1 0402 Thick Film sulfur resistant","Tmax=0.37mm Tol=0.1","Tol=0.1"]) {
    for (const part of inspect(note)) assert.ok(!part.differences.some(d => d.label === "阻值"));
  }
  for (const part of inspect("RES 0.1 ohm 0603 Tol=0.1")) assert.deepEqual(part.differences.map(d=>d.label),["阻值","尺寸"]);
  assert.match(electricalDescription69("10k tolerance=0.1%"),/0\.1%/);
});

test("saved manual columns and CPU scope survive history reload and distinguish new layouts", () => {
  const own69 = guessManual69(book), layout = {sheet:0,mapping,scope:"5/6",own69};
  const file={name:"abc",hash:"xyz",path:"test"};
  const [restored] = normalizeBomCompareRuns([{id:"a",own:file,nv:file,createdAt:"2026-12-01",layout}]);
  assert.ok(sameBomCompareLayout(restored.layout,layout));
  assert.ok(!sameBomCompareLayout(restored.layout,{...layout,scope:"5/7"}));
  assert.ok(!sameBomCompareLayout(restored.layout,{...layout,own69:{...own69,pn:4,refs:1}}));
});
