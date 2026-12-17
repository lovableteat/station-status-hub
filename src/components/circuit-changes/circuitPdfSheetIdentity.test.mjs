import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const {loader} = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const load = loader(), identity = load("src/components/circuit-changes/circuitPdfSheetIdentity.ts");
const {matchCircuitPdfSheets} = load("src/components/circuit-changes/circuitPdfAlign.ts");
const cell = (str,x,y,width=.08,height=.012)=>({str,x,y,width,height});
const frame = (page,total=374)=>[cell("PROJECT NAME",.71,.84),cell("ENGINEERING MODULE",.82,.84,.13),cell("SIZE",.71,.93,.03),cell("A2",.75,.93,.015),cell(`PAGE ${page} OF ${total}`,.83,.93,.13)];
const drawing = (title,printed,body=[],total=374) => identity.buildCircuitPdfSheetIdentity([
  ...body.map((v,i)=>cell(v,.1+i%3*.18,.28+Math.floor(i/3)*.04)),...frame(printed,total),...(title?[cell(`Title: ${title}`,.71,.88,.24)]:[])]);
const pure=value=>JSON.parse(JSON.stringify(value));
test("title, sheet and body are independent; a project name, unrelated references and grid labels cannot supply a sheet identity",()=>{
  const found=drawing("UART SWITCH",44,["MUX_TX","U4401"]);
  assert.equal(found.title,"UART SWITCH"); assert.equal(found.printedPage,44); assert.equal(found.printedTotal,374);
  assert.ok(!found.tokens.includes("UART") && !found.tokens.includes("ENGINEERING"));
  const missing=identity.buildCircuitPdfSheetIdentity([...frame(44),cell("refer to page 44 of 374",.2,.4)]);
  assert.equal(missing.title,"");
  assert.equal(identity.buildCircuitPdfSheetIdentity([cell("See Page 20 of 30",.1,.40)]).printedPage,null);
  assert.equal(matchCircuitPdfSheets([missing],[identity.buildCircuitPdfSheetIdentity([...frame(44)])])[0].page,null);
});
test("unlabelled E1.S numbered captions and CAD title fields match despite a changed sheet order and page number",()=>{
  const pairs=[["UART_SWITCH",41,44],["MCU4 SIGNAL",20,20],["Temp4",33,33],["SSD I2C",12,12],["P1V8_MP2333",49,49]];
  const native=pairs.map(([title,n])=>identity.buildCircuitPdfSheetIdentity([cell(`${String(n).padStart(3,"0")}_${title}`,.7,.91,.27),
    cell(`SIG_${n}_TX`,.1,.37),cell(`U${n}01`,.27,.40)]));
  const rebuilt=pairs.map(([title,n,w])=>drawing(title.replaceAll("_"," "),w,[`SIG_${n}_TX`,`U${n}01`],56));
  const map=matchCircuitPdfSheets(native,[rebuilt[4],rebuilt[0],rebuilt[2],rebuilt[1],rebuilt[3]]);
  assert.deepEqual(pure(map.map(row=>row.page)),[5,1,3,2,4]);assert.equal(map[1].baselinePrintedPage,41);assert.equal(map[1].printedPage,44);
  assert.equal(map[1].reason,"title-and-content");assert.ok(map.every(row=>row.titleSource==="field"&&row.baselineTitleSource==="field"));
  assert.equal(native[4].title,"P1V8_MP2333");assert.equal(native[2].title,"Temp4");
});
test("four-column contents fills printed sheet numbers after arbitrary reordering, strictly within the originating document",()=>{
  const table=[cell("TABLE OF CONTENTS",.25,.11,.28,.03)];
  const rows=[[["1–2","Table of Contents"],["9","GNRL: USB TOPOLOGY"]],[["23","PFM: CPU1 OVR-M CH2"],["26","OVERT"]],[["57","CPU0-CPU1 C2C Mapping"],["58","Control Design"]],[["68–70","General Power"],["90","Debug UART"]]];
  for (const [col,entries] of rows.entries()) {
    const x=.02+col*.24;
    table.push(cell("Page",x,.23,.031),cell("Description",x+.050,.23,.12));
    entries.forEach(([n,title],row)=>table.push(cell(n,x,.275+.045*row,.045),cell(title,x+.05,.275+.045*row,.17)));
  }
  const toc=identity.buildCircuitPdfSheetIdentity([...table,...frame(1)]);
  assert.equal(toc.isIndex,true);
  assert.equal(toc.contentsEntries.length,8);
  const base=identity.applyCircuitPdfContentsTitles([drawing("",57,["C2C_BRIDGE","U5700"]),drawing("",23,["OVR_CH2","L2300"]),toc,drawing("",9,["USB_DN","U900"]),drawing("",69)]);
  assert.equal(base[0].title,"CPU0-CPU1 C2C Mapping");assert.equal(base[3].title,"GNRL: USB TOPOLOGY");assert.equal(base[4].title,"General Power");
  assert.equal(base[0].titleSource,"contents");assert.equal(base[4].titleAlternatives[0].range,true);
  const work=[drawing("USB TOPOLOGY",6,["USB_DN","U900"],185),drawing("CPU1 OVR-M CH2",20,["OVR_CH2","L2300"],185),drawing("General Power",69)];
  const out=matchCircuitPdfSheets(base,work);
  assert.deepEqual(pure(out.map(row=>row.page)),[4,2,null]);assert.equal(out[0].baselineTitleSource,"contents");
  assert.equal(identity.applyCircuitPdfContentsTitles([toc,drawing("",23),drawing("",23)])[1].title,"");
  assert.equal(identity.applyCircuitPdfContentsTitles([toc,drawing("Unrelated UART",23)])[1].titleConflict,true);
  assert.equal(matchCircuitPdfSheets([toc],[drawing("CPU0-CPU1 C2C Mapping",57,["C2C_BRIDGE","U5700"])])[0].page,null);
});
test("similar instances and polarity stay different even when common circuit signals and the printed page number agree",()=>{
  for(const [a,b] of [["CPU0 12V INPUT SENSE","CPU1 12V INPUT SENSE"],["Rail CLK+","Rail CLK-"],["DECOUPLING C0","DECOUPLING C1"]]){
    const out=matchCircuitPdfSheets([drawing(a,12,["USB_SHARED","RAIL_A","U9000"])],[drawing(b,12,["USB_SHARED","RAIL_A","U9000"])]);
    assert.equal(out[0].page,null);assert.equal(out[0].reason,"ambiguous");
  }
});
test("a copied title block pointing to rail A cannot override unique drawing evidence of B",()=>{
  const a=drawing("AUX 3V3 RAIL",8,["LDO_VIN","U8800","VDD_ADC","ADC_EN"]);
  const b=drawing("BMC EEPROM",33,["SPI_EEPROM_MISO","U2404","EEPROM_WP","EEPROM_CS"]);
  const mixed=drawing("AUX 3V3 RAIL",8,b.tokens);
  assert.equal(matchCircuitPdfSheets([a,b],[mixed])[0].reason,"ambiguous");
  assert.equal(matchCircuitPdfSheets([a,b],[mixed])[0].page,null);
});
test("common titles from different boards and same printed page number are not sheet identities",()=>{
  const a=drawing("Power Supply",2,["CTRL_EN","SW_OUT","LDO_VIN"]), b=drawing("Power Supply",2,["EEPROM_WP","BUS_EN","BMC_RST"]);
  assert.equal(matchCircuitPdfSheets([a],[b])[0].page,null);
  assert.equal(matchCircuitPdfSheets([drawing("Power Supply",2)],[drawing("Power Supply",2)])[0].page,null);
});
test("a disagreement between the contents and the title block remains unresolved even when the body strongly matches",()=>{
  const a=drawing("AUX 3V3 RAIL",8,["LDO_VIN","U8800","VDD_ADC","ADC_EN"]), b=drawing("BMC EEPROM",33,["SPI_EEPROM_MISO","U2404","EEPROM_WP","EEPROM_CS"]);
  const mixed={...drawing("AUX 3V3 RAIL",8,b.tokens),titleConflict:true};
  const found=matchCircuitPdfSheets([a,b],[mixed])[0];assert.equal(found.page,null);assert.equal(found.reason,"ambiguous");
});

