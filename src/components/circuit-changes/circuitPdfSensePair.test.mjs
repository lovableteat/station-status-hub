import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const { matchCircuitPdfSheets: match }=loader()("src/components/circuit-changes/circuitPdfAlign.ts");

const stem="12V_CPU_SHARED_PWR_PSU", refs=["R11081","R11082","RS58"];
const pair=(prefix=stem)=>[prefix+"_P",prefix+"_N"];
const printed="CPU SHARED INPUT SENSE", catalog="SNS: CPU SHARED 12V INPUT SENSE";
const sheet=(title,source,tokens)=>({title,titleSource:source,tokens,isIndex:false,printedPage:17,printedTotal:null,titleAlternatives:[{text:title,source},{text:"SHARED",source:"heading"}]});
const w=(tokens=[...refs,...pair(),"GND"],title=printed)=>({...sheet(title,"field",tokens),contentsDisagreesWithField:true,titleConflict:true,disputedContentsTitle:catalog});
const b=(tokens=[...refs,...pair(),"R22000","GND"],title=catalog)=>sheet(title,"contents",tokens);
const mapping=(base,work)=>Array.from(match(base,work),m=>m.page);
test("a sense schematic with voltage only in one title needs a native differential sense pair and three exclusive parts",()=>{
  assert.deepEqual(mapping([b()],[w()]),[1]);
  assert.deepEqual(mapping([w()],[b()]),[1]);
  const extra=b(["R10000","5V_OTHER_POWER_N","5V_OTHER_POWER_P"],"SNS: OTHER 5V SENSE");
  assert.deepEqual(mapping([extra,b()],[w(),{...extra,printedPage:7}]),[2,1]);
});
test("different explicit voltage, different function or absent independent sensing evidence remains unpaired",()=>{
  for(const name of ["CPU SHARED 5V INPUT SENSE","CPU SHARED 5V/12V INPUT SENSE","CPU SHARED OUTPUT SENSE","GPU SHARED INPUT SENSE"]){
    assert.deepEqual(mapping([b()],[w(undefined,name)]),[null],name);
  }
  for(const names of [pair("12V"),pair("12V_GND_PWR"),pair("5V_CPU_SHARED_PWR_PSU"),[stem+"_P"],pair("12V_UNRELATED_CHANNEL_SIGNAL")]){
    assert.deepEqual(mapping([b([...refs,...names])],[w([...refs,...names])]),[null],names.join());
  }
  assert.deepEqual(mapping([b()],[w([...refs.slice(0,2),...pair()])]),[null]);
  const labels=["RS232","RS485","RS0805","RS-232","RS1G","RS485_A","5V_10","2026/11/30","17",...pair()];
  assert.deepEqual(mapping([b(labels)],[w(labels)]),[null]);
});
test("differential nets shared by another sheet, including an unnamed or incompatible sheet, cannot decide a match",()=>{
  const other=sheet("DEBUG CORNER","field",["R3001","R3002",...pair()]);
  assert.deepEqual(mapping([b(),other],[w()]),[null]);
  assert.deepEqual(mapping([b()],[w(),other]),[null,null]);
});
test("raw circuitry requires a lead over other drawings in both directions, even with unique refs and a unique differential pair",()=>{
  const common=Array.from({length:100},(_,i)=>"BLOCK_SIGNAL_"+i);
  const strongBase=b([...common,...refs,...pair()]), strongWork=w([...common,...refs,...pair()]);
  const rival=sheet("DIAGNOSTIC PAGE","field",[...common,"U9081"]);
  assert.deepEqual(mapping([strongBase,rival],[strongWork]),[null]);
  assert.equal(mapping([strongBase],[strongWork,rival])[0],null);
});
