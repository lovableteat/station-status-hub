import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
const require = createRequire(import.meta.url);
const { React, create, act, loader, browser } = require("../../../tests/support/renderHarness.cjs");
const { mergeCircuitPdfRegistry, normalizeCircuitPdfRegistry } = loader()("src/components/circuit-changes/circuitPdf.ts");

const pdfFile = (name, pages, size) => {
  const file = new File([`%PDF-1.4 pages=${pages}`], name, { type: "application/pdf", lastModified: Date.parse("2026-11-01T01:00:00Z") });
  return size ? Object.defineProperty(file, "size", { value: size }) : file;
};
const doc = (id, date, extra = {}) => ({ id, name: `${id}.pdf`, date, label: "", path: `circuit-pdf/qa/${id}.pdf`, localOnly: false, size: 20, pages: 12,
  uploadedAt: `${date}T01:00:00.000Z`, uploadedBy: "qa-A", uploadedByName: "QA", updatedAt: `${date}T01:00:00.000Z`, ...extra });
const json = value => JSON.parse(JSON.stringify(value));
const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

/** The hook with an in-memory store standing in for the shared row and the PDF bucket. */
async function mount({ stored = null, props: overrides = {}, store: shared, localPosition, pageTokens, openPdf, mocks: extra = {} } = {}) {
  const window = browser();
  if (localPosition) window.localStorage.setItem(`circuit-pdf-position:v1:${overrides.userId || "qa-A"}:board`, JSON.stringify(localPosition));
  const store = shared || { row: stored, saves: [], uploads: [], removed: [], failNext: null, files: new Map() };
  const storage = {
    loadCircuitPdfRegistry: async () => normalizeCircuitPdfRegistry(json(store.row)),
    saveCircuitPdfRegistry: async (_series, change) => {
      if (store.failNext) { const error = store.failNext; store.failNext = null; throw error; }
      const next = change(normalizeCircuitPdfRegistry(json(store.row)));
      store.row = json(next); store.saves.push(json(next)); return next;
    },
    uploadCircuitPdf: async (_series, id, file) => { const path = `circuit-pdf/qa/${id}.pdf`; store.uploads.push(path); store.files.set(path, file); return path; },
    downloadCircuitPdf: async path => { await store.hold?.[path]; const file = store.files.get(path); if (!file) throw new Error("missing"); return file.arrayBuffer(); },
    removeCircuitPdfFile: async path => { store.removed.push(path); },
  };
  const render = {
    isPdfFile: async file => /\.pdf$/.test(file.name),
    openCircuitPdf: openPdf ?? (async bytes => {
      const pages = Number(/pages=(\d+)/.exec(new TextDecoder().decode(bytes))?.[1] || 1);
      return { numPages: pages, destroy: async () => {}, getPage: async n => ({
        getViewport: () => ({width:1000,height:1000,convertToViewportPoint:(x,y)=>[x,1000-y]}),
        getTextContent: async () => ({items:(pageTokens?.(pages,n) ?? []).map((str,i)=>({str,width:50,height:10,transform:[10,0,0,10,200,700-i*40]}))}),
      }) };
    }),
  };
  const officialStorage = {
    loadCircuitPdfOfficial: async () => store.official || null,
    saveCircuitPdfOfficial: async (_series, documentId) => {
      if (store.failOfficial) throw store.failOfficial;
      const document = store.row.documents.find(row => row.id === documentId);
      store.official = { documentId, document: json(document), revision: (store.official?.revision || 0) + 1, at: new Date().toISOString(), by: "qa-A", byName: "QA" }; return store.official;
    },
  };
  const load = loader({ window, mocks: { "./pdfStorage": storage, "./pdfRender": render, "./officialPdfStorage": officialStorage, "pdfjs-dist": { OPS }, ...extra }, globals: { File, Blob, TextDecoder, Error, localStorage: window.localStorage } });
  const { useCircuitPdfs } = load("src/components/circuit-changes/useCircuitPdfs.ts");
  let latest, root, props = { open: true, seriesId: "board", canEdit: true, userId: "qa-A", userName: "QA", ...overrides };
  function Probe(value) { latest = useCircuitPdfs(value); return null; }
  await act(async () => { root = create(React.createElement(Probe, props)); });
  await wait(5);
  return { get model() { return latest; }, store, window,
    update: async patch => { props = { ...props, ...patch }; await act(async () => root.update(React.createElement(Probe, props))); await wait(5); },
    unmount: () => act(() => root.unmount()) };
}

test("uploading a PDF records a dated version at once and opens it on the page this person reached on the board", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("old", "2026-11-08")], pages: {}, positions: { "qa-A": { documentId: "old", page: 9, at: "2026-11-08T09:00:00.000Z" } } } });
  try {
    assert.equal(view.model.active.id, "old", "it opens the version this person was reading");
    await act(async () => { await view.model.upload(pdfFile("Vera_SCH_20261109.pdf", 12)); });
    assert.equal(view.store.saves.length, 1, "the new version is saved straight away, not after a delay");
    const added = view.store.row.documents.find(row => row.id !== "old");
    assert.equal(added.date, "2026-11-09"); assert.equal(added.pages, 12); assert.equal(added.uploadedByName, "QA");
    assert.equal(view.store.uploads.length, 1);
    assert.equal(view.model.active.id, added.id);
    assert.equal(view.model.page, 9, "today's PDF continues at yesterday's page");
  } finally { await view.unmount(); }
});

test("page marks wait a moment and are then saved together, merged with what a colleague saved meanwhile", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("d1", "2026-11-09")], pages: {}, positions: {} } });
  try {
    act(() => { view.model.setChecked(3, true); view.model.setChecked(4, true); });
    assert.equal(view.store.saves.length, 0, "nothing is written on every click");
    view.store.row.pages = { 10: { checked: true, at: "2026-11-09T05:00:00.000Z", by: "qa-B", byName: "B", documentId: "d1" } };
    await wait(1100);
    assert.equal(view.store.saves.length, 1);
    assert.deepEqual(Object.keys(view.store.row.pages).sort((a, b) => a - b), ["3", "4", "10"]);
    assert.equal(view.store.row.pages[3].by, "qa-A"); assert.equal(view.store.row.pages[3].documentId, "d1");
    assert.equal(view.model.registry.pages[10].by, "qa-B", "the colleague's mark appears here after the save");
  } finally { await view.unmount(); }
});