const contents = (printedTotal, rows) => ({
  ...drawing("INDEX", 1, [], printedTotal),
  isIndex: true,
  contentsEntries: rows.map(([number, title]) => ({first: number, last: number, title})),
});

test("a copied 374-sheet contents table cannot displace the directly printed titles of the 185-sheet CPU edition", () => {
  const catalog = contents(374, [[172, "CLOCK"], [179, "CLK DISTRIBUTION"], [328, "CPU0 DECOUPLING"], [347, "CPU1 DECOUPLING"], [374, "Debug UART"]]);
  const nets = instance => ["C11", "C20", "C28"].map(ref => ref + "_C" + instance);
  const work = [catalog, drawing("VDDCPU", 172, nets(0), 185), drawing("VDDCPU", 179, nets(1), 185)];
  const base = [catalog, drawing("", 328, nets(0)), drawing("", 347, nets(1))];
  const result = identity.applyCircuitPdfContentsTitles(work);
  assert.equal(result[1].title, "VDDCPU");
  assert.ok(!result[1].titleConflict && !result[2].titleConflict);
  const actual = matchCircuitPdfSheets(base, work);
  assert.deepEqual(pure(actual.slice(1).map(r => r.baselinePrintedPage)), [328,347]);
  // A real three-page extract retains its SOURCE printed total even when only pages 1, 328 and 347 were supplied.
  assert.equal(identity.applyCircuitPdfContentsTitles(base)[1].title, "CPU0 DECOUPLING");
});

