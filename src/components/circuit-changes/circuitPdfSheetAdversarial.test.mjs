import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { loader } = createRequire(import.meta.url)("../../../tests/support/renderHarness.cjs");
const { matchCircuitPdfSheets: match, resolveCircuitPagePairs } = loader()("src/components/circuit-changes/circuitPdfAlign.ts");
const { circuitMemoryEvidence } = loader()("src/components/circuit-changes/circuitPdfMemoryScope.ts");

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

test("extracting one overlapping circuit cannot turn its correct full-book mapping into another certain page", () => {
  // Each working fixture was generated by retaining some of the same-numbered baseline's nets and revising others.
  // On the original defect, work 3 mapped correctly to base 3 with all pages, then to base 4 in isolation.
  const payload = text => S("", null, null, text.split(" ").map(letter => `NET_${letter}`));
  const base = ["E H B", "K B D E F G", "J H C G", "G A F B I"].map(payload);
  const work = ["B I F", "K B D F G I", "H C G A I", "G F I A H"].map(payload);
  for (const pages of [[0,1,2,3], [2,0], [2,1], [1,2], [2], [1]]) {
    const out = run(base, pages.map(index => work[index]));
    for (const [i,page] of out.entries()) assert.ok(page === null || page === pages[i] + 1, `selected ${pages}, W${pages[i] + 1} incorrectly paired to B${page}`);
    if (pages.includes(1)) assert.equal(out[pages.indexOf(1)], 2, "distinctive revised work2 is the positive control");
  }
});

test("a manual collision with another page's assignment never cascades to a sibling or nearby free page", () => {
  // W7 originally owns B9, B10 is free. W5 is now explicitly pinned to B9.
  const offsets = [0,0,0,0,0,0,2,0];
  const initial = Array.from(resolveCircuitPagePairs(8,10,offsets,[],"page"));
  const result = Array.from(resolveCircuitPagePairs(8,10,offsets,[{ from: 5, offset: 4 }],"page"));
  assert.deepEqual(initial.map(r => r.page), [1,2,3,4,5,6,9,8]);
  assert.deepEqual(result.map(r => r.page), [1,2,3,4,9,6,0,8]);
  assert.equal(result[4].source, "pin");
  assert.equal(result[6].conflict, true);
  for (const i of [0,1,2,3,5,7]) assert.deepEqual(result[i], initial[i]);
  assert.deepEqual(offsets, [0,0,0,0,0,0,2,0]);
  assert.deepEqual(Array.from(resolveCircuitPagePairs(8,10,offsets,[],"page")), initial);
});

test("the last blank or unreadable sheet never acquires the only remaining baseline sheet", () => {
  const base = [S("AUDIO",1,2,AUDIO),S("USB",2,2,USB)];
  expectPages(base,[S("AUDIO",1,2,AUDIO),S("",2,2,[])],[1,null]);
  assert.deepEqual(run([S("",2,2,[])],[S("",2,2,[])]),[null]);
  assert.deepEqual(run(base,[S("AUDIO",1,2,AUDIO),S("",null,null,["GND","VCC","NC"])]),[1,null]);
});

test("an independently sampled channel with one discriminating capacitor cannot switch to its sibling", () => {
  const shared = ["R900","R901","C900","VREF_CA","GND","VDDQ"];
  const a = ["U301","R310","R311","C320","DDR_A_DQ0"], b = ["U401","R410","R411","C420","DDR_B_DQ0"];
  const base = [S("BLOCK DIAGRAM",1,220,["J1","U1"]),S("DDR4 CHANNEL",37,220,[...shared,...a]),
    S("DDR4 CHANNEL",38,220,[...shared,...b]),S("USB HUB",39,220,["U500","J501","GND"])];
  const work = [S("DDR4 CHANNEL",36,100,[...shared,...a]),S("DDR4 CHANNEL",37,100,[...shared,"C420"])];
  // Of the two printed number 37s, only base 3 includes the working B instance's capacitor.
  for (const selected of [[0,1],[1],[0],[1,0]]) {
    const pages = run(base, selected.map(i => work[i]));
    selected.forEach((i,j) => {
      if (i === 0) assert.equal(pages[j], 2);
      else assert.ok(pages[j] === 3 || pages[j] === null);
    });
  }
});

