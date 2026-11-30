import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { jsPDF } from "jspdf";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const load = require("../../../tests/support/renderHarness.cjs").loader({mocks:{"pdfjs-dist":{OPS}}});
const { readCircuitPdfRawSheetIdentities: read } = load("src/components/circuit-changes/circuitPdfSheetReader.ts");
const { matchCircuitPdfSheets: match } = load("src/components/circuit-changes/circuitPdfAlign.ts");
const { projectPairEvidence } = load("src/components/circuit-changes/circuitPdfPairEvidence.ts");

// Synthetic pin table. Equal package ball/pin coordinates do not establish the CPU that owns the memory bus.
function memory(cpu, printed, frameCpu = cpu) {
  return { printed, title: `CPU${frameCpu} DDR CHANNEL 3`, draw(pdf) {
    pdf.text("G"+(cpu+1),65,159);
    const fixed = [["D95","DDR_XM3_B0D0","SOCAMM6_0_DQ1_4"],["E96","DDR_XM3_B0D1","SOCAMM6_0_DQ1_5"],
      ["C98","DDR_XM3_B0D2","SOCAMM6_0_DQS1_P"]];
    for(let row=0;row<45;row++) {
      const ball = fixed[row]?.[0] ?? ["AF","AG","DG","AB","DH"][row%5]+(51+row);
      const pin = fixed[row]?.[1] ?? "DDR_XM3_B"+row+"D0";
      const route = fixed[row]?.[2] ?? (row<24 ? "SOCAMM"+(4+row%3)+"_0_"+(row%4 === 0 ? "CA_" : "DQ1_")+row : null);
      const y=180+row*8;
      pdf.text(ball,65,y); pdf.text(pin,145,y);
      if (route) pdf.text(`C${cpu}_${route}`,365,y);
      pdf.text("BJ"+(33+row),775,y);
    }
  }};
}
const power = {printed:120,title:"CPU1 PWR CPUVDD",draw(pdf) {
  pdf.text("C1_SOCVDD_SENSE",85,230);pdf.text("C1_SOCVDD_GND_SENSE",85,247);pdf.text("U6201",85,264);
}};

async function physical(sheets, total, failure, withImages = false) {
  const doc = new jsPDF({unit:"pt",format:[1100,760],orientation:"landscape"});
  for(let n=0;n<sheets.length;n++) {
    if(n) doc.addPage();
    const sheet = sheets[n];
    if(!sheet) continue;
    doc.setFontSize(8); sheet.draw(doc);
    doc.setFontSize(10);
    if (sheet.title) doc.text("Sheet Title: "+sheet.title,710,686);
    if (sheet.printed) doc.text(`Page ${sheet.printed} of ${total}`,855,710);
  }
  const source = await getDocument({data:new Uint8Array(doc.output("arraybuffer")),useSystemFonts:true}).promise;
  try {
    assert.equal(source.numPages,sheets.length);
    const proxy = failure ? {numPages:source.numPages, getPage: async n => {
      const page = await source.getPage(n);
      if (n !== failure.page) return page;
      return {getViewport:opts=>page.getViewport(opts),getTextContent:()=>{
        if(failure.remaining-- > 0) throw Error("synthetic PDF text decoder failure");
        return page.getTextContent();
      }};
    }} : source;
    const signal = new AbortController().signal;
    const raw = await read(proxy,signal,n=>failure?.errors.push(n));
    if (!withImages) return raw;
    const { readCircuitPdfSheetImageEvidence } = load("src/components/circuit-changes/circuitPdfSheetImages.ts");
    const images = await readCircuitPdfSheetImageEvidence(source,raw,signal);
    return raw.map((sheet,index)=>({...sheet,artwork: images[index].images[0]?.signature}));
  } finally {await source.destroy();}
}

test("independently uploaded native memory excerpts with a copied CPU0 frame retain CPU1 as a review candidate", async () => {
  const cpu0 = memory(0,82), cpu1 = memory(1,132), copied = memory(1,132,0);
  const officialSheets = Array(132).fill(null);
  officialSheets[81]=cpu0; officialSheets[119]={...power,title:"CPU1 PWR SOCVDD"}; officialSheets[131]=cpu1;
  const full = await physical(officialSheets,374);
  const missing = await physical(officialSheets.slice(0,131),374);
  assert.equal(full[81].titleSource,"field");assert.equal(full[131].titleSource,"field");
  assert.ok(full[81].tokens.includes("G1") && full[131].tokens.includes("G2"));
  assert.ok(full[81].tokens.includes("C0_SOCAMM6_0_DQ1_4"));
  assert.ok(full[131].tokens.includes("C1_SOCAMM6_0_DQ1_4"));
  for (const sheets of [[copied],[copied,power],[power,copied]]) {
    const source = await physical(sheets,185), target = sheets.indexOf(copied);
    const raw = source[target];
    assert.equal(raw.printedPage,132);assert.equal(raw.title,"CPU0 DDR CHANNEL 3");
    assert.equal(raw.titleSource,"field");
    assert.ok(["C98","D95","E96","G2","DDR_XM3_B0D0","C1_SOCAMM6_0_DQS1_P"].every(name=>raw.tokens.includes(name)));
    const matches = match(full,source), actual = matches[target];
    assert.equal(actual.page,null,"the CPU0 frame contradicts the CPU1 pin-to-net table");
    assert.equal(actual.candidateDiagnostic?.baselinePage,132,"CPU1 electrical evidence must rank above the copied CPU0 frame");
    assert.match(actual.candidateDiagnostic.reason,/CPU1|C1_SOCAMM/);
    if (sheets.length > 1) {
      const powerMatch = matches[sheets.indexOf(power)];
      assert.ok(powerMatch.page === null || powerMatch.page === 120,"a neighbouring power page must not consume either memory candidate");
    }
    assert.equal(match(missing,source)[target].page,null,"physically removing B132 must not promote B82");
  }
  const controls = await physical([cpu1,cpu0],185);
  assert.deepEqual(Array.from(match(full,controls),row=>row.page),[132,82],"both CPU instances still pair when printed frames and circuits agree");
});