test("a failed save keeps the marks on screen and sends them with the next save", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("d1", "2026-11-09")], pages: {}, positions: {} } });
  try {
    view.store.failNext = new Error("offline");
    act(() => view.model.setChecked(2, true));
    await wait(1100);
    assert.match(view.model.error, /PDF 清單和進度還沒存進系統.*你的變更還留在畫面上.*交給管理者：offline/);
    assert.equal(view.model.registry.pages[2].checked, true, "the mark stays on screen");
    act(() => view.model.setChecked(5, true));
    // The reading-position save may push the next save back by its own short delay.
    await wait(2600);
    assert.deepEqual(Object.keys(view.store.row.pages).sort(), ["2", "5"], "the earlier mark goes out with the next save");
    assert.equal(view.model.error, "");
  } finally { await view.unmount(); }
});

test("a view-only account reads the PDFs and progress but never writes", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("d1", "2026-11-09")], pages: { 1: { checked: true, at: "2026-11-09T01:00:00.000Z", by: "qa-B", byName: "B", documentId: "d1" } }, positions: {} }, props: { canEdit: false, userId: "viewer" } });
  try {
    assert.equal(view.model.documents.length, 1);
    act(() => { view.model.setChecked(2, true); view.model.goTo(4); view.model.updateDocument("d1", { label: "x" }); });
    await assert.rejects(async () => { await act(async () => { await view.model.upload(pdfFile("x.pdf", 2)); }); }, /這個帳號在這裡只能看，不能上傳 PDF/);
    await wait(1700);
    assert.equal(view.store.saves.length, 0);
    assert.equal(view.model.registry.pages[2], undefined);
    assert.ok(JSON.parse(view.window.localStorage.getItem("circuit-pdf-position:v1:viewer:board")).page === 4, "the reading position is kept in this browser only");
  } finally { await view.unmount(); }
});

test("a PDF over 50 MB opens here without being uploaded, and another visit asks for the same file", async () => {
  const store = { row: null, saves: [], uploads: [], removed: [], failNext: null, files: new Map() };
  const big = pdfFile("Vera_SCH_20261110.pdf", 30, 51 * 1024 * 1024);
  const first = await mount({ store });
  try {
    await act(async () => { await first.model.upload(big); });
    const row = store.row.documents[0];
    assert.equal(row.localOnly, true); assert.equal(row.path, ""); assert.equal(store.uploads.length, 0);
    assert.match(row.sha256, /^[0-9a-f]{64}$/);
    assert.match(first.model.error, /50 MB/);
    assert.equal(first.model.activePdf.numPages, 30, "it is open on this computer");
  } finally { await first.unmount(); }
  const other = await mount({ store });
  try {
    assert.equal(other.model.needsLocalFile, true, "another browser has no copy of the file");
    await assert.rejects(async () => { await act(async () => { await other.model.openLocal(pdfFile("other.pdf", 30, 1000)); }); }, /你選的檔案大小和「Vera_SCH_20261110\.pdf」不一樣/);
    const substituted = new File(["%PDF-1.5 pages=30"], big.name, { type: big.type });
    Object.defineProperty(substituted, "size", { value: big.size });
    await assert.rejects(async () => { await act(async () => { await other.model.openLocal(substituted); }); }, /你選的 PDF 內容和「Vera_SCH_20261110\.pdf」不一樣，不是當初上傳的那個檔/);
    assert.equal(other.model.activePdf, null);
    assert.equal(other.model.needsLocalFile, true);
    await act(async () => { await other.model.openLocal(big); });
    assert.equal(other.model.activePdf.numPages, 30);
    assert.equal(other.model.localIdentityWarning, undefined);
  } finally { await other.unmount(); }
});

test("archiving a version hides it but preserves its original, and it can be restored", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("new", "2026-11-09"), doc("old", "2026-11-08", { pages: 6 })], pages: {}, positions: {} } });
  try {
    assert.equal(view.model.active.id, "new", "with nothing read yet the newest drawing date opens");
    act(() => view.model.goTo(8));
    act(() => view.model.select("old"));
    assert.equal(view.model.active.id, "old"); assert.equal(view.model.page, 6, "a shorter version opens at its last page");
    act(() => { assert.equal(view.model.show("new", 3), true); });
    assert.equal(view.model.active.id, "new"); assert.equal(view.model.page, 3);
    act(() => { assert.equal(view.model.show("missing", 2), false); });
    await act(async () => { await view.model.removeDocument("new"); });
    assert.deepEqual(view.store.removed, [], "archiving never deletes the PDF original");
    assert.ok(view.store.row.documents.find(row => row.id === "new").removedAt);
    await wait(10);
    assert.equal(JSON.stringify(view.model.documents.map(row => row.id)), JSON.stringify(["old"]));
    assert.equal(view.model.active.id, "old");
    const stale = mergeCircuitPdfRegistry(normalizeCircuitPdfRegistry(view.store.row), normalizeCircuitPdfRegistry({ version: 1, documents: [doc("new", "2026-11-09")], pages: {}, positions: {} }));
    assert.ok(stale.documents.find(row => row.id === "new").removedAt, "an old copy of the list cannot bring it back");
    await act(async () => { await view.model.restoreDocument("new"); });
    assert.ok(!view.store.row.documents.find(row => row.id === "new").removedAt);
    assert.equal(view.model.documents.length, 2);
  } finally { await view.unmount(); }
});

test("an explicit official PDF stays pinned across uploads, groups and reopening", async () => {
  const view = await mount({ stored: { version: 1, documents: [doc("official", "2026-11-08"), doc("working", "2026-11-09")], pages: {}, positions: {} } });
  try {
    assert.equal(view.model.official, null, "an existing PDF is never guessed to be the official version");
    await act(async () => { await view.model.setOfficial("official"); });
    assert.equal(view.store.official.documentId, "official");
    assert.equal(view.model.compare.id, "official");
    act(() => { view.model.goTo(7); view.model.setCompareOffset(-2); });
    assert.equal(view.model.officialPage, 5);
    await act(async () => { await view.model.upload(pdfFile("working_20261110.pdf", 14)); });
    assert.equal(view.model.official.id, "official");
    assert.equal(view.model.compare.id, "official", "the newly uploaded working version compares against the same baseline");
    act(() => { view.model.goTo(14); });
    assert.equal(view.model.officialPage, 0, "an added working page must not silently compare against the official last page");
    assert.equal(view.model.comparePage, 0, "the reference canvas must require an explicit mapping too");
    act(() => { view.model.setCompareOffset(-2); });
    assert.equal(view.model.officialPage, 12, "the user can explicitly match a differently numbered page");
    assert.equal(view.store.row.documents.length, 3);
    assert.equal(view.store.row.official, undefined, "the unprotected preference row does not choose the official version");
    await assert.rejects(async () => { await act(async () => { await view.model.removeDocument("official"); }); }, /這份是官方版本，不能直接刪/);
    await view.update({ open: false }); await view.update({ open: true });
    assert.equal(view.model.official.id, "official");
    const baseline = json(view.model.official);
    Object.assign(view.store.row.documents.find(row => row.id === "official"), { path: "circuit-pdf/qa/substituted.pdf", pages: 1, removedAt: "2026-11-10T00:00:00.000Z", updatedAt: "2026-11-10T00:00:00.000Z" });
    await act(async () => { await view.model.reload(); });
    assert.equal(JSON.stringify(view.model.official), JSON.stringify(baseline), "legacy metadata cannot substitute or hide the protected official original");
    assert.equal(view.model.compare.path, baseline.path, "comparison opens the canonical original too");
    assert.equal(view.model.documents.find(row => row.id === "official").pages, 12);
    view.store.failOfficial = new Error("conflict");
    await assert.rejects(async () => { await act(async () => { await view.model.setOfficial("working"); }); }, /conflict/);
    assert.equal(view.model.official.id, "official", "a failed pin leaves the current official version unchanged");
  } finally { await view.unmount(); }
});