test("R1 newly inserted circuit reusing another sheet's component numbers cannot inherit that sheet", () => {
  const base = [
    S("DDR4 CH-A",37,220,["U301","R311","R312","C321","C322","MT40A512M16"]),
    S("DDR4 CH-B",38,220,["U302","R313","R314","C323","C324","MT40A512M16"]),
  ];
  const work = [
    S("NEW LDO",37,221,["U301","R311","R312","C321","C322","TPS7A02"]),
    S("DDR4 CH-A",38,221,["U302","R313","R314","C323","C324","MT40A512M16"]),
    S("DDR4 CH-B",39,221,["U303","R315","R316","C325","C326","MT40A512M16"]),
  ];
  const allowed = [[null], [1,null], [2,null]];
  for (const selected of [[0,1,2],[0],[1],[2,1]]) {
    const pages = run(base, selected.map(i => work[i]));
    selected.forEach((i,j) => assert.ok(allowed[i].includes(pages[j]), `W${i + 1} with ${selected} incorrectly paired to B${pages[j]}`));
  }
});

test("a long correct index prefix cannot validate a stale name on the first untitled DDR sibling after an insert", () => {
  const drawing = (title, number, clues) => ({
    ...S(title,number,null,clues),
    titleAlternatives: title ? [{text:title,source:"field"}] : [],
  });
  const ddr = ["U1","R1","R2","C1","C2","MT40A512M16","DQS_P","VREF_CA"];
  const prefix = Array.from({length:8}, (_,i) => drawing(`Verified circuit ${i}`,30+i,[`U${120+i}`]));
  const base = [drawing("DDR4 CH-A",37,ddr),drawing("DDR4 CH-B",38,ddr)];
  const work = [
    drawing("USB",40,["U50","J51"]),drawing("NEW PMIC",41,["U60","L61"]),
    drawing("",42,ddr),drawing("",43,ddr),drawing("",44,["U70","J71"]),drawing("",45,["U80","J81"]),
    drawing("LAN",46,["U90"]),drawing("GPIO",47,["U91"]),drawing("HDMI",48,["U92"]),
  ];
  const stale = ["USB","DDR4 CH-A","DDR4 CH-B","PCIE","AUDIO","LAN","GPIO","HDMI","SATA"];
  const current = ["USB","NEW PMIC","DDR4 CH-A","DDR4 CH-B","PCIE","AUDIO","LAN","GPIO","HDMI"];
  for (const leading of [[],prefix]) {
    for (const entries of [stale,current]) {
      const catalog = {...drawing("INDEX",1,[]),isIndex:true,contentsEntries:[
        ...leading.map(s => ({first:s.printedPage,last:s.printedPage,title:s.title})),
        ...entries.map((title,i) => ({first:40+i,last:40+i,title})),
      ]};
      const sheets = [catalog,...leading,...work];
      const out = run(base,sheets);
      const siblings = [42,43].map(n=>out[sheets.findIndex(s=>s.printedPage===n)]);
      if (entries === current) assert.deepEqual(siblings,[1,2], "a current independently checked contents table maps both");
      else assert.ok((siblings[0] === null || siblings[0] === 1) && (siblings[1] === null || siblings[1] === 2),
        `outdated contents with ${leading.length} correct leading entries assigned ${siblings}`);
    }
  }
});

test("a power rail renamed across editions is distinguishable from a copied bank, subrail or unresolved competitor", () => {
  const bank = (title, scope = "C0") => {
    const refs = Array.from({length:120}, (_,i) => `C${100+i}_${scope}`);
    return {...S(title,null,null,refs),titleAlternatives:[{source:"field",text:title}]};
  };
  const baseline = [bank("VDDCPU")];
  assert.deepEqual(run(baseline,[bank("CPUVDD")]),[1]);
  for (const name of ["CPUVDD_SRAM","VDDCPU/VDDSOC","C1 VDDCPU","NEW LDO"]) {
    assert.deepEqual(run(baseline,[bank(name)]),[null], `a copied bank cannot validate ${name}`);
  }
  assert.deepEqual(run(baseline,[bank("CPUVDD"),bank("NEW PAGE")]),[null,null]);
  assert.deepEqual(run(baseline,[bank("CPUVDD"),bank("VDDGPU")]),[null,null]);
  const unknown = bank("NEW PAGE");
  const mixed = {...unknown,tokens:[...unknown.tokens,"C901_C1"]};
  assert.deepEqual(run(baseline,[bank("CPUVDD"),mixed]),[null,null],
    "a competing page retaining all C0 references is still a competitor when it gains one additional C1 component");
});

