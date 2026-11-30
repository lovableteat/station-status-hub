import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {loader}=createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const match=loader()("src/components/circuit-changes/circuitPdfAlign.ts").matchCircuitPdfSheets;
const balls=["AF77","AG76","AG79","AG78","AF79",...Array.from({length:65},(_,i)=>"DG"+i)];
const pins=Array.from({length:40},(_,i)=>"DDR_XM3_B"+i+"D0");
const bus=(cpu,slot=6)=>Array.from({length:24},(_,i)=>"C"+cpu+"_SOCAMM"+slot+"_0_"+(i%3?"DQ1_":"DQS1_")+i);
const sheet=(title, source, tokens,printedPage)=>({title,titleSource:source,titleAlternatives:[{text:title,source}],
  printedPage,printedTotal:null,tokens,isIndex:false});
const base=(cpu,signals=bus(cpu))=>({
  ...sheet("CPU"+cpu+" DDR CHANNEL 3","contents",[...balls,...pins,...signals],82+cpu*50),
  titleAlternatives:[{text:"CPU"+cpu+" DDR CHANNEL 3",source:"contents"},{text:"CPU"+cpu+" DDR3 Partition",source:"heading"}]
});
const w=(cpu,signals=bus(cpu))=>sheet("CPU0 DDR CHANNEL 3","field",[...balls,...pins,...signals],82+cpu*50);
const unrelated=sheet("CPU1 SOC POWER","field",["RS58","CPU1_PWR_EN","C3201"],120);
test("a detached memory drawing with CPU0 in its frame but sustained CPU1 memory nets cannot pair with the CPU0 package",()=>{
  const b0=base(0), b1=base(1), wrong=w(1), right=w(0);
  for(const work of [[wrong],[wrong,unrelated],[unrelated,wrong],[right,wrong]]){
    const row=match([b0,b1],work)[work.indexOf(wrong)];
    assert.equal(row.page,null);
    assert.equal(row.candidateDiagnostic?.baselinePage,2);
    assert.match(row.candidateDiagnostic.reason,/CPU1|C1_SOCAMM/);
  }
  assert.equal(match([b0],[wrong])[0].page,null);
  assert.equal(match([base(0,[])],[wrong])[0].page,null);
  assert.equal(match([b1],[wrong])[0].page,null);
  assert.equal(match([b0,b1],[right])[0].page,1);
  const oneStray=w(1,[...bus(1),"C0_SOCAMM7_0_DQ0_0"]);
  assert.equal(match([b0,b1],[oneStray])[0].page,null);
  assert.equal(match([b0,b1],[oneStray])[0].candidateDiagnostic.baselinePage,2);
  const six=["DQ0","DQ1","DQS1_P","DQS1_N","CA0","ALERT_N","CK0_P"].map(name=>"C1_DDR5_0_"+name);
  assert.equal(match([b0],[w(1,[...six,"C0_DDR5_0_ALERT_N"])])[0].page,null);
  for (const count of [2,3,4]) {
    const minor=Array.from({length:count},(_,i)=>"C0_DDR5_0_DQ"+i);
    assert.equal(match([b0,b1],[w(1,[...bus(1),...minor])])[0].page,null);
    assert.equal(match([b0,b1],[w(1,[...bus(1),...minor])])[0].candidateDiagnostic.baselinePage,2);
  }
});
test("one misplaced scoped net, repeated mentions, capacitors and matrix coordinates do not identify a CPU",()=>{
  const noise=["C1","C2","C21_C1","AF77","DG88",...new Array(12).fill("C1_SOCAMM6_0_DQ1_4")];
  assert.equal(match([base(0)],[w(0,[...bus(0),...noise])])[0].page,1);
  const routing=["U2404","BOOT_FLASH_CS","DIAG_I2C_SCL"];
  assert.equal(match([base(0,routing)],[w(1,[...noise,...routing])])[0].page,1);
  const oneBus=Array.from({length:12},(_,i)=>"C1_DDR5_"+(i%3)+"_DQ"+i);
  const weak=match([base(0,[])],[w(1,oneBus)])[0];
  assert.equal(weak.page,null);
  assert.match(weak.candidateDiagnostic.reason,/歸屬待核對/);
  assert.equal(match([base(0,routing)],[w(0,[...oneBus.map(n=>n.replace(/^C1/,"C0")),...routing])])[0].page,1);
});
test("a repeated chapter heading, detached contents entry or single-word net family does not establish a CPU",()=>{
  const intended=sheet("MCU MEMORY INTERFACE","field",["U881","U882","VREN_SHARED_SDA","VREN_SHARED_SCL"],1);
  const wrongHeading={text:"CPU0 DDR bridge",source:"heading"};
  intended.titleAlternatives.push(wrongHeading);
  const other=sheet("MCU MEMORY RESET","field",["U101","U102","RESET_N"],2);
  other.titleAlternatives.push(wrongHeading);
  const work={...intended,tokens:[...intended.tokens,...bus(1)],titleAlternatives:[{text:intended.title,source:"field"}]};
  assert.equal(match([intended,other],[work])[0].page,1);
  const noPrint=sheet("CPU0 DDR CHANNEL 3","contents",[...balls,...pins,...bus(1)],31);
  assert.equal(match([base(1)],[noPrint])[0].candidateDiagnostic?.reason?.includes("圖面標示 CPU0"),false);
  const small=["DQ0","DQ1","DQS1_P","DQS1_N","CA0","ALERT_N","CK0_P"].map(n=>"C1_DDR5_0_"+n);
  const bad=sheet("CPU0 DDR3 Partition","heading",[...balls,...pins,...small],132);
  const neighbours=Array.from({length:4},(_,i)=>sheet(bad.title,"heading",["J"+(800+i),"AUDIO_OUT","USB_CLK"],140+i));
  assert.equal(match([base(0,[])],[bad])[0].page,null);
  assert.equal(match([base(0,[])],[bad,...neighbours])[0].page,null);
});
test("ambiguous shared-memory or duplicated scoped evidence cannot promote a private CPU page",()=>{
  const mixed=sheet("CPU0 DDR CHANNEL 3","field",[...balls,...pins,...bus(0),...bus(1)],82);
  assert.equal(match([base(0),base(1)],[mixed])[0].page,null);
  const duplicate={...base(1),printedPage:133};
  const result=match([base(0),base(1),duplicate],[w(1)])[0];
  assert.equal(result.page,null);
  assert.doesNotMatch(result.candidateDiagnostic.reason,/獨有記憶體|獨立記憶體/);
});