test("viewers cannot pin a baseline, and a local-only PDF cannot become a shared baseline", async () => {
  const viewer = await mount({ props: { canEdit: false } });
  try { await assert.rejects(async () => { await act(async () => { await viewer.model.setOfficial("any"); }); }, /這個帳號在這裡只能看，不能換官方版本/); } finally { await viewer.unmount(); }
  const editor = await mount();
  try {
    await act(async () => { await editor.model.upload(pdfFile("large.pdf", 2, 51 * 1024 * 1024)); });
    await assert.rejects(async () => { await act(async () => { await editor.model.setOfficial(editor.model.active.id); }); }, /系統裡沒有存檔，所以不能當官方版本/);
    assert.equal(editor.model.official, null);
  } finally { await editor.unmount(); }
});

test("the selected baseline survives a right-side change and swapping reverses the page mapping", async () => {
  const documents = [doc("official", "2026-11-07"), doc("work-a", "2026-11-08"), doc("work-b", "2026-11-09", { pages: 15 })];
  const view = await mount({ stored: { version: 1, documents, pages: {}, positions: {} } });
  try {
    assert.equal(view.model.compare.id, "work-a", "AI comparison has a usable default before pinning an official file");
    await act(async () => view.model.setOfficial("official"));
    act(() => view.model.setCompare("work-a"));
    act(() => view.model.select("official"));
    assert.equal(view.model.compare.id, "work-a");
    act(() => view.model.select("work-b"));
    assert.equal(view.model.compare.id, "work-a");
    act(() => view.model.setCompare("work-b"));
    assert.equal(view.model.compare.id, "work-a", "the same source cannot occupy both sides");
    act(() => view.model.goTo(15));
    assert.equal(view.model.comparePage, 0, "an unmatched baseline page is not clamped to the last page");
    act(() => { view.model.goTo(7); view.model.setCompareOffset(-2); });
    act(() => view.model.swapComparison());
    assert.deepEqual([view.model.compare.id, view.model.comparePage, view.model.active.id, view.model.page], ["work-b", 7, "work-a", 5]);
    assert.equal(view.model.compareOffset, 2);
    assert.equal(view.model.official.id, "official");
  } finally { await view.unmount(); }
});

test("both selected local PDFs can be reopened from their matching files", async () => {
  const files = [pdfFile("pair-a.pdf", 6, 80), pdfFile("pair-b.pdf", 7, 90)];
  const documents = files.map((file, index) => doc(`local-pair-${index}`, `2026-11-0${8 + index}`, { localOnly: true, path: "", size: file.size, pages: 6 + index }));
  const view = await mount({ stored: { version: 1, documents, pages: {}, positions: {} } });
  try {
    assert.match(view.model.openError, /local-pair-1\.pdf/);
    await act(async () => view.model.openLocal(files[1]));
    assert.match(view.model.openError, /local-pair-0\.pdf/);
    await act(async () => view.model.openLocal(files[0]));
    assert.equal(view.model.openError, "");
    assert.equal(view.model.comparePdf.numPages, 6);
    assert.equal(view.model.activePdf.numPages, 7);
    assert.match(view.model.localIdentityWarning, /所以只能看圖和以前的紀錄，不能重新比對/);
    assert.ok(view.store.row.documents.every(row => !row.sha256), "a reselected file cannot establish the original legacy bytes");
  } finally { await view.unmount(); }
});
test("the reading position this browser kept wins when it is newer than the shared one", async () => {
  const window = browser();
  const shared = { version: 1, documents: [doc("d1", "2026-11-09")], pages: {}, positions: { "qa-A": { documentId: "d1", page: 3, at: "2026-11-09T01:00:00.000Z" } } };
  const first = await mount({ stored: shared });
  try { assert.equal(first.model.page, 3, "only the shared position is known"); } finally { await first.unmount(); }
  const newer = await mount({ stored: shared, localPosition: { documentId: "d1", page: 8, at: "2026-11-09T02:00:00.000Z" } });
  try { assert.equal(newer.model.page, 8, "a later page kept here, not yet saved, is where reading continues"); } finally { await newer.unmount(); }
  const older = await mount({ stored: shared, localPosition: { documentId: "d1", page: 1, at: "2026-11-08T02:00:00.000Z" } });
  try { assert.equal(older.model.page, 3, "an older local position does not win"); } finally { await older.unmount(); }
  void window;
});

test("the live hook reads both 374/185-page PDFs before exposing numbered comparisons", async () => {
  const active = doc("custom-185", "2026-11-25", { pages: 185 }), base = doc("reference-374", "2026-11-24", { pages: 374 });
  const pagesRead = new Set();
  const view = await mount({
    store: { row: { version: 1, documents: [active, base], pages: {}, positions: {} }, saves: [], uploads: [], removed: [],
      files: new Map([active, base].map(row => [row.path, pdfFile(row.name, row.pages)])) },
    pageTokens: (count, n) => {
      pagesRead.add(`${count}:${n}`);
      return sheetText(count === 374 ? n : n * 2);
    },
  });
  function sheetText(n) { return [`REF_${n}`, `NET_${n}`, "PROJECT", "COPYRIGHT"]; }
  try {
    assert.equal(view.model.alignment.aligning, true);
    assert.equal(view.model.comparePageFor(12), 0, "while loading the old positional result cannot be reused");
    for (let i = 0; i < 150 && view.model.alignment.aligning; i++) await wait(50);
    assert.equal(view.model.alignment.aligning, false);
    assert.equal(pagesRead.size, 559);
    assert.equal(view.model.comparePageFor(12), 24);
    assert.equal(view.model.comparePageFor(185), 370);
  } finally { await view.unmount(); }
});