test("a same-length out-of-date contents table cannot override the E1.S drawing, even on a small extract", () => {
  const catalog = contents(56, [[41, "UART SWITCH"], [44, "CLKBUF N3/N4"], [49, "P1V8_TPS74801_RGW"]]);
  const base = [drawing("UART SWITCH",41,["UART_SEL_N","U4401"],56), drawing("P1V8_MP2333",49,["REG_EN","U4901"],56)];
  const work = [catalog, drawing("UART SWITCH",44,["UART_SEL_N","U4401"],56), drawing("P1V8_MP2333",49,["REG_EN","U4901"],56)];
  const result = matchCircuitPdfSheets(base,work);
  assert.deepEqual(pure(result.slice(1).map(r=>r.page)),[1,2]);
  assert.equal(result[1].reason,"title-and-content");
  const wrongBody = drawing("UART SWITCH",44,["REG_EN","U4901"],56);
  assert.equal(matchCircuitPdfSheets(base,[catalog,wrongBody])[1].page,null);
});

test("repeated disagreements disqualify a stale table even when the edition has the same printed sheet count",()=>{
  const catalog = contents(56, [[7,"Clock Buffer"],[8,"Thermal Alarm"],[9,"Main Link"],[11,"Routing Guide"]]);
  const docs = [catalog, drawing("Power Header",7,[],56),drawing("Aux Switch",8,[],56),drawing("System Reset",9,[],56),drawing("",11,[],56)];
  const result = identity.applyCircuitPdfContentsTitles(docs);
  assert.ok(result.slice(1).every(r=>!r.titleConflict));
  assert.equal(result[4].title,"");
});

test("a one-line cross-reference placeholder cannot match a real block diagram that shares its title",()=>{
  const note = ["Please refer to the HW PAS to avoid low resolution picture in SCH"];
  const drawingBody = ["CPU0_C2C_TX","CPU1_C2C_RX","BMC_NIC_I2C","NIC0_X16","J402","U540"];
  const catalog=contents(374,[[3,"GNRL: OVERALL BLOCK"],[4,"GNRL: HIGH SPEED BLOCK"]]);
  const base=[catalog,drawing("",3,note),drawing("",4,drawingBody)];
  const work=drawing("OVERALL BLOCK",4,drawingBody,185);
  assert.equal(base[1].referenceOnly,true);
  assert.equal(matchCircuitPdfSheets(base,[work])[0].page,3);
  assert.equal(matchCircuitPdfSheets(base.slice(0,2),[work])[0].page,null);
});

test("CAD indexes with numbered title captions also hydrate the source sheet number on an unordered extract",()=>{
  const catalog=identity.buildCircuitPdfSheetIdentity([cell("INDEX",.25,.08,.14,.03),
    cell("041_UART_SWITCH",.11,.30,.16),cell("049_P1V8_MP2333",.11,.35,.19),...frame(1,56)]);
  assert.equal(catalog.contentsEntries.length,2);
  assert.equal(identity.applyCircuitPdfContentsTitles([drawing("",49,[],56),catalog])[0].title,"P1V8_MP2333");
});

test("contents-inferred names, empty drawing bodies and matching paper numbers are not two independent checks",()=>{
  const index=contents(56,[[7,"PLD CONN1 POWER & GUIDE PIN"]]);
  assert.equal(matchCircuitPdfSheets([index,drawing("",7,[],56)],[drawing("PLD CONN1 POWER & GUIDE PIN",7,[],56)])[0].page,null);
  assert.equal(matchCircuitPdfSheets([drawing("ANALOG IO BLOCK",5,[],9)],[drawing("ANALOG IO BLOCK",5,[],9)])[0].page,null);
});

