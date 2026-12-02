import React, {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {jsPDF} from 'jspdf';
import {CircuitPdfAiReview} from '../../src/components/circuit-changes/CircuitPdfAiReviewDialog';
import {openCircuitPdf} from '../../src/components/circuit-changes/pdfRender';
import '../../src/index.css';
const query=new URLSearchParams(window.location.search);
const multi=query.has('allPages');
// sameSheets: six sheets, the same page numbers in both versions; only sheets 2 and 5 differ (a renamed net and an extra wire).
const sameSheets=query.has('sameSheets');
// Five sheets whose 24 labels are redrawn. Sheet 1 has a wire gap, sheet 2 omits R204,
// sheets 3 and 4 swap a U30 label, and sheet 5 has only repositioned labels.
const redrawn=query.has('redrawn');
const terminalLabels=query.has('terminalLabels');
const legacyHistory=query.has('legacyHistory');
const denseLabels=query.has('denseLabels');
const savedHistoryKey='circuit-pdf-history-regression';
// movedBlock: three sheets of 140 labelled parts; on sheet 2 the new version draws the MCU block (a box with 16 pin names)
// higher up and to the left, and renames R910 to R920 (2026-11-24, the user's MCU1 sheet: 40 marks on one moved block);
// every sheet's title block names another company (「右下角的我要換成我們公司跟我這個作者，但他也報錯?」).
const movedBlock=query.has('movedBlock');
// Waits short enough for a test; the rules (attempts, shared network waits, stop after three failures) are the real ones.
const quickPolicy={attempts:3,answerAttempts:2,backoffMs:[150,150],networkWaitsMs:[400,400,400],stopAfterFailures:3,saveBackoffMs:[100,100],maxProviderWaitMs:60000};
window.__circuitAiQA={mode:'normal',calls:[],rows:[],saves:0,saveFail:false,failPages:[],failOnce:[],networkDown:0,saveFailPages:[],slowPages:[],loads:[],saveRecords:[],loadAll:0};
// For report checks: synthetic PDFs of several pages, and ExcelJS as the report loads it.
window.__circuitAiQA.make={pdf:(label,count)=>openCircuitPdf(makePdf(label,count)),excel:()=>import('exceljs')};
function makePdf(label,count=1) {const file=new jsPDF({unit:'pt',format:[600,400],orientation:'landscape'});for(let page=1;page<=count;page++){if(page>1)file.addPage();file.setFontSize(18);file.text(`QA schematic - CON2A A1 - page ${page}`,30,35);file.setFontSize(12);file.text(label,80,130);file.line(80,150,470,150);file.rect(470,110,80,100);file.text('A1',480,150);}return file.output('arraybuffer');}
function makeSheets(changed) {const file=new jsPDF({unit:'pt',format:[600,400],orientation:'landscape'});for(let page=1;page<=6;page++){if(page>1)file.addPage();const edit=changed&&(page===2||page===5);file.setFontSize(18);file.text(`QA sheet ${page} OF 6`,30,35);file.setFontSize(12);file.text(edit?`NET_${page}_NEW`:`NET_${page}`,80,130);file.line(80,150,470,150);file.rect(470,110,80,100);file.text(`U${page}`,480,150);if(edit)file.line(120,260,300,260);}return file.output('arraybuffer');}
function makeMovedBlock(moved) {const file=new jsPDF({unit:'pt',format:[600,400],orientation:'landscape'});for(let page=1;page<=3;page++){if(page>1)file.addPage();file.setFontSize(7);for(let i=0;i<140;i++){const x=20+(i%10)*32,y=48+Math.floor(i/10)*21;file.text(`C${page}${String(i).padStart(3,'0')}`,x,y);file.line(x,y+6,x+30,y+6);}file.text(page===2&&moved?'R920':'R910',40,360);file.setFontSize(6);file.text(moved?'PEGATRON Corp.':'NVIDIA Corporation',540,362);file.text('Title',515,373);file.text('Size',515,384);file.text('Rev',585,384);file.text('Date:',515,395);file.text('Sheet',560,395);file.setFontSize(7);if(page===2){const dx=moved?-70:0,dy=moved?-60:0;file.rect(425+dx,110+dy,70,200);for(let i=0;i<16;i++){file.text(`PIO1_${i}`,430+dx,122+dy+i*12);file.line(495+dx,120+dy+i*12,515+dx,120+dy+i*12);}}}return file.output('arraybuffer');}
function makeRedrawn(redraw) {
  const file = new jsPDF({ unit: 'pt', format: [600, 400], orientation: 'landscape' });
  const x = value => redraw ? value * 0.85 + 40 : value;
  const y = value => redraw ? value * 0.85 + 30 : value;
  for (let page = 1; page <= 5; page++) {
    if (page > 1) file.addPage();
    file.setFontSize(7);
    for (let i = 0; i < 24; i++) {
      const name = i % 2 ? `NET_${page}_${i}` : `R${page}${String(i).padStart(2, '0')}`;
      if (redraw && page === 2 && name === 'R204') continue;
      const left = 60 + i % 6 * 80, top = 70 + Math.floor(i / 6) * 60;
      file.text(name, x(left), y(top));
      if (page !== 5) file.line(x(left - 10), y(top + 8), x(left + 50), y(top + 8));
    }
    if (page === 1) {
      // Same 24 readable names, but the working drawing has a real gap from x=194 to x=206.
      file.line(x(170), y(300), x(redraw ? 194 : 230), y(300));
      if (redraw) file.line(x(206), y(300), x(230), y(300));
    }
    if (redraw ? page === 4 : page === 3) file.text('U30', x(300), y(330));
  }
  return file.output('arraybuffer');
}
function makeTerminalLabels(working) {
  const file = new jsPDF({unit:'pt',format:[600,400],orientation:'landscape'});
  file.setFont('courier'); file.setFontSize(10);
  for (const [row, label] of (working ? ['14','13'] : ['13','14']).entries()) {
    const y = 90 + row * 12;
    file.line(120,y+2,290,y+2); file.text(label,145,y);
  }
  file.line(120,180,290,180); file.line(120,192,290,192);
  file.text('101',145,working?190:178);
  if (working) {
    file.text('K1',360,140);
    // Distinct font objects force two PDF text runs, touching within the reconstruction tolerance.
    file.setFont('helvetica'); file.text('2',372.2,140);
  } else file.text('K12',360,140);
  return file.output('arraybuffer');
}
function makeDenseLabels(working) {
  const file = new jsPDF({unit:'pt',format:[600,400],orientation:'landscape'});
  file.setFont('courier'); file.setFontSize(4);
  for(let i=0;i<248;i++) {
    const x=16+Math.floor(i/16)*35, y=15+(i%16)*20;
    file.text(`CPU_${String(i+1).padStart(3,'0')}_${working?'N':'P'}`,x,y);
    file.line(x,y+3,x+28,y+3);
    file.text(`R${i+1000}`,x,y+8);
    file.text(`U${i+2000}`,x,y+14);
  }
  return file.output('arraybuffer');
}
function App(){const[open,setOpen]=useState(false),[pair,setPair]=useState(null),[rows,setRows]=useState(()=>{
  if (!legacyHistory && !denseLabels) return [];
  const saved = JSON.parse(localStorage.getItem(savedHistoryKey) ?? '[]');
  window.__circuitAiQA.rows = saved;
  return saved;
}),[readOnly,setReadOnly]=useState(false);
useEffect(()=>{let current=true;Promise.all(denseLabels?[openCircuitPdf(makeDenseLabels(false)),openCircuitPdf(makeDenseLabels(true))]:terminalLabels?[openCircuitPdf(makeTerminalLabels(false)),openCircuitPdf(makeTerminalLabels(true))]:movedBlock?[openCircuitPdf(makeMovedBlock(false)),openCircuitPdf(makeMovedBlock(true))]:redrawn?[openCircuitPdf(makeRedrawn(false)),openCircuitPdf(makeRedrawn(true))]:sameSheets?[openCircuitPdf(makeSheets(false)),openCircuitPdf(makeSheets(true))]:[openCircuitPdf(makePdf('PCIE_RX_P',multi?5:1)),openCircuitPdf(makePdf('PCIE_RX_N',multi?5:1))]).then(([official,working])=>{window.__circuitAiQA.pdfs={official,working};if(current)setPair({official,working})});return()=>{current=false}},[]);
async function save(report){const qa=window.__circuitAiQA;if(qa.saveFail||qa.saveFailPages.includes(report.workingPage))throw Error('QA 模擬儲存失敗');qa.saves++;qa.saveRecords.push({id:report.id,key:report.key,workingPage:report.workingPage,officialPage:report.officialPage,source:report.source,modelLabel:report.modelLabel,findings:report.findings.length});setRows(current=>{const next=[...current.filter(item=>item.id!==report.id),structuredClone(report)];qa.rows=next;if(legacyHistory||denseLabels)localStorage.setItem(savedHistoryKey,JSON.stringify(next));return next});}
return <div className="min-h-screen bg-background p-4 text-foreground"><p>AI 逐頁初審隔離驗證 · 合成 PDF、模擬 provider、無正式資料寫入</p><button disabled={!pair} onClick={()=>setOpen(true)}>開啟本頁 AI 初審</button><button onClick={()=>setReadOnly(!readOnly)}>切換檢視權限</button><CircuitPdfAiReview open={open} onOpenChange={setOpen} focusFinding={query.get('focus') || undefined} disabled={readOnly} userName="QA 工程師" batchPolicy={quickPolicy} official={pair?{id:'official-v1',name:'官方基準 V1.pdf',page:multi?2:1,pdf:pair.official}:null} working={pair?{id:'work-v2',name:'工作版本 V2.pdf',page:1,pdf:pair.working}:null} savedReport={rows.filter(item=>item.workingPage===1).at(-1)??null} previousReports={rows} onSave={save} allPages={{officialOffset:multi?1:0,onLoadPage:async page=>{window.__circuitAiQA.loads.push(page)},onSave:save,...(sameSheets||redrawn||movedBlock||legacyHistory||denseLabels?{onLoadAll:async()=>{window.__circuitAiQA.loadAll++;return structuredClone(window.__circuitAiQA.rows)}}:{})}}/></div>}
createRoot(document.getElementById('root')).render(<App/>);
