import test from "node:test";
import assert from "node:assert/strict";
import { analyze, impedanceOf, parseNets, planCells, targetKind, type Signal, type Target } from "../../src/components/comparison/coupon/couponModel.ts";
import { makeLocator } from "../../src/components/comparison/coupon/couponPdf.ts";
import { readComparisonFilters } from "../../src/components/comparison/filters.ts";

const rule = (cell: string, code: string, existing = ""): Target => ({cell, code, kind: targetKind(code)!, impedance: impedanceOf(code), existing});
const targets = [rule("J12","ImpCoupon_90ohm_p1"),rule("J13","ILCoupon_85ohm_p1"),rule("J14","ImpCoupon_50ohm_p1")];
function pair(ohm: number): Signal[] {
  return ["DP","DN"].map((side,i) => ({
    name: "DELTA_L_IN5_5IN_"+ohm+"OHM_"+side,
    pins:[{ref:"U1",pin:String(2-i)}, {ref:"U2",pin:String(i+1)}],
  }));
}
const locate = () => ({spot:{page:1,x:.5,y:.4,width:.05,height:.02}});
test("coupon tab and OrCAD parser preserve exact names and nodes", () => {
  assert.equal(readComparisonFilters("?comparisonTab=coupon").tab,"coupon");
  assert.equal(impedanceOf("ImpCoupon_85_T-BOohm_p1"), "85_T-BO");
  const [net] = parseNets("NET_NAME\r\n'TDR_L5_50OHM'\r\nNODE_NAME U7 1\r\n 'signal':;");
  assert.deepEqual(net.pins,[{ref:"U7",pin:"1"}]);
  const plan = analyze([net,{name:"TGND",pins:[{ref:"U7",pin:"2"}]}],targets,locate);
  assert.deepEqual(plan.excluded,["TGND"]);
  assert.deepEqual(planCells(plan,{}).get("J14"),["TDR_L5_50OHM"]);
});
test("only match within the same test type and impedance unless a reviewer chooses a different cell", () => {
  const plan = analyze([...pair(85), ...pair(90).map(s=>({...s,pins:s.pins.map(p=>({...p,ref:p.ref+"0"}))}))],targets,locate);
  const manual = plan.rows.find(r => r.impedance === "90")!;
  assert.equal(manual.suggested,"");
  assert.deepEqual([...planCells(plan,{}).keys()],["J13"]);
  assert.deepEqual(planCells(plan,{[manual.id]:"J12"}).get("J12"),pair(90).map(s=>s.name));
  assert.equal(analyze(pair(90), [rule("K1","ILCoupon_90ohm_p1")],locate).rows[0].suggested,"K1");
  assert.equal(analyze(pair(85), [rule("J1","ILCoupon_85ohm_p1","old")],locate).rows[0].suggested,"");
  assert.equal(analyze(pair(85), [...targets,rule("J2","ILCoupon_85ohm_p2")],locate).rows[0].suggested,"");
});
test("same printed name on two pages resolves by endpoints and flags conflicting impedance without rewriting nets", () => {
  const signals = pair(85);
  const words = (page:number,ohm:number,refs:string[]) => {
    const word = (text:string,x:number,y:number) => ({text,page,x,y,width:.02,height:.006});
    return [word("Delta-L Diff "+ohm+" ohm",.5,.05),word(signals[0].name,.5,.3),word(signals[1].name,.5,.31),
      word(refs[0]+"A",.45,.3),word(refs[1]+"A",.55,.3)];
  };
  const locator = makeLocator([words(1,85,["U7","U8"]), words(2,100,["U1","U2"])]);
  const renamed = signals.map((s,i)=>({...s,name:s.name+"_"+(110+i)}));
  const plan = analyze(renamed,targets,locator);
  const row = plan.rows[0];
  assert.equal(row.spot?.page,2);
  assert.match(row.issues[0],/100Ω.*85Ω/);
  assert.equal(planCells(plan,{}).size,0);
  assert.deepEqual(planCells(plan,{[row.id]:"J13"}).get("J13"),renamed.map(s=>s.name));
  const fixed = analyze(pair(100),[rule("J6","ILCoupon_100ohm_p1")],makeLocator([words(1,85,["U7","U8"]),words(2,100,["U1","U2"]).map(w=>({...w,text:w.text.replace("85OHM","100OHM")}))]));
  assert.deepEqual(fixed.rows[0].issues,[]);
  assert.equal(fixed.rows[0].suggested,"J6");
});
test("missing ground, missing leg, shared pin or missing PDF location cannot silently autofill", () => {
  const signals = pair(85);
  const parts = "PART_NAME\n U1 'DELTA':;\nPART_NAME\n U2 'DELTA':;";
  const chip = "primitive 'DELTA';\n 'SIGNAL1': PIN_NUMBER='(1,0)';\n 'SIGNAL2': PIN_NUMBER='(2,0)';\n 'GND1': PIN_NUMBER='(3,0)';\nend_primitive;";
  const ground = {name:"DGND",pins:[{ref:"U1",pin:"3"},{ref:"U2",pin:"3"}]};
  assert.equal(analyze([...signals,ground],targets,locate,parts,chip).rows[0].ground,"DGND");
  assert.match(analyze(signals,targets,locate,parts,chip).rows[0].issues.join(),/接地腳/);
  assert.equal(analyze([signals[0]],targets,locate).rows[0].suggested,"");
  assert.equal(analyze(signals,targets,()=>({})).rows[0].suggested,"");
  signals[0].pins[0].pin = signals[1].pins[0].pin;
  assert.match(analyze(signals,targets,locate).rows[0].issues.join(),/重複接到/);
});