test("assembly instructions, CAD vendor and common supplies cannot corroborate a copied title",()=>{
  for(const word of ["DNP","DNI","CADENCE","REVISION","NC","GND","VREF","VDDQ"]){
    const page=drawing("ANALOG IO BLOCK",5,[word],9);
    assert.equal(matchCircuitPdfSheets([page],[page])[0].page,null,word);
  }
  const actual=drawing("ANALOG IO BLOCK",5,["U550"],9);
  assert.equal(matchCircuitPdfSheets([actual],[actual])[0].page,1);
});

test("printed numbering from different editions, schematic part suffixes and multiunit ICs are independent",()=>{
  const a=drawing("PCIE SWITCH (1/2)",45,["U700A","JT_SHARED","MODULE_DCLK","SYS_PGOOD"],220);
  const b=drawing("PCIE SWITCH 2 OF 2",45,["U700B","JT_SHARED","MODULE_DCLK","SYS_PGOOD"],100);
  const sameUnit=drawing("PCIE SWITCH 1 OF 2",31,["U700A","JT_SHARED","MODULE_DCLK","SYS_PGOOD"],100);
  assert.equal(matchCircuitPdfSheets([a],[b])[0].page,null);
  assert.equal(matchCircuitPdfSheets([a],[sameUnit])[0].page,1);
  assert.equal(matchCircuitPdfSheets([drawing("PCIE SWITCH",45,a.tokens,220)],[drawing("PCIE SWITCH",45,b.tokens,100)])[0].page,null);
  const work=drawing("PCIE SWITCH",45,["U700A","PHY_CFG"],100);
  const base=drawing("PCIE SWITCH",45,["U700A","PHY_CFG"],220);
  const evidence=matchCircuitPdfSheets([base],[work])[0];
  assert.equal(evidence.page,1); assert.equal(evidence.reason,"title-and-content");
});

test("deleting the correct lettered memory channel leaves the other channel unmatched on a subset",()=>{
  const shared=["VDDQ","VREF","REFCLK_SYS","REG_PGOOD","TPS51200"];
  const a=drawing("DDR CH-A",7,["U301","DDR_A_DQ0","DDR_A_DQ1",...shared]);
  const b=drawing("DDR CH-B",8,["U401","DDR_B_DQ0","DDR_B_DQ1",...shared]);
  assert.equal(matchCircuitPdfSheets([a,b],[b])[0].page,2);
  assert.equal(matchCircuitPdfSheets([a],[b])[0].page,null);
  assert.equal(matchCircuitPdfSheets([drawing("DDR memory",7,a.tokens)],[drawing("DDR memory",7,b.tokens)])[0].page,null);
});

test("a genuine renamed regulator can be confirmed by its nets while reused refdes alone cannot confirm a replacement",()=>{
  const refs=["U301","R311","R312","C321","C322"];
  const old=drawing("AUX PWR",37,[...refs,"LDO_OUT_PGOOD","AUX_FB_SENSE","TPS7A02"],220);
  const equivalent=drawing("Standby Power Regulation",40,[...refs,"LDO_OUT_PGOOD","AUX_FB_SENSE","TPS7A02"],221);
  assert.equal(matchCircuitPdfSheets([old],[equivalent])[0].page,1);
  const unrelated=drawing("NEW MEMORY BANK",37,[...refs,"DDR_B_DQ0","DDR_B_DQ1","MT40A512M16"],221);
  assert.equal(matchCircuitPdfSheets([old],[unrelated])[0].page,null);
});

test("real E1.S numbered titles retain a digit-leading engineering name; widely spaced CAD Sheet N of M stays together",()=>{
  for (const [n,title] of [[36,"10GBE_PHY"],[45,"10GBE_BF"],[46,"10G_RJ45"]]){
    const old=identity.buildCircuitPdfSheetIdentity([cell("Title: "+String(n).padStart(3,"0")+"_"+title,.66,.88,.3),...frame(n,56)]);
    assert.equal(old.title,title);
    assert.equal(matchCircuitPdfSheets([{...old,tokens:["PHY_RESET_N","AVDD09_CEN","U3601"]}],
      [drawing(title,n,["PHY_RESET_N","AVDD09_CEN","U3601"],56)])[0].page,1);
  }
  const sheet=identity.buildCircuitPdfSheetIdentity([cell("Sheet",.58,.94,.035),cell("172",.682,.939,.024),
    cell("of",.792,.945,.012),cell("185",.907,.939,.022),cell("REV",.63,.89,.02),cell("2026/09/30",.73,.89,.09)]);
  assert.equal(sheet.printedPage,172);assert.equal(sheet.printedTotal,185);
});