const openReal = async bytes => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  return getDocument({data:new Uint8Array(bytes.slice(0)),useSystemFonts:true}).promise;
};

function makeDrawing(name, sheets) {
  const { jsPDF } = require("jspdf");
  const drawing = new jsPDF({ unit:"pt",format:[800,540],orientation:"landscape" });
  sheets.forEach((sheet,i) => {
    if(i) drawing.addPage();
    drawing.setFontSize(9);
    if(sheet.body) {
      drawing.text(sheet.body,90,162);
      drawing.text(`${sheet.body}_ENABLE`,90,184);
      drawing.text(`${sheet.body}_SENSE`,140,210);
    }
    if(sheet.title) drawing.text(`Sheet Title: ${sheet.title}`,520,480);
    if(sheet.printed) drawing.text(`Page ${sheet.printed} of ${sheet.printedTotal ?? 110}`,600,510);
    sheet.draw?.(drawing);
  });
  return new File([drawing.output("arraybuffer")],name,{type:"application/pdf"});
}

async function untilMatched(view) {
  for(let i=0;i<180 && (!view.model.activePdf || !view.model.comparePdf || view.model.alignment.aligning);i++) await wait(25);
  assert.ok(view.model.activePdf && view.model.comparePdf && !view.model.alignment.aligning);
}

test("actual reordered PDFs with equal page counts use title, printed page and contents; manual pins affect only one sheet", async () => {
  const base = doc("real-base", "2026-11-24", {pages:4}), work=doc("real-work","2026-11-25",{pages:4});
  const alpha={title:"SERDES BANK A",printed:11,body:"TX_ALPHA"}, beta={title:"POWER RAIL",printed:52,body:"VBAT_BETA"}, gamma={title:"PCIE ROOT COMPLEX",printed:66,body:"LANE_GAMMA"};
  const files=new Map([[base.path,makeDrawing(base.name,[alpha,beta,gamma,{title:"LEGACY GATE",printed:85,body:"OLD_GATE"}])],
    [work.path,makeDrawing(work.name,[gamma,{title:"NEW CONTROL",printed:88,body:"NEW_CONTROL_BLOCK"},{title:"NEW POWER",printed:93,body:"NEW_SUPPLY"},alpha])]]);
  const view=await mount({store:{row:{version:1,documents:[base,work],pages:{},positions:{}},files,saves:[],uploads:[],removed:[]},openPdf:openReal});
  try {
    await untilMatched(view);
    assert.deepEqual([1,2,3,4].map(n=>view.model.comparePageFor(n)),[3,0,0,1]);
    const first=view.model.matchFor(1);
    assert.equal(first.page,3);assert.equal(first.title,gamma.title);assert.equal(first.baselineTitle,gamma.title);
    assert.equal(first.printedPage,66);assert.equal(first.baselinePrintedPage,66);assert.match(first.reason,/^title-and-/);
    assert.equal(view.model.matchFor(2).page,null);
    act(()=>{view.model.goTo(2);view.model.setComparePage(2);});
    const manual=view.model.alignment.match;
    assert.equal(manual.reason,"manual");assert.equal(manual.baselineTitle,beta.title);assert.equal(manual.baselinePrintedPage,52);
    assert.equal(view.model.comparePageFor(3),0,"the next unrelated page has the same old unresolved offset but no pin");
    const snapshot=view.model.alignmentKey;
    assert.deepEqual(Array.from(view.model.matchSubset([4,2,1]),m=>m.page),[1,null,3],"preview ignores pin W2→B2 and preserves user-selected order");
    for(const invalid of [[],[0],[5],[1.5],[3,3]]) assert.throws(()=>view.model.matchSubset(invalid));
    assert.equal(view.model.alignmentKey,snapshot);assert.equal(view.model.alignment.match.reason,"manual");
    act(()=>{view.model.goTo(3);view.model.setComparePage(2);});
    assert.equal(view.model.comparePageFor(2),0);assert.equal(view.model.matchFor(3).reason,"conflict");
    act(()=>view.model.swapComparison());await untilMatched(view);
    assert.equal(view.model.comparePageFor(2),0);assert.equal(view.model.matchFor(2).reason,"conflict","swapping a collision cannot invent its inverse");
    act(()=>view.model.swapComparison());await untilMatched(view);
    assert.equal(view.model.matchFor(2).reason,"conflict","round trip preserves both original conflicting pins");
    act(()=>view.model.goTo(3));
    act(()=>view.model.clearComparePin());
    assert.equal(view.model.comparePageFor(2),2);assert.equal(view.model.comparePageFor(3),0);
    act(()=>view.model.goTo(2));act(()=>view.model.clearComparePin());
    assert.equal(view.model.comparePage,0);
  } finally {await view.unmount();}
});