test("opposite dense memory domains veto both directions even without any reliable title or with one signal family",()=>{
  const refs=Array.from({length:32},(_,i)=>"U"+(3100+i));
  const data=(cpu,kind,num)=>Array.from({length:num},(_,i)=>"C"+cpu+"_"+kind+"_0_DQ"+i);
  const multi=(cpu,kind)=>["DQ0","DQ1","DQS1","CA0","ALERT_N"].map(s=>"C"+cpu+"_"+kind+"_0_"+s);
  const page=(name,tokens)=>sheet(name,"field",[...refs,"BOARD_CLK","RESET_N",...tokens],17);
  for (const [wb,bb,kind] of [["CPU0 CH3","CPU0 CH3","DDR5"],["","CPU0 DDR3 PARTITION","DDR5"],["DDR SIGNALS","CPU0 DDR3 PARTITION","DDR5"],["CPU0 SODIMM CH3","CPU0 SODIMM CH3","LPDDR5X"],["CPU0 LRDIMM CH3","CPU0 LRDIMM CH3","LRDIMM"]]){
    const source=page(bb,data(0,kind,12)), suspect=page(wb,data(1,kind,12));
    assert.equal(match([source],[suspect])[0].page,null);
    assert.equal(match([suspect],[source])[0].page,null);
    assert.equal(match([source],[page(wb,data(0,kind,12))])[0].page,1);
  }
  assert.equal(match([page("",multi(0,"DDR5"))],[page("",multi(1,"DDR5"))])[0].page,null);
  assert.equal(match([page("",multi(0,"DDR5"))],[page("",multi(0,"DDR5"))])[0].page,1);
  const occasional=data(0,"DDR5",8);
  assert.equal(match([page("",data(0,"DDR5",64))],[page("",[...data(1,"DDR5",64),...occasional])])[0].page,null);
  // Sparse, unrelated namespaces are ordinary circuit labels; they do not establish CPU ownership.
  assert.equal(match([page("",data(0,"DDR5",2))],[page("",data(1,"DDR5",2))])[0].page,1);
  assert.equal(match([page("",data(0,"GPIO",12))],[page("",data(1,"GPIO",12))])[0].page,1);
});

