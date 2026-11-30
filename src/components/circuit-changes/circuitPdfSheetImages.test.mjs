import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { jsPDF } from "jspdf";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const { loader } = require("../../../tests/support/renderHarness.cjs");
const { readCircuitPdfSheetImageEvidence } = loader({ mocks: {"pdfjs-dist": { OPS }} })("src/components/circuit-changes/circuitPdfSheetImages.ts");
const identity = (title, tokens = []) => ({ title, tokens, printedPage: null, printedTotal: null, isIndex: false });
const imagePixels = () => Uint8ClampedArray.from({length: 128 * 128 * 4}, (_,i) => i % 4 === 3 ? 255 : i % 197);
const pdf = async doc => getDocument({data: new Uint8Array(doc.output("arraybuffer")), useSystemFonts: true}).promise;

test("only large native artwork is inventoried; resizing the same RGB artwork retains its decoded-pixel identity", async () => {
  const doc = new jsPDF({ unit:"pt", format:[600,400], orientation:"landscape" });
  const pixels = imagePixels();
  const expectedHash = createHash("sha256").update(pixels).digest("hex");
  for (let i=0;i<4;i++) {
    if (i) doc.addPage();
    doc.text("SCHEMATIC", 32,35);
    const img = new Uint8ClampedArray(pixels);
    if (i===2) img[9]++;
    doc.addImage({data:img,width:128,height:128},"RGBA",50,55,i===1?300:400,225,"large-"+i);
    doc.addImage({data:img,width:128,height:128},"RGBA",560,360,15,15,"logo-"+i);
  }
  const source = await pdf(doc);
  let calls=0;
  const getPage = source.getPage.bind(source);
  source.getPage = async n => {calls++; return getPage(n);};
  try {
    const pages = [identity("I2C topology"),identity("Overall block"),identity("Bus map"),
      identity("Memory bypass", Array.from({length:60}, (_,i)=>"DDR_C0_DATA_"+i))];
    const result = await readCircuitPdfSheetImageEvidence(source,pages,new AbortController().signal);
    assert.equal(calls,3);
    for (const r of result.slice(0,3)) {assert.equal(r.state,"read");assert.equal(r.images.length,1);}
    assert.equal(result[0].images[0].sha256,expectedHash);
    assert.equal(result[1].images[0].sha256,expectedHash);
    assert.notEqual(result[2].images[0].sha256,expectedHash);
    assert.equal(result[3].state,"skipped");
    const box = result[0].images[0].box;
    assert.ok(Math.abs(box.x-50/600)<.001 && Math.abs(box.y-55/400)<.001 && Math.abs(box.width-400/600)<.001);
    assert.deepEqual(Object.keys(result[0].images[0]).sort(),["box","height","kind","sha256","width"]);
  } finally {await source.destroy();}
});

test("nested forms and rotated crop coordinates are respected; 1-bit row padding is excluded from the RGBA digest", async () => {
  const width=65,height=40,stride=Math.ceil(width/8);
  const data=Uint8Array.from({length:stride*height},(_,n)=>n%2?0xf0:0x0b);
  const rgba=Buffer.alloc(width*height*4);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const byte=data[y*stride+Math.floor(x/8)] & (1<<(7-(x%8))) ? 255 : 0;
    rgba.set([byte,byte,byte,255],4*(width*y+x));
  }
  const expected=createHash("sha256").update(rgba).digest("hex");
  const page={
    getViewport:()=>({width:200,height:400,convertToViewportPoint:(x,y)=>[y,x]}),
    getOperatorList:async()=>({
      fnArray:[OPS.paintFormXObjectBegin,OPS.transform,OPS.paintInlineImageXObject,OPS.paintFormXObjectEnd],
      argsArray:[[[1,0,0,1,20,8]],[220,0,0,100,0,0],[{kind:1,width,height,data}],[]]
    }),
  };
  const [result]=await readCircuitPdfSheetImageEvidence({numPages:1,getPage:async()=>page},[identity("Bus topology")]);
  assert.equal(result.images[0].sha256,expected);
  assert.equal(result.images[0].kind,"gray");
  assert.ok(Math.abs(result.images[0].box.width-.5)<.001 && Math.abs(result.images[0].box.height-.55)<.001);
  assert.ok(Math.abs(result.images[0].box.x-.04)<.001 && Math.abs(result.images[0].box.y-.05)<.001);
});

test("vectors, unavailable pages, indexes, and cancellation have distinct outcomes", async () => {
  const doc = new jsPDF(); doc.line(10,10,60,70);
  const source = await pdf(doc);
  try {
    const proxy = {numPages:3, getPage:n=>n===1?source.getPage(1):Promise.reject(new Error("unavailable"))};
    const result = await readCircuitPdfSheetImageEvidence(proxy,[identity("drawing"),identity("drawing"),{...identity("INDEX"),isIndex:true}]);
    assert.deepEqual(Array.from(result,x=>x.state),["read","unavailable","skipped"]);
    assert.ok(result.every(r=>r.images.length===0));
    const abort = new AbortController();abort.abort();
    await assert.rejects(readCircuitPdfSheetImageEvidence(proxy,[identity("drawing")],abort.signal), error=>error.name==="AbortError");
  } finally {await source.destroy();}
});