test("four-column contents attach names only by actual printed page in a reordered PDF subset", async () => {
  const {readCircuitPdfSheetIdentities}=loader()("src/components/circuit-changes/circuitPdfSheetReader.ts");
  const toc={printed:1,draw(pdf){
    pdf.setFontSize(18);pdf.text("TABLE OF CONTENTS",90,43);
    pdf.setFontSize(8);
    const columns=[[["2","CONNECTORS"],["3","MEMORY"]],[["11-13","CLOCK ROUTING"],["15","RESET"]],
      [["30","BOOT STRAPS"],["31","ANALOG POWER"]],[["69","PCIE IO"],["71","MANAGEMENT"]]];
    columns.forEach((entries,i)=>{
      const x=20+i*196;
      pdf.text("Page",x,105);pdf.text("Description",x+39,105);
      entries.forEach(([printed,title],j)=>{pdf.text(printed,x,129+j*19);pdf.text(title,x+39,129+j*19);});
    });
  }};
  const drawings=[toc,{printed:69,body:"REFCLK_INPUT"},{printed:12,body:"DISTRIBUTION"},
    {printed:3,body:"MEMORY_DATA"},{body:"BODY_WITHOUT_PRINTED_ID"},{printed:31,body:"ADC_INPUT"}];
  const file=makeDrawing("short-set.pdf",drawings);
  const pdf=await openReal(await file.arrayBuffer());
  try {
    const sheets=await readCircuitPdfSheetIdentities(pdf,new AbortController().signal);
    assert.equal(sheets[0].isIndex,true);
    assert.deepEqual(Array.from(sheets.slice(1),s=>[s.printedPage,s.title]),[[69,"PCIE IO"],[12,"CLOCK ROUTING"],[3,"MEMORY"],[null,""],[31,"ANALOG POWER"]]);
  } finally {await pdf.destroy();}
  const base=doc("contents-base","2026-11-24",{pages:3}),work=doc("contents-work","2026-11-25",{pages:drawings.length});
  const files=new Map([[work.path,file],[base.path,makeDrawing(base.name,[{title:"MEMORY",printed:3,body:"MEMORY_DATA"},
    {title:"PCIE IO",printed:69,body:"REFCLK_INPUT"},{title:"CLOCK ROUTING",printed:12,body:"DISTRIBUTION"}])]]);
  const view=await mount({openPdf:openReal,store:{row:{version:1,documents:[base,work],pages:{},positions:{}},files,saves:[],uploads:[],removed:[]}});
  try {
    await untilMatched(view);
    assert.equal(view.model.matchFor(2).title,"PCIE IO");
    const without=view.model.matchSubset([3,2]);
    assert.deepEqual(Array.from(without,m=>[m.title,m.reason,m.page]),[["","content",3],["","content",2]]);
    const withIndex=view.model.matchSubset([2,1,3]);
    assert.equal(withIndex[0].title,"PCIE IO");assert.equal(withIndex[2].title,"CLOCK ROUTING");
    assert.equal(withIndex[0].titleSource,"contents");assert.equal(view.model.matchFor(2).titleSource,"contents");
  } finally {await view.unmount();}
});

test("positioned PDF.js text uses the displayed rotation and crop origin", async () => {
  const {jsPDF}=require("jspdf"), {readCircuitPageTexts}=loader()("src/components/circuit-changes/circuitPdfPageText.ts");
  const file=new jsPDF({unit:"pt",format:[600,400],orientation:"landscape"});
  file.setFontSize(10);file.text("CPU_BANK",420,260);
  file.internal.getCurrentPageInfo().pageContext.cropBox={bottomLeftX:10,bottomLeftY:20,topRightX:590,topRightY:390};
  file.internal.events.subscribe("putPage",()=>file.internal.write("/Rotate 90"));
  const pdf=await openReal(file.output("arraybuffer"));
  try {
    const items=await readCircuitPageTexts({pdf,page:1},new AbortController().signal,true);
    const item=items.find(t=>t.str==="CPU_BANK");
    assert.ok(item);assert.ok(Math.abs(item.x-120/370)<1e-6);assert.ok(Math.abs(item.y-410/580)<1e-6);
    assert.ok(Math.abs(item.width-10/370)<1e-6);assert.ok(item.height>.08 && item.height<.12);
  } finally {await pdf.destroy();}
});

test("an unreadable sheet leaves its neighbours and a cancelled read never completes", async () => {
  const {readCircuitPdfSheetIdentities}=loader()("src/components/circuit-changes/circuitPdfSheetReader.ts");
  const file=makeDrawing("read-retry.pdf",[{title:"BANK ALPHA",printed:2},{title:"BANK BETA",printed:3},{title:"BANK GAMMA",printed:4}]);
  const source=await openReal(await file.arrayBuffer());
  try {
    const failed=[], controller=new AbortController();
    const partial={numPages:3,getPage:n=>n===2?Promise.reject(Error("temporary PDF read failure")):source.getPage(n)};
    const sheets=await readCircuitPdfSheetIdentities(partial,controller.signal,n=>failed.push(n));
    assert.deepEqual(failed,[2]);assert.deepEqual(Array.from(sheets,s=>s.title),["BANK ALPHA","","BANK GAMMA"]);
    const seen=[];
    const interrupted={numPages:3,getPage:n=>{seen.push(n);controller.abort();return source.getPage(n);}};
    await assert.rejects(readCircuitPdfSheetIdentities(interrupted,controller.signal),e=>e.name==="AbortError");
    assert.deepEqual(seen,[1]);
  } finally {await source.destroy();}
});

test("reopening retries a partial page-index read and reuses complete immutable document identities", async () => {
  const base=doc("retry-base","2026-11-24",{pages:3}),work=doc("retry-work","2026-11-25",{pages:2});
  const sheets=[{title:"INPUT BUFFER",printed:32,body:"BUFFER_IN"},{title:"USB CONTROLLER",printed:41,body:"USB_CTRL"}, {title:"MEMORY PHY",printed:67,body:"DDR_DATA"}];
  const files=new Map([[base.path,makeDrawing(base.name,sheets)],[work.path,makeDrawing(work.name,[sheets[2],sheets[1]])]]);
  const reads={2:0,3:0};
  let failuresLeft=2;
  const openPdf=async bytes=>{
    const pdf=await openReal(bytes);
    return {numPages:pdf.numPages,destroy:()=>pdf.destroy(),getPage:async n=>{
      const page = await pdf.getPage(n);
      return {getViewport: options => page.getViewport(options), getOperatorList: () => page.getOperatorList(),
        getTextContent: () => {
          reads[pdf.numPages]++;
          if(failuresLeft && pdf.numPages===3 && n===2) {failuresLeft--;throw Error("temporary");}
          return page.getTextContent();
        }};
    }};
  };
  const view=await mount({openPdf,store:{row:{version:1,documents:[base,work],pages:{},positions:{}},files,saves:[],uploads:[],removed:[]}});
  try {
    await untilMatched(view);
    assert.deepEqual([1,2].map(n=>view.model.comparePageFor(n)),[0,0],"an unread baseline page may be the competing drawing");
    assert.equal(view.model.matchSubset([1])[0].page,null);
    assert.deepEqual(reads,{2:2,3:4});
    await view.update({open:false});await view.update({open:true});
    await untilMatched(view);assert.deepEqual([1,2].map(n=>view.model.comparePageFor(n)),[3,2]);assert.deepEqual(reads,{2:2,3:7});
    await view.update({open:false});await view.update({open:true});
    await untilMatched(view);assert.equal(view.model.comparePageFor(1),3);assert.deepEqual(reads,{2:2,3:7});
  } finally {await view.unmount();}
});

