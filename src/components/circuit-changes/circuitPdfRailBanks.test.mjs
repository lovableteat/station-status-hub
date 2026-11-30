import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const { matchCircuitPdfSheets } = loader()("src/components/circuit-changes/circuitPdfAlign.ts");

const supplyNames = [
  ["VDDCPU","CPUVDD","VDDCPU"],
  ["SOCVDD","SOCVDD","VDDSOC"],
  ["MSVDD","MSVDD","VDDMSS"],
  ["C2C_VDD","C2C_VDD","C2CVDD"],
  ["C2CLPIVDD","C2CLPIVDD4x 0603 22uF X6S","C2CLPIVDD"],
  ["C2CLLIVDD","C2CLLIVDD16x 0603 22uF X6S","C2CLLIVDD"],
  ["DDR_VDDP","DDR_VDDP14x 0603 10uF X6S","DDR_VDDP"],
];
const sheet = (title, source, tokens, printedPage, printedTotal) => ({
  title, titleSource:source, tokens, printedPage, printedTotal, isIndex:false,
  titleAlternatives:[{text:title,source}],
});
function bank(index, channel) {
  const [name, heading, contents] = supplyNames[index];
  const scope = "C" + channel;
  const ref = n => "C" + (n + 100 * index) + "_" + scope;
  const refs = Array.from({length: 19+index},(_,n)=>ref(1+n));
  const work = sheet(name,"field",[...refs,ref(88),"GND"],172+channel*7+index,185);
  const base = sheet(contents,"contents",[...refs,ref(81),ref(82),"GND"],328+channel*19+index,374);
  base.titleAlternatives.push({text: index===3 ? heading : scope + "_" + heading, source:"heading"});
  return {work,base};
}
const mapping = (base,work)=>Array.from(matchCircuitPdfSheets(base,work),x=>x.page);

test("map both instances of seven decoupling pages by rail and native refdes across shifted, extracted and shuffled editions",()=>{
  const banks=[0,1].flatMap(channel=>supplyNames.map((_,i)=>bank(i,channel)));
  const base=banks.map(x=>x.base),work=banks.map(x=>x.work);
  Object.assign(work[0],{titleConflict:true,contentsDisagreesWithField:true,disputedContentsTitle:"CLOCK"});
  assert.deepEqual(mapping(base,work),banks.map((_,i)=>i+1));
  assert.deepEqual(mapping([...base].reverse(),[work[10],work[0],work[6]]),[4,14,8]);
  assert.deepEqual(mapping(base.slice(7),[work[0],work[7]]),[null,1]);
});
test("a copied bank cannot turn a different rail or a neighbouring processor instance into a match",()=>{
  const {base,work}=bank(6,0);
  for (const bad of ["DDR_VDDQ","NEW LDO","C1_DDR_VDDP"]) {
    assert.deepEqual(mapping([base],[sheet(bad,"field",work.tokens,work.printedPage,185)]),[null],bad);
  }
  const otherScopeTitle={...base,titleAlternatives:[{text:"DDR_VDDP",source:"contents"},{text:"C1_DDR_VDDP",source:"heading"}]};
  assert.deepEqual(mapping([otherScopeTitle],[work]),[null]);
  const copiedField={...work,titleAlternatives:[{text:"DDR_VDDP",source:"field"},{text:"C0_DDR_VDDQ",source:"heading"}]};
  assert.deepEqual(mapping([base],[copiedField]),[null]);
});
test("a 19 vs 23 token sheet retains its common native bank when the other tokens are footprints, values and formatting",()=>{
  const {base,work}=bank(4,0);
  const shared=Array.from({length:16},(_,n)=>"C"+(596+n)+"_C0");
  const smallWork={...work,tokens:[...shared,"C612_C0","0402","GND"]};
  const smallBase={...base,tokens:[...shared,"C613_C0","C614_C0","X6S","0603","22UF","47UF","GND"]};
  assert.equal(smallWork.tokens.length,19);
  assert.equal(smallBase.tokens.length,23);
  assert.deepEqual(mapping([smallBase],[smallWork]),[1]);
});
test("dense non-power circuits with instance-qualified passive parts retain ordinary title and functional-net matching",()=>{
  const drawing=(name,suffix,offset)=>sheet(name,"field",[
    ...Array.from({length:24},(_,i)=>"R"+(i+offset)+"_C0"),
    "U"+offset,suffix+"_DATA",suffix+"_ENABLE",suffix+"_SELECT"],offset,80);
  const spi=drawing("FLASH CONTROLLER","SPI_FLASH",15);
  const usb=drawing("USB-C PORT","USB_HOST",55);
  usb.titleAlternatives.push({text:"VDDCPU",source:"heading"},{text:"VDDCPU",source:"contents"});
  assert.deepEqual(mapping([spi,usb],[{...usb,printedPage:14},{...spi,printedPage:38}]),[2,1]);
});
test("duplicate or partially shared banks stay unresolved even when the printed number and name favour one",()=>{
  const {base,work}=bank(0,0);
  const duplicate=sheet("VDDCPU","field",base.tokens,work.printedPage,185);
  assert.deepEqual(mapping([base,duplicate],[work]),[null]);
  assert.deepEqual(mapping([base],[work,{...work,printedPage:1}]),[null,null]);
  const partial=sheet("VDDCPU","field",[...work.tokens.slice(0,12),...Array.from({length:18},(_,i)=>"C"+(950+i)+"_C0")],work.printedPage,185);
  assert.deepEqual(mapping([base],[partial]),[null]);
});
test("retaining an electrical suffix, conflicting CPU instance, or ambiguous rail cannot be bypassed with copied references",()=>{
  const {base,work}=bank(0,0);
  const actual=sheet("CPUVDD","field",work.tokens,172,185);
  for (const [title, rejection] of [["CPUVDD_SRAM",/電源軌不同/],["CPUVDD_SENSE",/電源軌不同/],["CPU1 CPUVDD",/晶片實例/],["VDDCPU/VDDSOC",/多條電源軌/]]) {
    const result=matchCircuitPdfSheets([base],[{...actual,title,titleAlternatives:[{text:title,source:"field"}]}])[0];
    assert.equal(result.page,null,title);
    assert.match(result.candidateDiagnostic.reason,rejection);
  }
  const unknown=sheet("NEW PAGE","field",work.tokens,3,185);
  for (const refs of [work.tokens,[...work.tokens,"C901_C1"]]) {
    const copy={...unknown,tokens:refs};
    assert.deepEqual(mapping([base],[actual,copy]),[null,null]);
    assert.deepEqual(mapping([actual,copy],[base]),[null]);
    const result=matchCircuitPdfSheets([base],[actual,copy])[0];
    assert.match(result.candidateDiagnostic.reason,/另有比對頁/);
  }
  const small=sheet("VDDCPU","field",work.tokens.slice(0,12),1,185);
  const rival=sheet("UNKNOWN","field",small.tokens.slice(0,11),2,185);
  assert.deepEqual(mapping([small],[small,rival]),[null,null]);
});