test("a detached copied caption is identified by exclusive devices and nets naming the actual function", () => {
  const components = ["U641", "R641", "R642", "C643", "R644", "R645", "R646", "C647"];
  const indicators = ["SLOT0_FAULT_L", "SLOT1_FAULT_L", "POWER_LED_EN", "SLOT2_FAULT_L"];
  const other = S("PANEL CONNECTOR", 7, 40, ["U200", "J206", "R222", "PANEL_ID0", "PANEL_ID1"]);
  const real = S("FAULT LED", 8, 40, [...components, ...indicators]);
  const extract = { ...real, title: other.title };
  const detached = match([other, real], [extract])[0];
  assert.equal(detached.page, null);
  assert.equal(detached.candidateDiagnostic.baselinePage, 2);
  assert.match(detached.candidateDiagnostic.reason, /PANEL CONNECTOR.*FAULT LED/);
  const result = match([other, real], [extract, other])[0];
  assert.equal(result.page, 2);
  assert.match(result.captionWarning, /PANEL CONNECTOR.*FAULT LED/);
  assert.equal(match([other, real], [{...extract, printedPage: 7}])[0].page, null);
  const genericNets = ["SIGNAL_A", "SIGNAL_B", "SIGNAL_C", "SIGNAL_D"];
  const reused = [...components, ...genericNets];
  assert.equal(match([other, {...real,tokens:reused}], [{...extract,tokens:reused}])[0].page, null);
});

test("a section prefix in the official index cannot hide the matching printed channel and corroborating circuit", () => {
  const title = "SENSE CH2";
  const nets = ["RAIL_SENSE_A", "RAIL_SENSE_B", "OUTPUT_MONITOR_2"];
  const tokens = [...nets, "R384", "C385", "R386", "R388", "C389"];
  const drawing = S(title, 8, null, tokens);
  const official = {...drawing, title: "PFM: SENSE CH2", titleSource: "contents",
    titleAlternatives: [{text: "PFM: SENSE CH2", source: "contents"}, {text: title, source: "heading"}]};
  const work = {...drawing, titleAlternatives: [{text: title, source:"field"}, {text:"SENSE CH1", source:"heading"}]};
  const [result] = match([official, S("SENSE CH1", 7, null, ["U701","R702","LOW_RAIL_SENSE"])], [work]);
  assert.equal(result.page, 1);
  assert.match(result.captionWarning, /CH2.*CH1/);
});

test("show the physical circuit candidate before a copied title without accepting a conflicting channel", () => {
  const titlePage = S("CPU0 DDR CHANNEL 3", 82, null, ["U810", "R812", "C813", "DDR0_RX_EN", "DDR0_TX_EN"]);
  const circuitPage = S("CPU1 DDR CHANNEL 3", 132, null,
    ["U1330", "R1321", "R1322", "C1323", "R1326", "CPU1_DDR_ADDR", "CPU1_DDR_EN", "CPU1_DDR_ROUTE"]);
  const work = {...circuitPage, title: titlePage.title, tokens: [...circuitPage.tokens.slice(0, -1), "DDR0_RX_EN"] };
  const row = match([titlePage,circuitPage], [work])[0];
  assert.equal(row.page, null);
  assert.equal(row.candidateDiagnostic.baselinePage, 2);
  assert.match(row.candidateDiagnostic.reason, /獨有位號與訊號/);
  assert.equal(row.candidateAlternatives[0].baselinePage, 1);
});

test("opposing channels printed in the circuitry cannot be promoted by copied components or common signals", () => {
  const shared = ["U242","R243","C244","R245","C246","BOARD_ENABLE","MODULE_CLOCK","THROTTLE_ON","COMMON_PWR_GOOD","LINK_READY"];
  const channel = i => ["ADDR","EN","ROUTE"].map(name => `CPU${i}_DDR_${name}`);
  const titlePage = S("CPU0 DDR CHANNEL 3", 82, null, ["U800","R802","C803",...channel(0)]);
  const unrelated = S("CPU1 DDR CHANNEL 3", 132, null, [...shared,...channel(1)]);
  const work = S(titlePage.title, 132, null, [...shared,...channel(0)]);
  const row = match([titlePage,unrelated], [work])[0];
  assert.equal(row.page, null);
  assert.equal(row.candidateDiagnostic.baselinePage, 1);
  assert.equal(row.candidateAlternatives.some(c => c.baselinePage === 2), true);
});