test("a package name is a secondary heading while truly conflicting channels need review",()=>{
  const id=(title,heading,n,tokens)=>({...drawing(title,n,tokens),titleAlternatives:[{text:title,source:"field"},{text:heading,source:"heading"}]});
  const a=id("MCU1 POWER","MCXN556TCDFT",13,["U1301","R1311","C1320","MCU1H","VDD_P2"]);
  const b=id("MCU2 POWER","CHIP HEADING",15,["U1509","C1523","R1511","MCU2H","VDD_P2"]);
  const c=id("Power Diagram","MCU1 POWER",32,["VOLT_RAIL","PSU_EN","ADC_BUS"]);
  const work=id("MCU1 POWER","MCXN556TCDFT",13,a.tokens);
  assert.equal(matchCircuitPdfSheets([a,b,c],[work])[0].page,1);
  const ch2=id("CPU1 OVR-M CH2","CPU1 OVR-M CH2",23,["R7208","C9320","CPU1_CVDD_INPUT_IMON"]);
  const mixed=id("CPU1 OVR-M CH2","CPU1 OVR-M CH1",23,ch2.tokens);
  assert.equal(matchCircuitPdfSheets([ch2],[mixed])[0].page,null);
});

test("a copied index with a long correct prefix cannot overwrite a shifted CPU suffix without a known print total",()=>{
  const earlier=Array.from({length:13},(_,i)=>[i+3,"Topology "+(i+3)]);
  const bad=[[172,"CLOCK"],[173,"CPU0 CLOCK"],[174,"Summary Clock"],[179,"CLK CPU1 UPHY BUFFER"]];
  const toc=contents(374,[...earlier,...bad]);
  const candidates=earlier.map(([n,t])=>({...drawing(t,n),printedTotal:null}));
  const work=[toc,...candidates,...bad.map(([n])=>({...drawing("VDDCPU",n),printedTotal:null}))];
  const enriched=identity.applyCircuitPdfContentsTitles(work);
  assert.ok(!enriched.find(sheet=>sheet.printedPage===172).titleConflict);
  assert.equal(enriched.find(sheet=>sheet.printedPage===172).title,"VDDCPU");
  assert.equal(enriched[1].title,"Topology 3");
});

test("field CPU capacitor bank recovers under an isolated stale index using cross-edition named instance and body",()=>{
  const cap=inst=>Array.from({length:30},(_,i)=>"C"+(i+10)+"_C"+inst);
  const baseToc=contents(374,[[328,"VDDCPU"],[347,"VDDCPU"]]);
  const base=[baseToc,drawing("",328,cap(0)),drawing("",347,cap(1))];
  const badToc=contents(374,[[172,"CLOCK"],[179,"CLK CPU1 UPHY BUFFER"]]);
  const work=[badToc,{...drawing("VDDCPU",179,cap(1)),printedTotal:null},{...drawing("VDDCPU",172,cap(0)),printedTotal:null}];
  assert.deepEqual(pure(matchCircuitPdfSheets(base,work).slice(1).map(r=>r.baselinePrintedPage)),[347,328]);
  assert.equal(matchCircuitPdfSheets([baseToc,base[1]],[badToc,work[1]])[1].page,null);
});

test("copied neighbouring connector title does not win over the drawing and independent fault-LED catalog entry",()=>{
  const common=["U3805","R3808","VCC3_SYS"];
  const connector=[...common,"PANEL_STATUS","CONN_DETECT","J3812","R3818","D3803","USB_D_P","USB_D_N"];
  const led=["U3905","R3901","R3911","C3905","R3909","C3901","FAULT_LED_EN","CPLD_LED_ACTIVE","LED_DRIVE_N"];
  const base=[drawing("IO-PANEL CONNECTOR",38,connector),drawing("FAULT_LED",39,led)];
  const toc=contents(374,[[39,"FAULT_LED"]]);
  const work=[toc,drawing("IO-PANEL CONNECTOR",38,connector),drawing("IO-PANEL CONNECTOR",39,[...led,"R3997"])];
  assert.deepEqual(pure(matchCircuitPdfSheets(base,work).slice(1).map(r=>r.page)),[1,2]);
});