test("a permanent PDF text-read failure may hide the owner's circuit, while a successful empty page cannot", async () => {
  const title="MODULE CLOCK INPUT";
  const clock=(printed,extra)=>({title,printed,draw(pdf){
    ["U447","R508","R545","C558","MODULE_CLK_IN","MODULE_CLK_OUT","MODULE_CLK_EN",extra].forEach((word,i)=>pdf.text(word,200,180+16*i));
  }});
  const clock1=clock(2,"TRIM_BUS"), clock2=clock(3,"TRIM_BUS2");
  const toc={title:"TABLE OF CONTENTS",printed:1,draw(pdf){
    pdf.setFontSize(16);pdf.text("TABLE OF CONTENTS",60,55);
    pdf.setFontSize(9);pdf.text("Page",60,150);pdf.text("Description",150,150);
    [title,title,"POWER MONITOR","FAN CONTROL"].forEach((name,i)=>{
      pdf.text(String(i+2),60,180+i*20);pdf.text(name,150,180+i*20);
    });
  }};
  const extra=n=>({title:n===4?"POWER MONITOR":"FAN CONTROL",printed:n,draw(pdf){pdf.text(n===4?"POWER_PGOOD":"FAN_PWM",160,330);}});
  const book=[toc,clock1,clock2,extra(4),extra(5)];
  const src = await physical([clock2],5);
  const baseError={page:3,remaining:Infinity,errors:[]};
  const damaged = await physical(book,5,baseError);
  assert.equal(damaged[0].isIndex,true);
  assert.ok(damaged[0].contentsEntries.some(row=>row.first===3 && row.title===title));
  assert.deepEqual(baseError.errors,[3]);
  const missingOwner=match(damaged,src)[0];
  assert.equal(missingOwner.page,null,"B3's text could not be read; its near-twin B2 must not take ownership");
  assert.equal(missingOwner.reason,"unreadable");
  assert.match(projectPairEvidence(1,null,missingOwner).reasonText,/基準版 PDF 第 3 頁/);
  const workingError={page:2,remaining:Infinity,errors:[]};
  const brokenWork=await physical([clock1,clock2],5,workingError);
  const healthy=await physical([clock2],5);
  assert.deepEqual(workingError.errors,[2]);
  const reverse=match(healthy,brokenWork);
  assert.equal(reverse[0].page,null,"an unreadable W2 may own B1; the similar W1 must remain unconfirmed");
  assert.equal(reverse[1].page,null,"the unreadable sheet itself must never become a confirmed match");
  assert.match(projectPairEvidence(1,null,reverse[0]).reasonText,/比對版 PDF 第 2 頁/);
  const once={page:3,remaining:1,errors:[]};
  const retried=await physical(book,5,once);
  assert.deepEqual(once.errors,[]);
  assert.ok(retried[2].tokens.includes("TRIM_BUS2"));
  const blank=await physical([null,clock2],5);
  assert.equal(blank[0].tokens.length,0);
  assert.equal(match(healthy,blank)[1].page,1,"a normal empty sheet must not suspend a sound neighbouring match");

  const pixels = Uint8ClampedArray.from({length:360*270*4},(_,i)=>i%4 === 3 ? 255 : (i*73)%251);
  const art = {title:"CONTROL ROUTING MAP",printed:3,draw(pdf) {
    pdf.addImage({data:pixels,width:360,height:270},"RGBA",80,100,850,450);
  }};
  const raster = await physical([{...art,title:"",printed:null},clock1],5,undefined,true);
  assert.ok(raster[0].artwork?.sha256);
  assert.equal(raster[0].tokens.length,0);
  assert.equal(raster[0].textReadFailedPage,undefined);
  const labelled = await physical([art,clock1],5,undefined,true);
  const failedArt = await physical([art,clock1],5,{page:1,remaining:Infinity,errors:[]},true);
  assert.equal(failedArt[0].artwork?.sha256,raster[0].artwork.sha256);
  assert.equal(failedArt[0].textReadFailedPage,1);
  assert.equal(match(labelled,raster)[1].page,2);
  assert.ok(match(labelled,failedArt).every(row=>row.page===null && row.reason==="unreadable"));
  assert.ok(match(failedArt,labelled).every(row=>row.page===null && row.reason==="unreadable"));
});
