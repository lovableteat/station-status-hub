import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const load = require("../../../tests/support/renderHarness.cjs").loader();
const { summarizeCircuitArtwork, matchCircuitArtwork } = load("src/components/circuit-changes/circuitPdfArtworkMatch.ts");
const { matchCircuitPdfSheets } = load("src/components/circuit-changes/circuitPdfAlign.ts");

function drawing(seed, tint = 0) {
  const width = 360, height = 270, bytes = new Uint8Array(width * height * 4).fill(255);
  let n = seed;
  const next = limit => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n % limit; };
  for (let k = 0; k < 130; k++) {
    const x = next(width - 65), y = next(height - 42), w = 15 + next(50), h = 10 + next(32);
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
      if (u > 1 && v > 1 && u < w - 2 && v < h - 2) continue;
      bytes.set([20 + tint, 30 + tint, 65 + tint, 255], ((y + v) * width + x + u) * 4);
    }
  }
  return summarizeCircuitArtwork(bytes,width,height,createHash("sha256").update(bytes).digest("hex"));
}

const sheet = (artwork,title = "POWER TOPOLOGY") => ({ artwork, title, titleSource: "field", printedPage: null, printedTotal: null, isIndex: false, tokens: [] });
const unresolved = { page:null, reason:"insufficient", title:"", printedPage:null, baselineTitle:"", baselinePrintedPage:null };

test("embedded drawings re-encoded with different colours map by their internal details when pages are shuffled", () => {
  const baseline = [sheet(drawing(101),"USB UPSTREAM"), sheet(drawing(202),"FAN CONTROL"), sheet(drawing(303),"STANDBY SUPPLY")];
  const working = [{...sheet(drawing(303,4),"STANDBY SUPPLY"),printedPage:2,printedTotal:2},
    {...sheet(drawing(101,4),"USB UPSTREAM"),printedPage:1,printedTotal:2}];
  assert.ok(baseline.every(row => row.artwork));
  const matches = matchCircuitPdfSheets(baseline,working);
  assert.deepEqual(Array.from(matches,m => [m.page,m.reason]), [[3,"artwork"],[1,"artwork"]]);
});

test("a near-identical sibling, new artwork with identical dimensions, and mismatched named channels stay unpaired", () => {
  assert.equal(matchCircuitPdfSheets([sheet(drawing(101)),sheet(drawing(101,2))],[sheet(drawing(101,3))])[0].page,null);
  assert.equal(matchCircuitPdfSheets([sheet(drawing(101))],[sheet(drawing(111))])[0].page,null);
  assert.equal(matchCircuitPdfSheets([sheet(drawing(101),"I2C TOPOLOGY 1")],[sheet(drawing(101,4),"I2C TOPOLOGY 2")])[0].page,null);
});

test("a visual candidate cannot displace an accepted assignment or pair a reference-only notice", () => {
  const a = sheet(drawing(101)), w = sheet(drawing(101,1));
  const rows = matchCircuitArtwork([a],[{...a,artwork:undefined},w],[{...unresolved,page:1,reason:"content"},unresolved],()=>false);
  assert.deepEqual(Array.from(rows,x=>x.page),[1,null]);
  assert.equal(matchCircuitPdfSheets([{...a,referenceOnly:true}],[w])[0].page,null);
  assert.equal(summarizeCircuitArtwork(new Uint8Array(320*200*4).fill(255),320,200,"flat"),undefined);
});

test("a reused illustration cannot validate unrelated printed circuit titles, contrary device identifiers, or a solitary unnamed extract", () => {
  const artwork = drawing(401), same = drawing(401,1);
  assert.equal(matchCircuitPdfSheets([sheet(artwork,"CLOCK DISTRIBUTION")],[sheet(same,"MEMORY OVERVIEW")])[0].page,null);
  assert.equal(matchCircuitPdfSheets([{...sheet(artwork,""),tokens:["U770","XTAL_OUT"]}],[{...sheet(same,""),tokens:["U990","PMIC_EN"]}])[0].page,null);
  assert.equal(matchCircuitPdfSheets([sheet(artwork,"")],[sheet(same,"")])[0].page,null);
});

test("two versions of the same catalog and generic title-block fields do not corroborate a reused picture",()=>{
  const a={...sheet(drawing(22),"CLOCK DISTRIBUTION"),titleSource:"contents",tokens:["DOC_NO","SHEET_TITLE"]};
  const b={...a,artwork:drawing(22,1)};
  const result=matchCircuitArtwork([a, sheet(drawing(85),"THERMAL MAP")],[b],[unresolved],()=>false)[0];
  assert.equal(result.page,null);
  assert.equal(result.candidateDiagnostic.baselinePage,1);
});

test("a reused dominant illustration and its vector component labels do not establish a new unnamed sheet's identity",()=>{
  const shared=["U776","J177"];
  const a={...sheet(drawing(42),""),tokens:shared};
  const b={...a,tokens:[...shared,"NEW_WIRE"]};
  const result=matchCircuitPdfSheets([a,sheet(drawing(115),"THERMAL MAP")],[b])[0];
  assert.equal(result.page,null);
  assert.equal(result.candidateDiagnostic.baselinePage,1);
});