test("package pins alone cannot certify a memory socket or a fully redrawn bus", () => {
  const page = nets => sheet("", "field", [...balls, ...pins, ...nets], null);
  const result = (left, right) => match([page(left)], [page(right)])[0];
  for (const cpu of [0, 1]) {
    const a = bus(cpu, 6), b = bus(cpu, 7);
    for (const count of [0, 1, 2]) {
      const suspect = [...b, ...a.slice(0, count)];
      const row = result(a, suspect);
      assert.equal(row.page, null, "different dominant sockets with " + count + " stray lines");
      assert.match(row.candidateDiagnostic.reason, /插槽/);
      assert.equal(result(suspect, a).page, null);
      const rewired = a.map(net => net.replace("_0_", "_2_"));
      assert.equal(result(a, [...rewired, ...a.slice(0, count)]).page, null, "same socket still needs shared nets");
    }
    assert.equal(result(a,a).page, 1);
    const revised = a.map((net, i) => i < 17 ? net : net.replace("_0_", "_2_"));
    assert.equal(result(a,revised).page, 1);
    assert.equal(result(revised,a).page, 1);
    const mixed = [...a, ...b];
    assert.equal(result(mixed,[...b,...a]).page, 1);
    assert.equal(result(mixed,[...bus(cpu,8),...bus(cpu,9)]).page, null);
  }
});

test("memory namespace aliases can veto, but generic MEM labels alone cannot identify a drawing", () => {
  const raw = (cpu, domain) => Array.from({length:12}, (_,i) => "C"+cpu+"_"+domain+"_0_DQ"+i);
  const withTemplate = n => sheet("", "field", [...balls, ...pins, "U2404","BOOT_FLASH_CS","DIAG_I2C_SCL", ...n], null);
  const onlyNets = n => sheet("", "field", n, null);
  const page = (left, right) => match([withTemplate(left)], [withTemplate(right)])[0].page;
  assert.equal(page(raw(0,"DDR5"),raw(0,"DDR")),1);
  assert.equal(page(raw(0,"MEM"),raw(1,"MEM")),null);
  assert.equal(page(raw(0,"DDR5"),raw(1,"MEM")),null);
  assert.equal(page(raw(1,"MEM"),raw(0,"DDR5")),null);
  assert.equal(match([onlyNets(raw(0,"MEM"))],[onlyNets(raw(0,"MEM"))])[0].page,null);
  assert.equal(page(raw(0,"MEM").slice(0,1),raw(1,"MEM").slice(0,1)),1);
  const ddr = raw(0,"DDR5"), lpddr = raw(0,"LPDDR5X");
  assert.equal(page([...ddr,...lpddr],[...ddr,...lpddr.map(n=>n.replace("_0_","_1_"))]),null);
  assert.equal(page([...ddr,...lpddr],[...ddr,...lpddr.slice(0,9)]),1);
  const stale = sheet("CPU0 DDR CHANNEL 3","field",[...balls,...pins,...raw(1,"MEM")],82);
  assert.equal(match([base(0,[])],[stale])[0].page,null);
});

test("a BGA package template on one side cannot identify a connected board socket", () => {
  const labels = [...balls, ...pins, "C98", "E96", "D95"];
  const page = tokens => sheet("", "field", [...labels, ...tokens], null);
  const bare = page([]), wired = page(bus(0));
  for (const [left, right] of [[bare,wired],[wired,bare],[bare,bare]]) {
    assert.equal(match([left],[right])[0].page,null);
  }
  assert.equal(match([wired],[page(bus(0))])[0].page,1);
  const independent = ["U2404","CFG_BOOT_SPI_MISO","CTRL_MCU_EEPROM_WP","FLASH_BOOT_CS"];
  const revised = page([...independent,...bus(0)]);
  assert.equal(match([page(independent)],[revised])[0].page,1);
  assert.equal(match([revised],[page(independent)])[0].page,1);
  assert.equal(match([wired],[page(["C0_DDR5_0_VREF"])])[0].page,null);
});

test("DQS true and complement labels must count the same as the P and N pair", () => {
  const page = (owner, ends) => {
    const nets = Array.from({length:20}, (_,i) => "C"+owner+"_DDR5_0_"+(i%2?"DQ":"CA")+i);
    const other = 1-owner;
    for (let i=0;i<3;i++) for (const end of ends) nets.push("C"+other+"_DDR5_0_DQS"+i+"_"+end);
    return sheet("DDR5 SIGNALS","field",[...Array.from({length:32},(_,i)=>"U"+(5100+i)),...nets],17);
  };
  for (const ends of [["P","N"],["T","C"]]) {
    assert.equal(match([page(0,ends)],[page(1,ends)])[0].page,null);
    assert.equal(match([page(0,ends)],[page(0,ends)])[0].page,1);
  }
});
