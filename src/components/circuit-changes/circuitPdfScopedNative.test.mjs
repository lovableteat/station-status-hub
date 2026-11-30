import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { jsPDF } from "jspdf";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const load = require("../../../tests/support/renderHarness.cjs").loader();
const { readCircuitPdfRawSheetIdentities: read } = load("src/components/circuit-changes/circuitPdfSheetReader.ts");
const { matchCircuitPdfSheets: match } = load("src/components/circuit-changes/circuitPdfAlign.ts");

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

async function physical(sheets, total) {
  const doc = new jsPDF({unit:"pt",format:[1100,760],orientation:"landscape"});
  for(let n=0;n<sheets.length;n++) {
    if(n) doc.addPage();
    const sheet = sheets[n];
    if(!sheet) continue;
    doc.setFontSize(8); sheet.draw(doc);
    doc.setFontSize(10); doc.text("Sheet Title: "+sheet.title,710,686);
    doc.text(`Page ${sheet.printed} of ${total}`,855,710);
  }
  const source = await getDocument({data:new Uint8Array(doc.output("arraybuffer")),useSystemFonts:true}).promise;
  try {
    assert.equal(source.numPages,sheets.length);
    return await read(source,new AbortController().signal);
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