test("a preview that omits the unread working page still explains the missing competitor", async () => {
  const base = doc("unread-work-base", "2026-11-24", { pages: 2 });
  const work = doc("unread-work", "2026-11-25", { pages: 3 });
  const sheets = [{title:"INPUT BUFFER",printed:30}, {title:"CLOCK BUFFER",printed:40}, {title:"DRIVE AMP",printed:50}];
  const files = new Map([[base.path,makeDrawing(base.name,sheets.slice(0,2))], [work.path,makeDrawing(work.name,sheets)]]);
  const openPdf = async bytes => {
    const pdf = await openReal(bytes);
    return {numPages:pdf.numPages, destroy:()=>pdf.destroy(), getPage:n=>{
      if (pdf.numPages===3 && n===3) return Promise.reject(new Error("working page not readable"));
      return pdf.getPage(n);
    }};
  };
  const view = await mount({openPdf, store:{row:{version:1,documents:[base,work],pages:{},positions:{}},files,saves:[],uploads:[],removed:[]}});
  try {
    await untilMatched(view);
    const [row] = view.model.matchSubset([1]);
    assert.equal(row.page,null);
    assert.equal(row.reason,"unreadable");
    assert.equal(row.readFailure,view.model.matchFor(1).readFailure);
    assert.match(row.readFailure,/3/);
  } finally { await view.unmount(); }
});

test("a physically extracted single PDF sheet and the full-book subset preview agree on overlapping net names", async () => {
  const drawings = rows => rows.map(row => ({ draw(pdf) {
    [...row].forEach((net, index) => pdf.text(`NET_${net}`, 120, 180 + index * 20));
  } }));
  const baseline = drawings(["EHB", "KBDEFG", "JHCG", "GAFBI"]);
  const working = drawings(["BIF", "KBDFGI", "HCGAI", "GFIAH"]);
  const base = doc("overlap-base", "2026-11-24", { pages: 4 });
  const work = doc("overlap-work", "2026-11-25", { pages: 4 });
  const baseFile = makeDrawing(base.name, baseline);
  const full = await mount({ openPdf: openReal, store: { row: {version:1,documents:[base,work],pages:{},positions:{}},
    files:new Map([[base.path,baseFile],[work.path,makeDrawing(work.name,working)]]),saves:[],uploads:[],removed:[] } });
  try {
    await untilMatched(full);
    for (const index of [1, 2]) {
      const preview = full.model.matchSubset([index + 1])[0];
      const one = doc(`overlap-only-${index+1}`, "2026-11-25", { pages: 1 });
      const isolated = await mount({ openPdf: openReal, store: { row: {version:1,documents:[base,one],pages:{},positions:{}},
        files:new Map([[base.path,baseFile],[one.path,makeDrawing(one.name,[working[index]])]]),saves:[],uploads:[],removed:[] } });
      try {
        await untilMatched(isolated);
        const actual = isolated.model.matchFor(1);
        assert.deepEqual(json(actual),json(preview));
        assert.ok(actual.page===null || actual.page===index+1);
        if(index===1) assert.equal(actual.page,2,"stronger independent control pairs to B2");
      } finally { await isolated.unmount(); }
    }
  } finally { await full.unmount(); }
});

test("native artwork with a circuit caption pairs across full/subset uploads; blank or numbered artwork stays a candidate", async () => {
  function artwork(seed, grey = 10, printed, title, printedTotal) {
    const width = 432, height = 270;
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    const random = limit => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; };
    const fill = (x, y, w, h) => {
      for (let j = y; j < Math.min(height, y+h); j++) for (let i = x; i < Math.min(width,x+w); i++) {
        const offset = (j*width+i)*4; pixels[offset] = pixels[offset+1] = pixels[offset+2] = grey;
      }
    };
    for (let k = 0; k < 65; k++) {
      const x = random(width-55), y = random(height-35), w = 5+random(45), h = 5+random(23);
      fill(x,y,w,2); fill(x,y,2,h); fill(x+w,y,2,h); fill(x,y+h,w,2);
    }
    return {printed, title, printedTotal, draw(pdf) { pdf.addImage({data:pixels,width,height}, "RGBA", 60,45,670,415); }};
  }
  const base = doc("art-base","2026-11-24",{pages:3});
  const work = doc("art-work","2026-11-25",{pages:3});
  const single = doc("art-single","2026-11-25",{pages:1});
  const baseFile = makeDrawing(base.name,[artwork(81,10,1,"POWER TOPOLOGY",3),artwork(403,10,2,"I2C BUS MAP",3),artwork(1701,10,3,"USB ROUTING",3)]);
  const openPair = (w, file, openPdf, baseline = base, baselineFile = baseFile) => mount({openPdf,store:{row:{version:1,documents:[baseline,w],pages:{},positions:{}},
    files:new Map([[baseline.path,baselineFile],[w.path,file]]),saves:[],uploads:[],removed:[]}});
  let reads = 0;
  const watchedPdf = async bytes => {
    const pdf = await openReal(bytes);
    return {numPages:pdf.numPages,destroy:()=>pdf.destroy(),getPage:n=>{reads++;return pdf.getPage(n);}};
  };
  const full = await openPair(work,makeDrawing(work.name,[artwork(1701,16,3,"USB ROUTING",3),artwork(81,14,1,"POWER TOPOLOGY",3),artwork(403,11,2,"I2C BUS MAP",3)]),watchedPdf);
  try {
    await untilMatched(full);
    assert.deepEqual([1,2].map(page=>full.model.comparePageFor(page)),[3,1]);
    const hit = full.model.matchFor(1);
    assert.equal(hit.reason,"artwork");
    assert.equal(hit.title,"USB ROUTING"); assert.equal(hit.baselineTitle,"USB ROUTING");
    assert.equal(hit.printedPage,3); assert.equal(hit.baselinePrintedPage,3);
    assert.deepEqual(json(full.model.matchSubset([2,1,3]).map(row=>row.page)),[1,3,2]);
    assert.deepEqual(json(full.model.matchSubset([2,1]).map(row=>row.page)),[null,null],"a subset of an edition does not supply the omitted physical sheet");
    const before = reads;
    const clues = await full.model.loadSheetClues(new AbortController().signal);
    assert.equal(reads,before, "normal evidence export reuses the actual native image read made for pairing");
    assert.equal(clues.length,6);
    assert.notEqual(clues[2][15],clues[3][15],"the B3/W1 artwork differs in exact decoded RGB");
    assert.match(clues[2][15],/^[0-9a-f]{64}$/);
    const one = await openPair(single,makeDrawing(single.name,[artwork(1701,16,3,"USB ROUTING",3)]),openReal);
    try {
      await untilMatched(one);
      const candidate = one.model.matchFor(1);
      assert.equal(candidate.page,null,"an independent one-sheet re-encoding might be a new variant of the named original");
      assert.equal(candidate.candidateDiagnostic?.baselinePage,3);
      assert.deepEqual(json(candidate),json(full.model.matchSubset([1])[0]));
    } finally {await one.unmount();}
  } finally {await full.unmount();}
  for (const kind of ["unlabelled", "page-number", "numbered-caption"]) {
    const bareBase = doc(`art-${kind}-base`,"2026-11-24",{pages:3});
    const bareWork = doc(`art-${kind}-extract`,"2026-11-25",{pages:1});
    const numbered = (seed, ink, number) => artwork(seed,ink,kind === "unlabelled" ? undefined : number,
      kind === "numbered-caption" ? "FIGURE "+number : undefined);
    const bare = await openPair(bareWork,makeDrawing(bareWork.name,[numbered(1701,16,3)]),openReal,
      bareBase,makeDrawing(bareBase.name,[numbered(81,10,1),numbered(403,10,2),numbered(1701,10,3)]));
    try {
      await untilMatched(bare);
      const result = bare.model.matchFor(1);
      assert.equal(result.printedPage,kind === "unlabelled" ? null : 3);
      assert.equal(result.page,null,kind+" must not establish the source of a similar drawing");
      assert.equal(result.candidateDiagnostic?.baselinePage,3,"manual review retains the real artwork candidate rather than physical page one");
      assert.equal(bare.model.comparePageFor(1),0);
      assert.deepEqual(json(bare.model.matchSubset([1])[0]),json(result));
    } finally {await bare.unmount();}
  }
  const loneBase = doc("art-owner-base","2026-11-24",{pages:1});
  const twins = doc("art-owner-and-added","2026-11-25",{pages:3});
  const justNew = doc("art-added-only","2026-11-25",{pages:1});
  const owner = artwork(81,10,6,"POWER TOPOLOGY"), added = artwork(81,11,6,"POWER TOPOLOGY");
  const ownerFile = makeDrawing(loneBase.name,[owner]);
  const pair = await openPair(twins,makeDrawing(twins.name,[owner,added,artwork(98,4,11,"OTHER ROUTING")]),openReal,loneBase,ownerFile);
  try {
    await untilMatched(pair);
    assert.equal(pair.model.matchFor(2).page,null,"W7 may not steal W6's baseline sheet");
    for (const pages of [[2],[2,3]]) {
      const preview = pair.model.matchSubset(pages)[0];
      assert.equal(preview.page,null,"removing the actual owner from a preview cannot promote a visual near-twin");
      assert.equal(preview.candidateDiagnostic?.baselinePage,1);
    }
    for (const extra of [[],[{body:"UNRELATED_TEXT",printed:45}],[artwork(344,8,45,"FAN ROUTING")]]) {
      const only = {...justNew, pages:1+extra.length};
      const isolated = await openPair(only,makeDrawing(only.name,[added,...extra]),openReal,loneBase,ownerFile);
      try {
        await untilMatched(isolated);
        assert.equal(isolated.model.matchFor(1).page,null,"an unrelated text or raster filler cannot authenticate the extracted illustration");
        assert.equal(isolated.model.matchFor(1).candidateDiagnostic?.baselinePage,1);
      } finally {await isolated.unmount();}
    }
  } finally {await pair.unmount();}
});