test("an extract containing just an old index and one untitled duplicate circuit cannot silently inherit a sibling's name",()=>{
  const ddr=["U1","R1","R2","MT40A512M16","DQS_P","VREF_CA"];
  const base=[drawing("DDR4 CH-A",37,ddr),drawing("DDR4 CH-B",38,ddr)];
  const index=contents(374,[[42,"DDR4 CH-B"],[43,"PCIE PHY"]]);
  const only=drawing("",42,ddr);
  for (const pair of [[index,only],[only,index]]) {
    const result=matchCircuitPdfSheets(base,pair)[pair.indexOf(only)];
    assert.equal(result.page,null);
    assert.match(result.candidateDiagnostic.reason,/目錄/);
  }
  const distinctive=drawing("DDR4 CH-B",38,["DDR_B_DQ1","DDR_B_CLK","U401"]);
  assert.equal(matchCircuitPdfSheets([base[0],distinctive],[index,drawing("",42,distinctive.tokens)])[1].page,2);
});

test("unfilled CAD title templates do not override drawing or contents evidence", () => {
  assert.notEqual(drawing("<Title>", 36, ["J361", "UART_DIAG"]).title, "<Title>");
});
test("a conflicting channel caption remains visible after independent circuit nets and unique component numbers establish identity",()=>{
  const title="CPU1 OVR-M CH2", others=["CPU1_MSVDD_INPUT_IMON","CPU1_CVDD_INPUT_IMON","CPU1_PFM_CH2_FILTER_SH_O2","AGND_C1_O2","R7209","R7211","R7212","C7786","C7787"];
  const base=drawing(title,23,others,374);
  const work={...drawing(title,23,others,185),titleAlternatives:[{text:title,source:"field"},{text:"CPU1 OVR-M CH1",source:"heading"}]};
  const result=matchCircuitPdfSheets([base],[work])[0];
  assert.equal(result.page,1);
  assert.match(result.captionWarning,/CH2.*CH1/);
});