test("a copied processor heading and shared package pins never consume the wrong memory instance on extraction", () => {
  const common = [
    ...Array.from({length:32},(_,i) => `U${100+i}`),
    "MEM_AUX_BIAS", "MEM_VPP_EN", "MEM_PWR_GOOD", "MEM_STANDBY", "VTT_FEEDBACK", "MEM_RESET_N",
  ];
  const memory = index => ["DQ0","DQ1","DQS1_P","DQS1_N","CA0","ALERT_N","CK0_P"].map(pin => `C${index}_DDR5_0_${pin}`);
  const sheet = (index,number,source) => {
    const title = `CPU${index} DDR3 PARTITION`;
    return {...S(title,number,null,[...common,...memory(index)]),titleSource:source,titleAlternatives:[{text:title,source}]};
  };
  const wrong = sheet(0,8,"heading"), right = sheet(1,13,"field");
  const revised = {...right,title:wrong.title,titleAlternatives:[{text:wrong.title,source:"field"}]};
  const pad = S("SYSTEM CONTROL",5,null,["U79","PWR_MONITOR","PWR_ENABLE"]);
  const headingOnly = {...revised,titleSource:"heading",titleAlternatives:[{source:"heading",text:wrong.title}]};
  const sameHeading = Array.from({length:4},(_,i) => ({...headingOnly,printedPage:22+i,
    tokens:[`J${800+i}`,"AUDIO_OUT","USB_CLK",`DIFFERENT_NET${i}`]}));
  for (const pages of [[headingOnly],[headingOnly,...sameHeading],[...sameHeading,headingOnly]]) {
    assert.equal(match([wrong],pages)[pages.indexOf(headingOnly)].page,null,
      "adding unrelated pages carrying the same chapter heading cannot erase a physical channel conflict");
  }
  const fullBody = [...right.tokens,"C1_DDR5_0_DQ2","C1_DDR5_0_DQ3","C1_DDR5_0_DQ4"];
  const fuller = {...right,tokens:fullBody};
  for (const field of [null,wrong.title,right.title]) {
    const w = {...headingOnly,tokens:fullBody,title:field ?? wrong.title,titleSource:field ? "field" : "heading",
      titleAlternatives:[...(field ? [{source:"field",text:field}] : []),{source:"heading",text:wrong.title}]};
    let original;
    for (const pages of [[w],[w,...sameHeading],[...sameHeading,w]]) {
      const j=pages.indexOf(w), base=[wrong,fuller];
      const scope=circuitMemoryEvidence(base,pages).work[j], out=match(base,pages)[j];
      assert.equal(scope.bodyCpu,"1");
      assert.equal(scope.guardCpu,field===right.title ? "1" : "0");
      assert.equal(scope.conflict,field!==right.title);
      const decision=[out.page,out.reason,out.candidateDiagnostic?.baselinePage,...(out.candidateAlternatives ?? []).map(c=>c.baselinePage)];
      if (original) assert.deepEqual(decision,original,"other headings cannot change the decision or the ticket's candidate order");
      else original=decision;
    }
  }
  const crossing = {...revised,tokens:[...revised.tokens,"C0_DDR5_0_ALERT_N"]};
  const larger = [2,3,4].map(count => ({...revised,tokens:[...revised.tokens,
    ...Array.from({length:32},(_,i) => `C1_DDR5_0_DQ${i+2}`),...memory(0).slice(0,count)]}));
  for (const working of [revised,crossing,...larger]) {
    for (const base of [[wrong], [wrong,right], [right,wrong]]) {
      for (const pages of [[working],[pad,working],[working,pad]]) {
        const result = match(base,pages)[pages.indexOf(working)];
        assert.equal(result.page,null,"a copied caption on the working sheet requires review even with one cross-instance signal");
      }
    }
  }
  const duplicate = {...right,printedPage:19};
  assert.equal(match([right,duplicate],[{...right,printedPage:null}])[0].page,null,
    "the same channel is not enough to select between two indistinguishable candidates");
  const bridge = S("CPU0 CPU1 DDR BRIDGE",9,null,["U601","U602","R604","C605","DDR_BRIDGE_REQ","DDR_BRIDGE_ACK",...memory(0),...memory(1)]);
  assert.equal(match([bridge],[bridge])[0].page,1,"a real two-socket bridge is not a mislabeled single-socket sheet");
  for (const weak of [
    ["C1","TX_C1","C1_DDR5_0_DQ0"],
    ["C1_DDR5_0_DQS0_P","C1_DDR5_0_DQS0_N"],
  ]) {
    const control = {...wrong,tokens:[...common,...weak]};
    assert.equal(match([wrong],[control])[0].page,1,"isolated cross-instance signals must not veto an otherwise supported match");
  }
  for (const width of [12,64]) {
    const bus = Array.from({length:width},(_,i) => `C1_DDR5_${i%3}_DQ${i}`);
    const suspect = {...wrong,tokens:[...common,...bus]};
    for (const base of [[wrong],[wrong,right]]) {
      const result = match(base,[suspect])[0];
      assert.equal(result.page,null,"a wide bus may contradict the printed CPU but cannot identify a sheet by itself");
      assert.doesNotMatch(result.candidateDiagnostic?.reason ?? "",/獨有記憶體|獨立記憶體/);
    }
  }
});