test("a reused drawing, confirmed title, few reused labels and the same printed page cannot identify an added standalone sheet", () => {
  const original = {...sheet(drawing(101)), printedPage:6, tokens:["CPU_POR_N","U3377"]};
  const added = {...original, artwork:drawing(101,3)};
  const [isolated] = matchCircuitPdfSheets([original],[added]);
  assert.equal(isolated.page,null);
  assert.equal(isolated.candidateDiagnostic?.baselinePage,1);
  const full = matchCircuitPdfSheets([original],[original,added]);
  assert.equal(full[1].page,null);
  assert.equal(full[1].candidateDiagnostic?.baselinePage,1);
});

test("a slightly lower raster score needs matching printed identity, native sizes unique on both sides and a clear bidirectional lead", () => {
  const signature = (code, value, second = false, width = 420) => {
    const pattern = Uint8Array.from({length: 72*54}, (_,i) => Boolean(i % 2) === second ? value : 0);
    return {width, height:256, ink:pattern, edges:pattern, sha256:code.repeat(64)};
  };
  const a = {...sheet(signature("a",100)), printedPage:1,printedTotal:2};
  const w = {...sheet(signature("w",91)), printedPage:1,printedTotal:2};
  const decoy = {...sheet(signature("b",100,true,381),"USB UPSTREAM"), printedPage:2,printedTotal:2};
  const other = {...sheet(signature("c",95,true,381),"USB UPSTREAM"), printedPage:2,printedTotal:2};
  const check = (base, work) => matchCircuitPdfSheets(base,work)[0];
  assert.deepEqual([check([a,decoy],[w,other]).page, check([a,decoy],[w,other]).reason],[1,"artwork"]);
  const rejects = [
    [[a,decoy],[{...w,printedPage:8},other]],
    [[{...a,printedTotal:374},decoy],[w,other]],
    [[a,decoy],[w,{...other,artwork:signature("d",95,true)}]],
    [[a,{...decoy,title:a.title}],[w,other]],
    [[a,decoy],[w,{...other,title:w.title}]],
    [[a,decoy],[w,{...other,artwork:signature("d",85,false,391)}]],
    [[a,decoy],[w]],
  ];
  for (const [base,work] of rejects) {
    const result = check(base,work);
    assert.equal(result.page,null);
    assert.equal(result.candidateDiagnostic?.baselinePage,1);
  }
});

test("printed directory evidence needs actual coverage: a copied longer catalogue cannot certify the shorter physical PDF", () => {
  const left = ["USB ROUTING","THERMAL SENSOR","CLOCK CONTROL"].map((name,index) => ({
    ...sheet(drawing(71+index),name),printedPage:index+2,titleAlternatives:[{source:"field",text:name}]}));
  const working = left.map((page,index) => ({...page,artwork:drawing(71+index,3)}));
  const index = {title:"TABLE OF CONTENTS",printedPage:1,printedTotal:null,isIndex:true,tokens:[],
    contentsEntries:left.map(page=>({first:page.printedPage,last:page.printedPage,title:page.title}))};
  const matches = matchCircuitPdfSheets(left,[index,...working]);
  assert.equal(matches[1].reason,"artwork"); assert.equal(matches[1].page,1);
  const longer = {...index,contentsEntries:[...index.contentsEntries,{first:5,last:374,title:"REST OF ORIGINAL"}]};
  const incomplete = matchCircuitPdfSheets(left,[longer,...working]);
  assert.equal(incomplete[1].page,null); assert.equal(incomplete[1].candidateDiagnostic.baselinePage,1);
});

test("two adjacent named circuits can anchor a changed illustration in a fragment; one, unrelated or out-of-sequence circuits cannot", () => {
  const orig = {...sheet(drawing(88),"USB PORT MAP"), printedPage:10,printedTotal:200};
  const copy = {...orig,artwork:drawing(88,2)};
  const electrical = (num,title,tokens) => ({...sheet(undefined,title),printedPage:num,printedTotal:200,tokens});
  const prev = electrical(9,"CLOCK BUFFER",["U385","CLOCK_SYS_IN","CLOCK_SYS_OUT"]);
  const next = electrical(11,"USB HOST",["U488","USB_HOST_EN","USB_HOST_TX"]);
  const base = [prev,orig,next];
  const checked=(work,index=1) => matchCircuitPdfSheets(base,work)[index];
  assert.equal(checked([prev,copy,next]).reason,"artwork");
  for (const [work,i] of [[[copy,next],0],[[prev,copy],1],[[prev,copy,{...next,printedPage:12}],1],
    [[prev,copy,{...next,tokens:["U488"]}],1], [[prev,copy,{...next,tokens:["U488","NO_STUFF","SHEET_TITLE"]}],1]]) {
    const result = checked(work,i);
    assert.equal(result.page,null); assert.equal(result.candidateDiagnostic?.baselinePage,2);
  }
});