test("one file compared with itself pairs every sheet with itself; its words alone leave the bare sheets open",()=>{
  const {pairIdenticalCircuitPdfSheets}=load("src/components/circuit-changes/circuitPdfAlign.ts");
  const {projectPairEvidence}=load("src/components/circuit-changes/circuitPdfPairEvidence.ts");
  // A drawing, a block diagram drawn as lines, an empty sheet and a sheet with only its name: three have no body to go by.
  const book=[drawing("UART SWITCH",1,["MUX_TX","U4401"],4),drawing("BLOCK DIAGRAM",2,[],4),drawing("",3,[],4),drawing("ANALOG IO BLOCK",4,[],4)];
  const words=pure(matchCircuitPdfSheets(book,book).map(row=>row.page));
  assert.equal(words[0],1);assert.deepEqual(words.slice(1),[null,null,null],"two different files with these words may hold different drawings");
  const same=pairIdenticalCircuitPdfSheets(book);
  assert.deepEqual(pure(same.map(row=>row.page)),[1,2,3,4]);
  assert.ok(same.every(row=>row.reason==="same-file"&&!row.readFailure&&!row.candidateDiagnostic));
  assert.deepEqual(pure(same.map(row=>[row.title,row.baselineTitle,row.printedPage,row.baselinePrintedPage])),
    [["UART SWITCH","UART SWITCH",1,1],["BLOCK DIAGRAM","BLOCK DIAGRAM",2,2],["","",3,3],["ANALOG IO BLOCK","ANALOG IO BLOCK",4,4]]);
  // A sheet whose words could not be read is still the same sheet of the same file.
  assert.deepEqual(pure(pairIdenticalCircuitPdfSheets([{...book[0],textReadFailedPage:1},book[1]]).map(row=>row.page)),[1,2]);
  const view=projectPairEvidence(2,2,same[1]);
  assert.equal(view.statusText,"已配對");assert.equal(view.reasonCode,"same-file");
  assert.equal(view.reasonText,"兩邊是同一個 PDF 檔，每一頁對同一頁");
  assert.equal(view.official.title,"BLOCK DIAGRAM");assert.equal(view.working.printedPage,"2");
});
test("a sheet that reads like the reference sheet at its place, between paired sheets, is paired by that place",()=>{
  const {pairCircuitPdfSheetsInSequence}=load("src/components/circuit-changes/circuitPdfAlign.ts");
  const {projectPairEvidence}=load("src/components/circuit-changes/circuitPdfPairEvidence.ts");
  const uart=drawing("UART SWITCH",1,["MUX_TX","U4401","UART_RX_3V3"],5),fan=drawing("FAN CONTROL",3,["FAN_PWM1","Q3301","FAN_TACH1"],5),power=drawing("POWER TREE",5,["P12V_AUX","U5501","PGOOD_3V3"],5);
  // A block diagram as real drawings have it: beside the title block only the words of its own caption, no part and no net.
  const diagram=(printed=2,extra=[])=>drawing("BLOCK DIAGRAM",printed,["BLOCK","DIAGRAM","NOTES",...extra],5);
  const pages=(base,work)=>pure(matchCircuitPdfSheets(base,work).map(row=>[row.page,row.reason]));
  const old=[uart,diagram(),fan,power];
  assert.deepEqual(pages(old,[uart,diagram(),fan,power]),[[1,"title-and-number"],[2,"sequence"],[3,"title-and-number"],[4,"content"]]);
  const row=matchCircuitPdfSheets(old,[uart,diagram(),fan,power])[1];
  assert.deepEqual(pure([row.title,row.baselineTitle,row.printedPage,row.baselinePrintedPage,row.candidateDiagnostic??null]),["BLOCK DIAGRAM","BLOCK DIAGRAM",2,2,null]);
  const view=projectPairEvidence(2,2,row);
  assert.equal(view.statusText,"已配對");assert.equal(view.reasonCode,"sequence");
  assert.equal(view.reasonText,"這一頁的字與基準版同一位置的頁完全相同，前後的頁也都已配對");
  // The first and the last sheet of both drawings count from the paired sheet on their one side and the end on the other.
  assert.deepEqual(pages([diagram(1),uart,fan],[diagram(1),uart,fan]).map(pair=>pair[0]),[1,2,3]);
  assert.deepEqual(pages([uart,fan,diagram(3)],[uart,fan,diagram(3)]).map(pair=>pair[0]),[1,2,3]);
  // One word more on the sheet: it is no longer the same reading, a person decides.
  assert.deepEqual(pages(old,[uart,diagram(2,["REWORK"]),fan,power])[1],[null,"ambiguous"]);
  // A sheet added in front of it: its place is no longer certain, and neither sheet is guessed.
  const added=drawing("LED DRIVER",2,["LED_PWM7","U7701","LED_FAULT_N"],5);
  assert.deepEqual(pages(old,[uart,added,diagram(3),fan,power]).map(pair=>pair[0]),[1,null,null,3,4]);
  // Nothing paired around it (the 2026-11-30 rule): a title and a sheet number are not a sheet identity.
  assert.deepEqual(pages([diagram()],[diagram()]).map(pair=>pair[0]),[null]);
  assert.deepEqual(pages([diagram(1),diagram(2)],[diagram(1),diagram(2)]).map(pair=>pair[0]),[null,null]);
  // No words at all beside the title block: nothing to read the same.
  assert.deepEqual(pages([uart,drawing("BLOCK DIAGRAM",2,[],5),fan],[uart,drawing("BLOCK DIAGRAM",2,[],5),fan]).map(pair=>pair[0]),[1,null,3]);

  // The rule on its own, with pairings as the other rules would hand them over.
  const open=sheet=>({page:null,reason:"ambiguous",title:sheet.title,printedPage:sheet.printedPage,baselineTitle:"",baselinePrintedPage:null});
  const paired=(page,sheet)=>({page,reason:"content",title:sheet.title,printedPage:sheet.printedPage,baselineTitle:sheet.title,baselinePrintedPage:sheet.printedPage});
  const run=(base,work,matches,incompatible=()=>false)=>pure(pairCircuitPdfSheetsInSequence(base,work,matches,incompatible).map(match=>[match.page,match.reason]));
  const book=[uart,diagram(),fan], given=[paired(1,uart),open(diagram()),paired(3,fan)];
  assert.deepEqual(run(book,book,given),[[1,"content"],[2,"sequence"],[3,"content"]]);
  assert.deepEqual(run(book,book,given,()=>true)[1],[null,"ambiguous"],"what the other rules hold back for a contradiction stays for a person");
  assert.deepEqual(run(book,[uart,diagram(7),fan],[paired(1,uart),open(diagram(7)),paired(3,fan)])[1],[null,"ambiguous"],"another sheet number");
  assert.deepEqual(run(book,[uart,drawing("CLOCK DIAGRAM",2,["BLOCK","DIAGRAM","NOTES"],5),fan],[paired(1,uart),open(diagram()),paired(3,fan)])[1],[null,"ambiguous"],"another title");
  // The reference page at that place already belongs to another sheet of the checked drawing.
  const moved=[uart,diagram(),fan,power];
  assert.deepEqual(run([uart,diagram(),fan],moved,[paired(1,uart),open(diagram()),paired(3,fan),paired(2,power)])[1],[null,"ambiguous"]);
  // A sheet whose words could not be read leaves every pairing as it was handed over.
  const unread=[paired(1,uart),{...open(diagram()),readFailure:"第 2 頁"},paired(3,fan)];
  assert.deepEqual(run(book,book,unread)[1],[null,"ambiguous"]);
  // Two open sheets between the same neighbours are placed one by one; a longer or shorter run on the other side is not.
  const two=[uart,diagram(2),drawing("BLOCK DIAGRAM",3,["BLOCK","DIAGRAM","INDEX"],5),power];
  assert.deepEqual(run(two,two,[paired(1,uart),open(two[1]),open(two[2]),paired(4,power)]).map(pair=>pair[0]),[1,2,3,4]);
  assert.deepEqual(run(two,[uart,two[1],power],[paired(1,uart),open(two[1]),paired(4,power)]).map(pair=>pair[0]),[1,null,4]);
});