test("changing working PDFs mid-image decode discards the first file's late result", async () => {
  const base = doc("art-race-base","2026-11-21",{pages:3});
  const slow = doc("art-race-slow","2026-11-23",{pages:1});
  const next = doc("art-race-next","2026-11-22",{pages:2});
  const pages = ["USB HOST A","USB HOST B","MEMORY CONTROL"].map((title,i) => ({title,printed:53+i,body:`MODULE_${i}_SIGNAL`}));
  const files = new Map([[base.path,makeDrawing(base.name,pages)],[slow.path,makeDrawing(slow.name,[pages[0]])],
    [next.path,makeDrawing(next.name,[pages[2],pages[1]])]]);
  let unblock, started = false;
  const gate = new Promise(resolve => {unblock = resolve;});
  const openPdf = async bytes => {
    const pdf = await openReal(bytes);
    if (pdf.numPages !== 1) return pdf;
    return {numPages:1,destroy:()=>pdf.destroy(),getPage:async n=>{
      const page = await pdf.getPage(n);
      return {getViewport:opts=>page.getViewport(opts),getTextContent:()=>page.getTextContent(),getOperatorList:async()=>{
        started = true; await gate; return page.getOperatorList();
      }};
    }};
  };
  const store={row:{version:1,documents:[base,slow,next],pages:{},positions:{}},official:{documentId:base.id,document:base},
    files,saves:[],uploads:[],removed:[]};
  const view = await mount({openPdf,store});
  try {
    for(let i=0; i<50 && !started; i++) await wait(20);
    assert.ok(started);
    assert.equal(view.model.alignment.aligning,true);
    act(()=>view.model.select(next.id));
    await untilMatched(view);
    assert.equal(view.model.active.id,next.id);
    assert.deepEqual([1,2].map(p=>view.model.matchFor(p)?.page),[3,2]);
    unblock(); await wait(45);
    assert.deepEqual([1,2].map(p=>view.model.matchFor(p)?.page),[3,2]);
    assert.equal((await view.model.loadSheetClues(new AbortController().signal)).length,5);
  } finally {unblock();await view.unmount();}
});

test("a subset cannot acquire another working sheet's electrical match when two drawings reuse labels and nets", async () => {
  const original = {title:"CURRENT MONITOR",printed:7,body:"U871 R872 C873 ADC_CURRENT ADC_RETURN SPI_MONITOR"};
  const second = {...original};
  const other = {title:"PORT SENSE",printed:8,body:"U411 R412 R413 PORT_VMON LINK_OUTPUT"};
  const base = doc("electric-owner-base","2026-11-24",{pages:2}), work=doc("electric-owner-work","2026-11-25",{pages:3});
  const files=new Map([[base.path,makeDrawing(base.name,[original,other])], [work.path,makeDrawing(work.name,[original,second,other])]]);
  const view=await mount({store:{row:{version:1,documents:[base,work],pages:{},positions:{}},files,saves:[],uploads:[],removed:[]},openPdf:openReal});
  try {
    await untilMatched(view);
    assert.equal(view.model.matchFor(2).page,null);
    const [pending, accepted]=view.model.matchSubset([2,3]);
    assert.equal(pending.page,null);
    assert.equal(pending.candidateDiagnostic.baselinePage,1);
    assert.equal(accepted.page,2);
  } finally {await view.unmount();}
});

