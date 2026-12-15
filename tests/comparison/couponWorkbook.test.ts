import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { analyze, applyTargets, planCells } from "../../src/components/comparison/coupon/couponModel.ts";
import { fillCouponBook, readCouponBooks } from "../../src/components/comparison/coupon/couponWorkbook.ts";

Object.assign(globalThis, {DOMParser,XMLSerializer});

async function workbook(sheets: Record<string,string>) {
  const zip = new JSZip();
  const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const keys = Object.keys(sheets);
  zip.file("xl/workbook.xml", '<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+
    keys.map((name,i) => '<sheet name="'+name+'" r:id="rId'+i+'"/>').join("")+'</sheets></workbook>');
  zip.file("xl/_rels/workbook.xml.rels",'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    keys.map((_,i) => '<Relationship Id="rId'+i+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+i+'.xml"/>').join("")+'</Relationships>');
  keys.forEach((name,i) => zip.file("xl/worksheets/sheet"+i+".xml",'<worksheet xmlns="'+ns+'">'+sheets[name]+'</worksheet>'));
  zip.file("xl/sharedStrings.xml",'<sst xmlns="'+ns+'"><si><t>Net</t><r><t> List</t></r></si></sst>');
  zip.file("xl/vbaProject.bin","unchanged");
  return new File([await zip.generateAsync({type:"uint8array"})],"same_name.xlsm");
}
function row(n: number, cells: Record<string,string>, hidden = false) {
  return '<row r="'+n+'"'+(hidden ? ' hidden="1"' : '')+'>'+
    Object.entries(cells).map(([col,v]) => '<c r="'+col+n+'" '+
      (v.includes("<") ? v : 't="inlineStr"><is><t>'+v+'</t></is>')+'</c>').join("")+'</row>';
}
const source = [
  "TOP","L3","L12","BTM",
].map((s,i)=>({name:"TDR_"+s+"_50OHM",pins:[{ref:"U"+i,pin:"1"}]}));
const initial = analyze(source,[],()=>({spot:{page:1,x:.2,y:.3,width:.1,height:.1}}));

test("read a moved Netlist beyond row 40, merged bus, formula without cache, hidden rule and protected cells",async()=>{
  const [book] = await readCouponBooks(await workbook({
    "規則 V2": "<sheetData>"+
      row(48,{B:"Bus",D:"Bus Code",G:"Category"})+row(49,{AA:'t="s"><v>0</v>'})+
      row(51,{B:"Impedance Coupon",D:'><f>CONCAT(B51,G51)</f>',G:"50 Ω"})+
      row(52,{G:"85_T-B0ohm"},true)+row(53,{G:"90Ω",AA:'><f>A3</f>'})+
      row(54,{D:"IL_Coupon_85ohm_p1",AA:"keep"})+row(57,{B:"DDR",D:"DDR_50ohm",G:"50Ω"})+
      '</sheetData><mergeCells><mergeCell ref="B51:B53"/></mergeCells>',
  }));
  assert.equal(book.sheetName,"規則 V2");
  assert.deepEqual(book.targets.map(t=>[t.cell,t.kind,t.impedance,t.hidden,t.existing]),[
    ["AA51","impedance","50",false,""],["AA52","impedance","85_T-BO",true,""],
    ["AA53","impedance","90",false,"原有公式"],["AA54","loss","85",false,"keep"],
  ]);
  const cells=planCells(applyTargets(initial,book.targets),{});
  assert.equal(cells.get("AA51")?.length,4);
  const {blob}=await fillCouponBook(book,cells,"\n");
  const zip=await JSZip.loadAsync(await blob.arrayBuffer());
  assert.equal(await zip.file("xl/vbaProject.bin")!.async("string"),"unchanged");
  const [again]=await readCouponBooks(new File([blob],"copy.xlsm"));
  assert.equal(again.targets[0].existing,source.map(s=>s.name).join("\n"));
  assert.deepEqual(again.targets.slice(1),book.targets.slice(1));
});
test("replacing same-name templates uses new sheet and layer widths, no stale cells or hidden automatic assignments", async()=>{
  const [a] = await readCouponBooks(await workbook({"Physical Rule":
    "<sheetData>"+row(3,{D:"BusCode",J:"Netlist"})+row(139,{D:"ImpCoupon_50ohm_p1"})+"</sheetData>"}));
  const [b, c] = await readCouponBooks(await workbook({
    "Revised rules":"<sheetData>"+row(4,{B:"Topology",C:"Category",K:"Net Name",L:"Width"})+
      row(6,{L:"L1",M:"L10",N:"L3/L7"})+row(7,{L:"mil",M:"mil",N:"mil"})+
      row(83,{B:"Impedance Coupon",C:"50ohm"},true)+row(86,{B:"Impedance Coupon",C:"50ohm",L:"6.2",M:"6.2",N:"NA"})+"</sheetData>",
    "舊版":"<sheetData>"+row(1,{D:"BusCode",J:"Netlist"})+row(3,{D:"ImpCoupon_50ohm_p1"},true)+"</sheetData>",
  }));
  const oldPlan = applyTargets(initial,a.targets);
  assert.equal(planCells(oldPlan,{}).get("J139")?.length,4);
  const newPlan = applyTargets(oldPlan,b.targets);
  assert.deepEqual([...planCells(newPlan,{})],[["K86",["TDR_TOP_50OHM","TDR_BTM_50OHM"]]]);
  assert.deepEqual(newPlan.rows.map(r=>r.missingLayer).filter(Boolean),["L3","L12"]);
  assert.equal(planCells(applyTargets(newPlan,c.targets),{}).size,0);
  const back=applyTargets(newPlan,a.targets);
  assert.equal(planCells(back,{}).get("J139")?.length,4);
  assert.equal(back.rows.some(r=>r.missingLayer),false);
});
test("Stackup without a Netlist column reports the actual profile and a recovery step",async()=>{
  const raw=await workbook({Stackup:"<sheetData>"+row(11,{E:"85_T-BO",G:"Sim. Imp."})+row(12,{E:"Width"})+"</sheetData>"});
  await assert.rejects(readCouponBooks(raw),/85_T-BOΩ.*Netlist.*Layout Guide/);
});