// 2026-12-17, the user's 374-sheet module: 261 sheets paired by content, every one with the same sheet number; the other 113 were not compared at all.
test("sheets left over in two drawings of as many sheets are paired by their place when every sheet told by its content is at its own",()=>{
  const {pairCircuitPdfSheetsByPosition}=load("src/components/circuit-changes/circuitPdfAlign.ts");
  const {projectPairEvidence}=load("src/components/circuit-changes/circuitPdfPairEvidence.ts");
  const real=n=>drawing(`CHANNEL SHEET ${n}`,n,[`NET_A${n}X`,`U${4400+n}`,`NET_B${n}Y`,`R${7000+n}`],14), blank=n=>drawing("",n,[],14);
  const open=sheet=>({page:null,reason:"insufficient",title:sheet.title,printedPage:sheet.printedPage,baselineTitle:"",baselinePrintedPage:null});
  const paired=(page,sheet)=>({page,reason:"content",title:sheet.title,printedPage:sheet.printedPage,baselineTitle:sheet.title,baselinePrintedPage:sheet.printedPage});
  const left=new Set([3,8,14]), book=Array.from({length:14},(_,i)=>left.has(i+1)?blank(i+1):real(i+1)), given=book.map((sheet,i)=>left.has(i+1)?open(sheet):paired(i+1,sheet));
  const run=(base,work,matches,incompatible=()=>false)=>pairCircuitPdfSheetsByPosition(base,work,matches,incompatible);
  const done=run(book,book,given);
  assert.deepEqual(pure(done.map(match=>match.page)),Array.from({length:14},(_,i)=>i+1));
  assert.deepEqual(pure([done[2].reason,done[0].reason]),["position","content"]);
  const view=projectPairEvidence(3,3,done[2]);
  assert.equal(view.statusText,"已配對");assert.match(view.reasonText,/^依頁碼推定/);
  // Parts in common under another title: paired, and said to be looked at. Nothing in common: a person decides.
  const other=sheet=>[book.map((own,i)=>i===7?real(8):own),book.map((own,i)=>i===7?sheet:own),given];
  const reworded=run(...other(drawing("REWORDED",8,["NET_A8X","U4408","NET_Q9Z"],14)),()=>true)[7];
  assert.equal(reworded.page,8);assert.match(reworded.captionWarning,/請看一下是不是同一頁/);
  assert.equal(run(...other(real(40)))[7].page,null);
  // One sheet told by its content to be elsewhere, another number of sheets, or too few witnesses: nobody is placed.
  const unmoved=(base,work,matches)=>assert.deepEqual(pure(run(base,work,matches).filter(match=>match.reason==="position")),[]);
  unmoved(book,book,given.map((match,i)=>i===4?paired(6,book[4]):match));
  unmoved([...book,real(15)],book,given);
  unmoved(book,book,given.map((match,i)=>i<8?open(book[i]):match));
});