// 2026-12-04: a colleague opened one drawing as both the official version and the checked version. Its sparse sheets were
// left 基準版頁碼待確認, both books were read in full before the reference appeared, and again on every opening.
const pairStore = (work, base, files, more = {}) => ({ row: { version: 1, documents: [work, base], pages: {}, positions: {} }, saves: [], uploads: [], removed: [], files, ...more });
// Sheets 2 and 5 carry nothing a drawing could be told by (a block diagram drawn as lines, a sheet named BLANK).
const sparseBook = n => n === 2 || n === 5 ? ["PROJECT", "COPYRIGHT"] : [`REF_${n}`, `NET_${n}`, "PROJECT", "COPYRIGHT"];

test("one PDF file as both the reference and the checked version pairs every sheet with itself and is read once", async () => {
  const work = doc("own-copy", "2026-12-04", { pages: 6 }), base = doc("official-copy", "2026-12-03", { pages: 6 });
  let reads = 0;
  const pageTokens = (_count, n) => { reads++; return sparseBook(n); };
  // The same bytes under two names: one file listed twice.
  const same = await mount({ store: pairStore(work, base, new Map([[work.path, pdfFile("a.pdf", 6)], [base.path, pdfFile("b.pdf", 6)]])), pageTokens });
  try {
    await untilMatched(same);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => same.model.comparePageFor(n)), [1, 2, 3, 4, 5, 6], "sparse sheets included");
    assert.ok([1, 2, 3, 4, 5, 6].every(n => same.model.matchFor(n).reason === "same-file" && same.model.matchFor(n).page === n));
    assert.equal(reads, 6, "the file is read once, not once per side");
  } finally { await same.unmount(); }
  // Two different files with the very same words: nothing says the sparse sheets are the same drawings, and they stay open.
  reads = 0;
  const other = new File(["%PDF-1.4 pages=6 another export"], "c.pdf", { type: "application/pdf" });
  const apart = await mount({ store: pairStore(work, base, new Map([[work.path, pdfFile("a.pdf", 6)], [base.path, other]])), pageTokens });
  try {
    await untilMatched(apart);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => apart.model.comparePageFor(n)), [1, 0, 3, 4, 0, 6]);
    assert.ok([1, 3, 4, 6].every(n => apart.model.matchFor(n).reason !== "same-file"));
    assert.equal(reads, 12);
  } finally { await apart.unmount(); }
});

test("the checked drawing is on screen while the reference is still downloading, and the pair is not called unmatched meanwhile", async () => {
  const work = doc("arrives-first", "2026-12-04", { pages: 3 }), base = doc("still-downloading", "2026-12-03", { pages: 3 });
  let release;
  const hold = { [base.path]: new Promise(resolve => { release = resolve; }) };
  const files = new Map([[work.path, pdfFile("a.pdf", 3)], [base.path, new File(["%PDF-1.4 pages=3 reference"], "b.pdf", { type: "application/pdf" })]]);
  const view = await mount({ store: pairStore(work, base, files, { hold }), pageTokens: (_count, n) => [`REF_${n}`, `NET_${n}`, "PROJECT"] });
  try {
    for (let i = 0; i < 80 && !view.model.activePdf; i++) await wait(10);
    assert.equal(view.model.active.id, work.id);
    assert.ok(view.model.activePdf, "shown as soon as its own file is open");
    assert.equal(view.model.comparePdf, null);
    assert.equal(view.model.opening, true);
    assert.equal(view.model.alignment.aligning, true, "still being prepared: not 待指定頁碼");
    assert.equal(view.model.comparePageFor(2), 0);
    release();
    await untilMatched(view);
    assert.equal(view.model.opening, false);
    assert.deepEqual([1, 2, 3].map(n => view.model.comparePageFor(n)), [1, 2, 3]);
  } finally { release(); await view.unmount(); }
});

test("what was read from a drawing is kept on this computer: the next visit does not read the PDF again, another build does", async () => {
  const work = doc("kept-work", "2026-12-04", { pages: 4 }), base = doc("kept-base", "2026-12-03", { pages: 4 });
  const files = new Map([[work.path, pdfFile("a.pdf", 4)], [base.path, new File(["%PDF-1.4 pages=4 reference"], "b.pdf", { type: "application/pdf" })]]);
  // Dense sheets (their pictures are not looked at), so everything about them is read and can be kept.
  // (the stand-in page lays one entry per line: six signals per line keep all of them on the sheet)
  const dense = n => [...Array.from({ length: 6 }, (_, row) => Array.from({ length: 6 }, (_, column) => `SIG${n}_R${row}C${column}`).join(" ")), `U${n}01`];
  let reads = 0;
  const pageTokens = (_count, n) => { reads++; return dense(n); };
  const shelf = new Map();
  const cache = {
    readCircuitSheetEvidence: async (digest, stamp, pages) => { const row = shelf.get(digest); return row && stamp && row.stamp === stamp && row.sheets.length === pages ? structuredClone({ sheets: row.sheets, images: row.images }) : null; },
    writeCircuitSheetEvidence: async (digest, stamp, evidence) => { if (stamp) shelf.set(digest, structuredClone({ stamp, ...evidence })); },
  };
  const visit = async stamp => {
    // Every visit loads the page anew: only what the cache kept survives.
    const view = await mount({ store: pairStore(work, base, files), pageTokens, mocks: { "./circuitPdfSheetCache": cache, "./circuitPdfSheetCacheStamp": { CIRCUIT_SHEET_CACHE_STAMP: stamp } } });
    try { await untilMatched(view); return [1, 2, 3, 4].map(n => view.model.comparePageFor(n)); } finally { await view.unmount(); }
  };
  assert.deepEqual(await visit("/assets/CircuitChangesWorkspace-AAAA1111.js"), [1, 2, 3, 4]);
  assert.equal(reads, 8, "the first visit reads both drawings");
  assert.equal(shelf.size, 2, "one entry per file");
  assert.ok([...shelf.values()].every(row => row.sheets.length === 4 && row.images.length === 4 && row.sheets.every(sheet => sheet.tokens.includes("U101") === (sheet === row.sheets[0]))));
  assert.deepEqual(await visit("/assets/CircuitChangesWorkspace-AAAA1111.js"), [1, 2, 3, 4], "the same pairing from what was kept");
  assert.equal(reads, 8, "nothing is read again");
  assert.deepEqual(await visit("/assets/CircuitChangesWorkspace-BBBB2222.js"), [1, 2, 3, 4]);
  assert.equal(reads, 16, "a build that may read differently reads the PDFs itself");
  reads = 0;
  assert.deepEqual(await visit(""), [1, 2, 3, 4]);
  assert.equal(reads, 8, "with no stamp (development) nothing kept is used");
});
