import { getMaterialSpecDocuments } from "../src/components/material-requests/materialAttachments.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import ts from "typescript";

// Match the application's CommonJS dependency interop while exercising the real
// ExcelJS and JSZip writers; native Node imports expose ExcelJS only as default.
const exportSource = await readFile(new URL("../src/components/material-requests/materialRequestExport.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(exportSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const moduleExports = {};
new Function("require", "exports", compiled)(createRequire(import.meta.url), moduleExports);
const { exportMaterialReportExcel, exportMaterialReportHtml, exportMaterialReportHtmlZip } = moduleExports;
const load = createRequire(import.meta.url)('./support/renderHarness.cjs').loader();
const { sortMaterialAlternatives } = load('src/components/material-requests/materialMainRows.ts');
const { withoutResistorsAndCapacitors } = load('src/components/material-requests/rlcPriority.ts');

function reportRow(overrides = {}) {
  return {
    item: "1",
    marked: true,
    refGroup: "R1",
    refDes: "R1, R2",
    materialName: "電阻",
    assembly: "主板",
    qty: "2",
    symbol: "RES",
    symbolStatus: "C",
    phaseOutStatus: "ACTIVE",
    footprint: "0402",
    manufacturer: "Test Manufacturer",
    manufacturerPartNumber: "TEST-MPN",
    manufacturerPartNumberAlt: "TEST-ALT",
    tx: "TX-1",
    partUsageStatus: "新設計產品不建議使用-ODM 不建議用料",
    trackingStatus: "處理中",
    trackingSummary: "RD 持續追蹤",
    requestTicket: "REQ-1",
    requestUrl: "https://example.com/requests/1",
    requestInfo: "申請中",
    trackingOwner: "測試工程師",
    sourcingStatus: "Approved",
    actionStatus: "待建料",
    buildRequirement: "只需補Symbol",
    internalPartNumber: "TEST-0001",
    partName: "公司實體電阻料名",
    specification: "10 kΩ",
    note: "網站內部 Note",
    images: [],
    ...overrides,
  };
}

function snapshot(rows = [reportRow()]) {
  return {
    dataAsOf: "2026-10-21T03:00:00.000Z",
    exportedAt: "2026-10-21T03:01:00.000Z",
    exportedBy: "測試使用者",
    filteredGroupCount: 1,
    filterSummary: [],
    id: "usage-export-fixture",
    originalGroupCount: 1,
    reportName: "料件測試報表",
    rows,
    sheetName: "CE BOM",
    scopeLabel: "全部資料",
    sourceFile: "test-bom.xlsx",
    statusCounts: { 處理中: rows.length },
    workspaceName: "測試 BOM",
  };
}

async function captureExport(exporter, report, { includeImage = false } = {}) {
  const globals = ["document", "window", "Image"];
  const descriptors = new Map(globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  let blob;
  URL.createObjectURL = (value) => { blob = value; return "blob:material-export-test"; };
  URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement: (name) => name === "canvas"
      ? {
          getContext: () => ({ fillRect() {}, drawImage() {} }),
          toDataURL: () => "data:image/jpeg;base64,/9j/2Q==",
        }
      : { click() {}, remove() {} },
    body: { appendChild() {} },
  };
  globalThis.window = { setTimeout: (callback) => { callback(); return 0; } };
  if (includeImage) {
    globalThis.Image = class {
      naturalWidth = 1;
      naturalHeight = 1;
      set src(_value) { this.onload(); }
    };
  }
  try {
    await exporter(report);
    assert.ok(blob instanceof Blob);
    return blob;
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
    globals.forEach((name) => {
      const descriptor = descriptors.get(name);
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    });
  }
}

async function exportedSheet(rows, options) {
  const blob = await captureExport(exportMaterialReportExcel, snapshot(rows), options);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  return workbook.worksheets[0];
}

function columnFor(sheet, header) {
  const index = sheet.getRow(11).values.indexOf(header);
  assert.ok(index > 0, `Missing export header: ${header}`);
  return index;
}

const EXPECTED_HEADERS = ["Item", "Name", "Qty", "Ref Des", "Manufacturer Part Number", "Manufacturer", "Sourcing Status", "虛擬料號", "實體料號", "Part Name", "Part Spec", "Schematic_Part", "PCB_Footprint", "phase out", "零件狀態", "狀態追蹤", "追蹤內容", "單號", "單號連結", "申請資訊", "最後更新人", "最後追蹤時間", "模組", "備註", "SPEC 文件", "圖片", "Note"];

test("Excel mirrors the 料號申請 table: CE workbook columns first, then the website tracking columns", async () => {
  const row = reportRow({ remark: "待核對", specDocumentName: "spec.pdf", trackingUpdatedAt: "2026-10-20T01:02:03.000Z" });
  const sheet = await exportedSheet([row]);
  assert.deepEqual(sheet.getRow(11).values.slice(1), EXPECTED_HEADERS);
  assert.equal(sheet.columnCount, EXPECTED_HEADERS.length);
  const values = sheet.getRow(12);
  assert.equal(values.getCell(columnFor(sheet, "Name")).value, row.materialName);
  assert.equal(values.getCell(columnFor(sheet, "Ref Des")).value, row.refDes);
  assert.equal(values.getCell(columnFor(sheet, "Manufacturer Part Number")).value, row.manufacturerPartNumber);
  assert.equal(values.getCell(columnFor(sheet, "Sourcing Status")).value, "Approved");
  assert.equal(values.getCell(columnFor(sheet, "虛擬料號")).value, row.tx);
  assert.equal(values.getCell(columnFor(sheet, "實體料號")).value, row.internalPartNumber);
  assert.equal(values.getCell(columnFor(sheet, "Part Name")).value, row.partName);
  assert.equal(values.getCell(columnFor(sheet, "Part Spec")).value, row.specification);
  assert.equal(values.getCell(columnFor(sheet, "Schematic_Part")).value, row.symbol);
  assert.equal(values.getCell(columnFor(sheet, "PCB_Footprint")).value, row.footprint);
  assert.equal(values.getCell(columnFor(sheet, "phase out")).value, row.phaseOutStatus);
  assert.equal(values.getCell(columnFor(sheet, "零件狀態")).value, row.partUsageStatus);
  assert.equal(values.getCell(columnFor(sheet, "狀態追蹤")).value, "處理中");
  assert.equal(values.getCell(columnFor(sheet, "追蹤內容")).value, "RD 持續追蹤");
  assert.equal(values.getCell(columnFor(sheet, "單號")).value, "REQ-1");
  assert.deepEqual(values.getCell(columnFor(sheet, "單號連結")).value, { text: row.requestUrl, hyperlink: row.requestUrl });
  assert.equal(values.getCell(columnFor(sheet, "最後更新人")).value, "測試工程師");
  assert.match(String(values.getCell(columnFor(sheet, "最後追蹤時間")).value), /2026/);
  assert.equal(values.getCell(columnFor(sheet, "模組")).value, "主板");
  assert.equal(values.getCell(columnFor(sheet, "備註")).value, "待核對");
  assert.equal(values.getCell(columnFor(sheet, "SPEC 文件")).value, "spec.pdf");
  assert.equal(values.getCell(columnFor(sheet, "Note")).value, "網站內部 Note");
  assert.ok(!sheet.getRow(11).values.includes("標記"));
  assert.ok(!sheet.getRow(11).values.includes("建料狀態"));
  assert.ok(!sheet.getRow(11).values.includes("舊檔第二 MPN"));
  assert.ok(!sheet.getRow(12).values.includes("TEST-ALT"));
  assert.equal(sheet.getRow(11).getCell(columnFor(sheet, "零件狀態")).note?.texts?.[0]?.text ?? sheet.getRow(11).getCell(columnFor(sheet, "零件狀態")).note, "新設計使用限制；不明填待確認");
  assert.equal(sheet.autoFilter, "A11:AA11");
  assert.equal(sheet.getCell("AA1").master.address, "A1");
  assert.equal(sheet.views[0].ySplit, 11);
  assert.equal(sheet.views[0].xSplit, 2);
});

test("Excel insertion preserves widths, status alignment and image placement", async () => {
  const row = reportRow({ images: [{ id: "image-1", name: "測試圖片.jpg", mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }] });
  const sheet = await exportedSheet([row], { includeImage: true });
  assert.deepEqual(sheet.columns.map((column) => column.width ?? 9), [8, 34, 7, 22, 28, 24, 16, 16, 16, 24, 30, 20, 20, 14, 30, 12, 34, 16, 28, 24, 14, 18, 16, 28, 24, 18, 36]);
  for (const header of ["Item", "Qty", "phase out", "零件狀態", "狀態追蹤"]) {
    assert.equal(sheet.getRow(12).getCell(columnFor(sheet, header)).alignment.horizontal, "center");
  }
  assert.equal(sheet.getRow(12).getCell(columnFor(sheet, "追蹤內容")).alignment.horizontal, "left");
  assert.equal(sheet.getRow(12).getCell(columnFor(sheet, "單號連結")).font.underline, true);
  assert.equal(sheet.getRow(12).getCell(columnFor(sheet, "圖片")).value, "測試圖片.jpg");
  assert.equal(sheet.getImages().length, 1);
  assert.equal(sheet.getImages()[0].range.tl.nativeCol, columnFor(sheet, "圖片") - 1);
});

test("legacy rows with no optional fields export blank without borrowing other values", async () => {
  const legacy = reportRow();
  delete legacy.partUsageStatus;
  delete legacy.partName;
  delete legacy.symbolStatus;
  delete legacy.phaseOutStatus;
  delete legacy.buildRequirement;
  delete legacy.actionStatus;
  delete legacy.marked;
  const sheet = await exportedSheet([legacy]);
  for (const header of ["零件狀態", "Part Name", "phase out", "備註", "SPEC 文件", "最後追蹤時間"]) {
    assert.ok(["", null].includes(sheet.getRow(12).getCell(columnFor(sheet, header)).value), header);
  }
  assert.equal(sheet.getRow(12).getCell(columnFor(sheet, "Schematic_Part")).value, "RES");
  assert.equal(sheet.getRow(12).getCell(columnFor(sheet, "Sourcing Status")).value, "Approved");
  const html = await (await captureExport(exportMaterialReportHtml, snapshot([legacy]))).text();
  assert.match(html, /<td>TX-1<\/td>\s*<td>TEST-0001<\/td>\s*<td><\/td>\s*<td>10 kΩ<\/td>\s*<td>RES<\/td>\s*<td>0402<\/td>\s*<td><\/td>\s*<td><\/td>\s*<td><span class="status">處理中<\/span>/);
  assert.doesNotMatch(html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1], /undefined|null/);
});

for (const format of ["html", "zip"]) {
  test(`${format} export lists the table columns in order and escapes every CE field`, async () => {
    const row = reportRow({ phaseOutStatus: 'PHASEOUT <script>alert("phase")</script> & raw', partUsageStatus: 'DNP <script>alert("usage")</script> & \'quoted\'', sourcingStatus: "CE <Approved> & sourcing", symbol: "RES <name>", remark: "備註 <b>", specDocumentName: "spec <1>.pdf", trackingUpdatedAt: "2026-10-20T01:02:03.000Z" });
    const blob = await captureExport(format === "zip" ? exportMaterialReportHtmlZip : exportMaterialReportHtml, snapshot([row]));
    const html = format === "zip"
      ? await (await JSZip.loadAsync(await blob.arrayBuffer())).file("料號申請篩選報表.html").async("string")
      : await blob.text();
    assert.match(html, /<thead><tr><th>Item<\/th><th>Name<\/th><th>Qty<\/th><th>Ref Des<\/th><th>Manufacturer Part Number<\/th><th>Manufacturer<\/th><th>Sourcing Status<\/th><th>虛擬料號<\/th><th>實體料號<\/th><th>Part Name<\/th><th>Part Spec<\/th><th>Schematic_Part<\/th><th>PCB_Footprint<\/th><th>phase out<\/th><th>零件狀態<\/th><th>狀態追蹤<\/th><th>單號<\/th><th>備註<\/th><th>SPEC 文件<\/th><th>圖片<\/th><th>Note<\/th><\/tr><\/thead>/);
    assert.match(html, /<td>RES &lt;name&gt;<\/td>/);
    assert.match(html, /<td>DNP &lt;script&gt;alert\(&quot;usage&quot;\)&lt;\/script&gt; &amp; &#039;quoted&#039;<\/td>/);
    assert.match(html, /<td>CE &lt;Approved&gt; &amp; sourcing<\/td>/);
    assert.match(html, /<td>PHASEOUT &lt;script&gt;alert\(&quot;phase&quot;\)&lt;\/script&gt; &amp; raw<\/td>/);
    assert.match(html, /<td>備註 &lt;b&gt;<\/td>\s*<td>spec &lt;1&gt;\.pdf<\/td>/);
    assert.match(html, /<span class="status">處理中<\/span><small>RD 持續追蹤<\/small><small>測試工程師 · 2026/);
    assert.match(html, /<small>模組：主板<\/small>/);
    assert.doesNotMatch(html, /<script>alert\("phase"\)<\/script>|<script>alert\("usage"\)<\/script>|<th>標記<\/th>|<th>建料狀態<\/th>|TEST-ALT/);
    const headerCount = (html.match(/<th>/g) ?? []).length;
    const body = html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
    assert.equal(headerCount, 21);
    assert.equal((body.match(/<td(?:\s[^>]*)?>/g) ?? []).length, headerCount);
  });
}


// The page's row helpers, the list without resistors and capacitors, and createExportSnapshot, compiled as they are.
async function pageSnapshotCode() {
  const pageSource = await readFile(new URL("../src/components/material-requests/MaterialRequestPage.tsx", import.meta.url), "utf8");
  const start = pageSource.indexOf("  const toExportRow = (");
  const snapshotAt = pageSource.indexOf("  const createExportSnapshot = (openDialog = true) => {", start);
  const end = pageSource.indexOf("  const [exportingVisibleColumns", snapshotAt);
  assert.ok(start > 0 && snapshotAt > start && end > snapshotAt);
  return ts.transpileModule(pageSource.slice(start, end), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

test("page snapshots and actual exports keep each physical candidate's own CE fields, including blanks", async () => {
  const compileSnapshot = await pageSnapshotCode();
  const candidates = [
    { name: "CAP A", manufacturer: "Maker A", manufacturerPartNumber: "MPN-A", partNumber: "PHYSICAL-A", partName: "實體料 A", partSpec: "0.1uF", schematicPart: "CAP_A", pcbFootprint: "0402_A", symbolStatus: "缺 Symbol", phaseOutStatus: "ACTIVE" },
    { name: "CAP B", manufacturer: "Maker B", manufacturerPartNumber: "MPN-B", partNumber: "PHYSICAL-B", partName: "實體料 B", partSpec: "100nF", schematicPart: "CAP_B", pcbFootprint: "0402_B", symbolStatus: "C", phaseOutStatus: "PHASEOUT" },
    { name: "CAP C", manufacturer: "Maker C", manufacturerPartNumber: "MPN-C", partNumber: "", partName: "", partSpec: "", schematicPart: "", pcbFootprint: "", symbolStatus: "待確認", phaseOutStatus: "UNDERREVIEW" },
  ].map((record, index) => ({ ...record, id: `candidate-${index}`, qty: index + 1, virtualAlternative: "SHARED-VIRTUAL", refDes: "C101", trackingHistory: [], partUsageStatus: "待確認", sourcingStatus: "Approved", manufacturerPartNumberAlt: "" }));
  candidates[0].trackingStatus = '新增追蹤';
  candidates[0].trackingHistory = [{ status: '新增追蹤', note: '舊進度', createdAt: '2026-10-27T02:00:00Z' }, { status: '已完成', note: '最新已取得料號', requestInfo: 'CE 核對完成', createdBy: 'QA', createdAt: '2026-10-29T02:00:00Z' }];
  const group = { key: "shared-group", records: candidates, primaryRecord: candidates[0], assemblyName: "Module", name: "GROUP NAME MUST NOT REPLACE ROW", qty: 1, schematicPart: "GROUP SYMBOL MUST NOT FILL BLANKS", footprint: "GROUP FOOTPRINT MUST NOT FILL BLANKS", partName: "GROUP NAME MUST NOT BECOME SPEC", partSpec: "GROUP SPEC MUST NOT FILL BLANKS", displayRef: "C101" };
  const bindings = {
    getMaterialSpecDocuments, displayGroups: [{ ...group, locations: [group] }], filteredGroups: [group], getMatchingRecords: value => value.records,
    orderedRecordRows: candidates.map(record => ({ group, record, groupIndex: 0 })), sortLabel: "Ref",
    getLatestTrackingEntry: record => record.trackingHistory.at(-1), getTrackingRequestMeta: () => ({ ticket: "", url: "" }),
    getActionLabel: () => "", getGroupItemValue: () => 1, markedGroupKeySet: new Set(),
    getMaterialBuildRequirementLabel: () => "待確認", getTrackingWorkflowStatus: () => "",
    activeFilterChips: [], user: { displayName: "Test" }, SORT_MODE_LABELS: { reference: "Ref" }, sortMode: "reference",
    dataset: { stats: { totalGroups: 1 }, meta: { sheetName: "CE", sourceFile: "test.xlsx" } },
    activeWorkspace: { name: "Test BOM" }, getMaterialExportScopeLabel: () => "全部資料",
    setExportSnapshot() {}, setExportProgress() {}, setExportDialogOpen() {},
    withoutResistorsAndCapacitors, getSortedAlternatives: sortMaterialAlternatives, REF_COLLATOR: new Intl.Collator(undefined, { numeric: true }),
    setOtherPartsExport(value) { bindings.otherParts = value; },
  };
  const report = new Function(...Object.keys(bindings), `${compileSnapshot}; return createExportSnapshot();`)(...Object.values(bindings));
  assert.equal(report.rows[0].trackingStatus, '已完成');
  assert.equal(report.rows[0].trackingSummary, '最新已取得料號');
  assert.equal(report.rows[0].requestInfo, 'CE 核對完成');
  assert.equal(report.rows[0].trackingOwner, 'QA');
  assert.equal(report.rows[0].trackingUpdatedAt, '2026-10-29T02:00:00Z');
  assert.equal(report.rows[2].trackingStatus, '未追蹤', 'no history must not manufacture a new tracking status');
  const sheet = await exportedSheet(report.rows);
  const html = await (await captureExport(exportMaterialReportHtml, report)).text();
  candidates.forEach((record, index) => {
    const row = report.rows[index];
    assert.equal(row.qty, String(record.qty), 'exports preserve the original record quantity instead of the displayed main total');
    assert.equal(row.partName, record.partName);
    assert.equal(row.specification, record.partSpec);
    assert.equal(row.symbol, record.schematicPart);
    assert.equal(row.footprint, record.pcbFootprint);
    assert.equal(row.materialName, record.name);
    assert.equal(row.tx, "SHARED-VIRTUAL");
    assert.equal(row.phaseOutStatus, record.phaseOutStatus);
    assert.equal(Object.hasOwn(row, "symbolStatus"), false);
    assert.equal(Object.hasOwn(row, "buildRequirement"), false);
    const excel = sheet.getRow(index + 12);
    for (const [header, expected] of [["phase out", record.phaseOutStatus], ["Part Name", record.partName], ["Part Spec", record.partSpec], ["Schematic_Part", record.schematicPart], ["PCB_Footprint", record.pcbFootprint]]) {
      assert.equal(excel.getCell(columnFor(sheet, header)).value ?? "", expected);
    }
  });
  assert.match(html, /<td>實體料 A<\/td>/);
  assert.match(html, /<td>實體料 B<\/td>/);
  assert.doesNotMatch(html, /GROUP (?:NAME|SYMBOL|FOOTPRINT|SPEC) MUST/);
  bindings.orderedRecordRows.reverse();
  bindings.sortLabel = "Manufacturer Z → A";
  const sortedReport = new Function(...Object.keys(bindings), `${compileSnapshot}; return createExportSnapshot();`)(...Object.values(bindings));
  assert.deepEqual(sortedReport.rows.map(row => row.manufacturer), ['Maker C', 'Maker B', 'Maker A']);
  assert.ok(sortedReport.rows.every(row => row.item === '1'), 'sorting retains the original part relationship');
  assert.ok(sortedReport.filterSummary.includes('排序：Manufacturer Z → A'));
  assert.deepEqual(bindings.otherParts, { capacitors: 1, resistors: 0, snapshot: null }, "a BOM of capacitors only has nothing to list");
});

test("電阻電容以外清單 lists the whole BOM without resistors and capacitors, alternatives included, in Ref Des order", async () => {
  const compileSnapshot = await pageSnapshotCode();
  const part = (id, refDes, name, extra = {}) => ({ id, refDes, name, manufacturer: `Maker ${id}`, manufacturerPartNumber: `DEMO-${id}`, partNumber: "", partName: "", partSpec: "", schematicPart: "", pcbFootprint: "", virtualAlternative: "", qty: 1, trackingHistory: [], sourcingStatus: "Approved", ...extra });
  const location = (key, refDes, records) => ({ key, records, primaryRecord: records[0], assemblyName: "Module", name: records[0].name, displayRef: refDes, qty: records.length });
  const main = (key, locations) => ({ ...locations[0], key, locations, records: locations.flatMap(item => item.records), displayRef: locations.map(item => item.displayRef).join(", ") });
  const ic = location("u10", "U10", [part("u10-main", "U10", "LOGIC GATE", { virtualAlternative: "DEMO-VIRTUAL" }), part("u10-alt", "U10", "LOGIC GATE")]);
  const mains = [
    main("res", [location("r1", "R1", [part("r1", "R1", "RES 10K")]), location("pr2", "PR2", [part("pr2", "PR2", "RES 10K")])]),
    main("ic", [ic]),
    main("cap", [location("c1", "C1", [part("c1", "C1", "MLCC 0.1UF")])]),
    main("poly", [location("ptx1", "PTX1", [part("ptx1", "PTX1", "CAP POLY 100UF")])]),
    main("bead", [location("l2", "L2", [part("l2", "L2", "FERRITE BEAD")])]),
    main("ldo", [location("u5", "U5", [part("u5", "U5", "LDO")]), location("r9", "R9", [part("r9", "R9", "LDO")])]),
  ];
  const filtered = mains[2];
  const bindings = {
    getMaterialSpecDocuments, displayGroups: mains, filteredGroups: [filtered],
    orderedRecordRows: filtered.locations.flatMap(item => item.records.map(record => ({ group: item, record, groupIndex: 0 }))), sortLabel: "Ref",
    getLatestTrackingEntry: record => record.trackingHistory.at(-1), getTrackingRequestMeta: () => ({ ticket: "", url: "" }), getGroupItemValue: (_group, index) => index,
    activeFilterChips: [{ label: "關鍵字：16v" }], user: { displayName: "Test" },
    dataset: { meta: { sheetName: "CE", sourceFile: "demo.xlsx" } }, activeWorkspace: { name: "DEMO BOM" }, getMaterialExportScopeLabel: () => "目前篩選結果（1 個條件）",
    setExportSnapshot(value) { bindings.report = value; }, setExportProgress() {}, setExportDialogOpen(value) { bindings.open = value; },
    withoutResistorsAndCapacitors, getSortedAlternatives: sortMaterialAlternatives, REF_COLLATOR: new Intl.Collator(undefined, { numeric: true }),
    setOtherPartsExport(value) { bindings.otherParts = value; },
  };
  new Function(...Object.keys(bindings), `${compileSnapshot}; return createExportSnapshot();`)(...Object.values(bindings));
  assert.equal(bindings.open, true);
  assert.deepEqual(bindings.report.rows.map(row => row.refDes), ["C1"], "the three formats keep the filter on screen");
  const { snapshot: list, resistors, capacitors } = bindings.otherParts;
  assert.equal(resistors, 1);
  assert.equal(capacitors, 2, "C1 by its Ref Des and PTX1 by its name");
  assert.deepEqual(list.rows.map(row => row.refDes), ["L2", "U5", "U10", "U10"], "the whole BOM, not the filter, sorted by Ref Des");
  assert.deepEqual(list.rows.filter(row => row.refDes === "U10").map(row => row.manufacturerPartNumber), ["DEMO-u10-main", "DEMO-u10-alt"], "alternatives stay, main first");
  assert.deepEqual(list.rows.map(row => row.item), ["1", "2", "3", "3"]);
  assert.equal(list.filteredGroupCount, 3);
  assert.equal(list.originalGroupCount, 6);
  assert.equal(list.reportName, "DEMO BOM_電阻電容以外料件清單");
  assert.equal(list.scopeLabel, "整份 BOM，不含電阻、電容");
  assert.ok(list.filterSummary.includes("不含電阻 1 組、電容 2 組"));
  assert.ok(list.filterSummary.some(line => line.includes("R／PR") && line.includes("C／PC")));
  assert.notEqual(list.id, bindings.report.id);
  assert.equal(list.exportedAt, bindings.report.exportedAt);
  const sheet = await exportedSheet(list.rows);
  assert.deepEqual([12, 13, 14, 15].map(index => sheet.getRow(index).getCell(columnFor(sheet, "Ref Des")).value), ["L2", "U5", "U10", "U10"]);
});

test("不建議料匯出 collects the physical part numbers whose 零件狀態 is a usage restriction", () => {
  const rows = moduleExports.collectDiscouragedMaterialRows([
    { refDes: "U9", refGroup: "U9", name: "IC B", manufacturerPartNumber: "MPN-B", manufacturer: "Vendor", partNumber: "1A20-006B600", virtualAlternative: "", partUsageStatus: "新設計產品不建議使用 - ODM不建議用料" },
    { refDes: "C1", refGroup: "C1", name: "CAP", manufacturerPartNumber: "MPN-C", manufacturer: "Vendor", partNumber: "", virtualAlternative: "1AT-1", partUsageStatus: "ODM 不建議用料" },
    { refDes: "R1", refGroup: "R1", name: "RES", manufacturerPartNumber: "MPN-R", manufacturer: "Vendor", partNumber: "000-R", virtualAlternative: "", partUsageStatus: "可用" },
    { refDes: "", refGroup: "D2", name: "DIODE", manufacturerPartNumber: "MPN-D", manufacturer: "Vendor", partNumber: "000-D", virtualAlternative: "", partUsageStatus: "" },
  ]);
  assert.deepEqual(rows.map((row) => [row.refDes, row.partNumber, row.partUsageStatus]), [
    ["C1", "", "ODM 不建議用料"],
    ["U9", "1A20-006B600", "新設計產品不建議使用 - ODM不建議用料"],
  ]);
  // A filled 實體料號 must end in 00, ZZ or ZY (any case); other suffixes are dropped and counted.
  const suffixRecords = ["1A20-02G8CIB", "0600-00010ZZ", "0200-00ea0zy", "1A20-0067F00", "1A20-0067F01", ""].map((partNumber, index) => ({
    refDes: `C${index + 1}`, refGroup: "", name: "CAP", manufacturerPartNumber: `M${index}`, manufacturer: "V", partNumber, virtualAlternative: "", partUsageStatus: "ODM 不建議用料",
  }));
  assert.deepEqual(moduleExports.collectDiscouragedMaterialRows(suffixRecords).map((row) => row.partNumber), ["0600-00010ZZ", "0200-00ea0zy", "1A20-0067F00", ""]);
  assert.equal(moduleExports.countExcludedDiscouragedRows(suffixRecords), 2);
  assert.deepEqual(moduleExports.collectNonPvlPartNumbers([{ partNumber: "1A20-02G8CIB" }, { partNumber: "1A20-0067F00" }]), ["1A20-0067F00"]);
  assert.deepEqual(moduleExports.DISCOURAGED_EXPORT_HEADERS, ["Ref Des", "Name", "Manufacturer Part Number", "Manufacturer", "實體料號", "虛擬料號", "零件狀態"]);
});

test("the PLM Non PVL apply list keeps unique non-empty part numbers under the 料號(必填) header", () => {
  assert.equal(moduleExports.NON_PVL_APPLY_HEADER, "料號(必填)");
  assert.deepEqual(moduleExports.collectNonPvlPartNumbers([
    { partNumber: "0600-00010ZZ" }, { partNumber: " 0200-00EA0ZY " }, { partNumber: "" }, { partNumber: "0600-00010ZZ" },
  ]), ["0600-00010ZZ", "0200-00EA0ZY"]);
  assert.match(exportSource, /bookType: "biff8"/);
  assert.match(exportSource, /const fileName = "applyNonPvlParts.xls"/);
});

test("official Non PVL XLS has only Sheet1 and the exact one-column header with selected unique text values", async () => {
  const blob = await captureExport(moduleExports.exportNonPvlApplyList, { partNumbers: ['0010-0000100', '0010-0000100', '0600-00010ZZ', '', 'INVALID'] });
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1');
  const xlsx = createRequire(import.meta.url)('xlsx');
  const workbook = xlsx.read(bytes, { type: 'buffer', cellStyles: true });
  assert.deepEqual(workbook.SheetNames, ['Sheet1']);
  const sheet = workbook.Sheets.Sheet1;
  assert.equal(sheet['!ref'], 'A1:A3');
  assert.deepEqual(xlsx.utils.sheet_to_json(sheet, { header: 1 }), [['料號(必填)'], ['0010-0000100'], ['0600-00010ZZ']]);
  assert.ok(Math.abs(sheet['!cols'][0].wch - 29.5) < 0.1);
  assert.equal(sheet['!autofilter'], undefined);
  assert.ok(sheet['!cols'].every(column => !column.hidden));
  assert.equal(sheet.A2.t, 's');

  // Read the actual BIFF8 font bindings; a JS cell.s setting alone is discarded
  // by the CE writer and would make an in-memory formatting assertion pass.
  const stream = xlsx.CFB.find(xlsx.CFB.read(bytes, { type: 'buffer' }), '/Workbook');
  const biff = Buffer.from(stream.content);
  const fonts = [], formats = [], cells = new Map();
  for (let offset = 0; offset + 4 <= biff.length; offset += 4 + biff.readUInt16LE(offset + 2)) {
    const type = biff.readUInt16LE(offset);
    if (type === 0x0031) fonts.push(biff.readUInt16LE(offset + 10));
    if (type === 0x00e0) formats.push(biff.readUInt16LE(offset + 4));
    if (type === 0x0204 || type === 0x00fd) cells.set(`${biff.readUInt16LE(offset + 4)},${biff.readUInt16LE(offset + 6)}`, biff.readUInt16LE(offset + 8));
  }
  const weight = row => {
    const font = formats[cells.get(`${row},0`)];
    return fonts[font > 4 ? font - 1 : font];
  };
  assert.equal(weight(0), 700, 'A1 must use a real bold font in the downloaded XLS');
  assert.equal(weight(1), 400, 'part numbers must keep the existing regular font');
  assert.equal(weight(2), 400);
});

test("a 444-part PLM XLS retains every text value after adding the bold header format", async () => {
  const parts = Array.from({ length: 444 }, (_, index) => `0010-${String(index).padStart(6, '0')}00`);
  const blob = await captureExport(moduleExports.exportNonPvlApplyList, { partNumbers: parts });
  const xlsx = createRequire(import.meta.url)('xlsx');
  const workbook = xlsx.read(Buffer.from(await blob.arrayBuffer()), { type: 'buffer' });
  assert.deepEqual(workbook.SheetNames, ['Sheet1']);
  const sheet = workbook.Sheets.Sheet1;
  assert.equal(sheet['!ref'], 'A1:A445');
  assert.deepEqual(xlsx.utils.sheet_to_json(sheet, { header: 1 }), [[moduleExports.NON_PVL_APPLY_HEADER], ...parts.map(part => [part])]);
});

test("PLM errors match full part numbers only, deduplicate and leave unknown numbers for review", () => {
  const result = moduleExports.matchNonPvlRejections('廢止料:1A20-0000100 需先重啟\n1a20-0000100(CATANIA_VR/CARD)：已有此設定\n1A20-00001000:其他料\n1022-00001ZZ：已有此設定', ['1A20-0000100', '1022-00001ZZ']);
  assert.deepEqual(result.matched, ['1A20-0000100', '1022-00001ZZ']);
  assert.deepEqual(result.unmatched, ['1A20-00001000']);
});

test("visible-column export uses only the selected headers in order and keeps original blank virtual numbers", async () => {
  const columns = [{ key: 'name', label: 'Name' }, { key: 'physical', label: '實體料號' }, { key: 'virtual', label: '虛擬料號' }, { key: 'actions', label: '狀態追蹤 / 更新' }];
  const report = snapshot([reportRow({ tx: '', internalPartNumber: '0010-0000100', materialName: '=not-a-formula' })]);
  const blob = await captureExport(value => moduleExports.exportMaterialVisibleColumns(value, columns), report);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  const sheet = workbook.worksheets[0];
  assert.deepEqual(sheet.getRow(1).values.slice(1), columns.map(column => column.label));
  assert.deepEqual(sheet.getRow(2).values.slice(1, 4), ['=not-a-formula', '0010-0000100', '']);
  assert.match(sheet.getCell('D2').value, /^處理中\n進度：RD 持續追蹤\n申請資訊：申請中\n更新人：測試工程師$/);
  assert.equal(sheet.columnCount, 4);
  assert.equal(typeof sheet.getCell('A2').value, 'string');
});

test('visible-column Excel bounds row heights, groups vendor rows visually and retains complete refs and latest progress', async () => {
  const refs = Array.from({ length: 80 }, (_, index) => 'C' + (1000 + index)).join(',');
  const note = '最新處理結果'.repeat(45);
  const report = snapshot([
    reportRow({ item: '1', refDes: refs, trackingSummary: note, trackingUpdatedAt: '2026-10-29T02:00:00Z' }),
    reportRow({ item: '1', refDes: refs, manufacturer: 'Alternate' }),
    reportRow({ item: '2', refDes: 'LB48', trackingStatus: '未追蹤', trackingSummary: '', requestInfo: '', trackingOwner: '' }),
  ]);
  const columns = [{ key: 'item', label: 'Item' }, { key: 'name', label: 'Name' }, { key: 'qty', label: 'Qty' }, { key: 'refDes', label: 'Ref Des' }, { key: 'actions', label: '狀態追蹤 / 更新' }];
  const blob = await captureExport(value => moduleExports.exportMaterialVisibleColumns(value, columns), report);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await blob.arrayBuffer());
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.columnCount, columns.length);
  assert.equal(sheet.getColumn(1).width, 7);
  assert.equal(sheet.getColumn(3).width, 8);
  assert.equal(sheet.getColumn(4).width, 42);
  assert.equal(sheet.getCell('D2').value, refs);
  assert.equal(sheet.getCell('D2').note, refs);
  assert.equal(sheet.getCell('D2').alignment.wrapText, true);
  for (const row of [2, 3, 4]) assert.ok(sheet.getRow(row).height <= 78);
  assert.deepEqual(sheet.getCell('B2').fill, sheet.getCell('B3').fill);
  assert.notDeepEqual(sheet.getCell('B2').fill, sheet.getCell('B4').fill);
  assert.equal(sheet.getCell('B2').font.bold, true);
  assert.match(sheet.getCell('E2').value, new RegExp(note));
  assert.match(sheet.getCell('E2').value, /更新：/);
  assert.doesNotMatch(sheet.getCell('E4').value, /新增追蹤/);
  assert.equal(sheet.views[0].ySplit, 1);
  assert.ok(sheet.autoFilter);
});

test("信件生成 groups every MPN candidate of the pending parts by manufacturer", () => {
  const groups = [
    { displayRef: "U9", name: "IC B", qty: 2, records: [
      { refDes: "U9", name: "IC B", manufacturer: "Vendor B", manufacturerPartNumber: "MPN-B1", partSpec: "spec", partUsageStatus: "" },
      { refDes: "U9", name: "IC B", manufacturer: "Vendor A", manufacturerPartNumber: "MPN-A1", partSpec: "", partUsageStatus: "待確認" },
      { refDes: "U9", name: "IC B", manufacturer: "Vendor A", manufacturerPartNumber: "MPN-A1", partSpec: "", partUsageStatus: "" },
    ] },
    { displayRef: "C1", name: "CAP", qty: 1, records: [{ refDes: "", name: "", manufacturer: "", manufacturerPartNumber: "MPN-C", partSpec: "", partUsageStatus: "" }] },
  ];
  const sections = moduleExports.buildVendorMailSections(groups, "Test BOM");
  assert.deepEqual(sections.map((section) => [section.vendor, section.items.map((item) => `${item.refDes}:${item.manufacturerPartNumber}`)]), [
    ["Vendor A", ["U9:MPN-A1"]],
    ["Vendor B", ["U9:MPN-B1"]],
    [moduleExports.UNKNOWN_VENDOR_LABEL, ["C1:MPN-C"]],
  ]);
  assert.equal(sections[0].subject, "[Vendor A][VERA_GPU][料號申請][蒐集]");
  const text = moduleExports.renderVendorMailText(sections[0], "您好，請協助。");
  assert.match(text, /^主旨：\[Vendor A\]\[VERA_GPU\]\[料號申請\]\[蒐集\]\n\n您好，請協助。\n\nVendor A 需申請料號（共 1 項）：\n1\. U9 · IC B · MPN MPN-A1（Qty 2；待確認）$/);
  assert.equal(sections[2].items[0].name, "CAP");
});

test("vendor mail keeps an edited subject and optional recipients as single-line headers", () => {
  const text = moduleExports.renderVendorMailText({
    vendor: "Vendor A",
    subject: "手動主旨 <更新>\r\nBcc: not-a-header@example.com",
    to: [" first@example.com ", "second@example.com\nX-Header: not-a-header"],
    cc: ["copy@example.com"],
    items: [],
  }, "信件開頭", "簽名");
  assert.match(text, /^主旨：手動主旨 <更新> Bcc: not-a-header@example.com\n收件人：first@example.com; second@example.com X-Header: not-a-header\n副本：copy@example.com\n\n信件開頭/);
  assert.doesNotMatch(text, /\r|\nBcc:|\nX-Header:/);
  const withoutRecipients = moduleExports.renderVendorMailText({ vendor: "Vendor A", subject: "手改主旨", to: [], cc: [" "], items: [] }, "");
  assert.equal(withoutRecipients, "主旨：手改主旨\n\nVendor A 需申請料號（共 0 項）：");
});

test("vendor mail HTML escapes edited headers and exposes separate copy actions without sending mail", async () => {
  const section = {
    vendor: 'Vendor <A> "quoted"',
    subject: '手改 <script>unsafe()</script> & "主旨"\r\nBcc: not-a-header@example.com',
    to: ['buyer@example.com', 'attacker<img src=x onerror="unsafe()">@example.com\r\nBcc: fake@example.com'],
    cc: ['copy+<tag>@example.com'],
    items: [],
  };
  const html = await (await captureExport(moduleExports.exportVendorMailHtml, {
    sections: [section, { vendor: "No contacts", subject: "Keep this subject", items: [] }],
    messageHtml: "<p>開頭</p>", signatureHtml: "<p>簽名</p>",
    workspaceName: "BOM", exportedBy: "Test", exportedAt: new Date("2026-10-26T01:00:00Z"),
  })).text();
  const firstSection = html.match(/<section class="mail" id="mail-1">([\s\S]*?)<\/section>/)[1];
  assert.match(firstSection, /data-copy="subject-1">複製主旨<\/button>/);
  assert.match(firstSection, /data-copy="recipients-1">複製收件人<\/button>/);
  assert.match(firstSection, /data-copy="text-1">複製純文字信件<\/button>/);
  assert.match(firstSection, /data-copy-html="mail-1">複製表格版本<\/button>/);
  assert.match(firstSection, /<strong>主旨：<\/strong>手改 &lt;script&gt;unsafe\(\)&lt;\/script&gt; &amp; &quot;主旨&quot; Bcc: not-a-header@example.com/);
  assert.match(firstSection, /<strong>收件人：<\/strong>buyer@example.com; attacker&lt;img src=x onerror=&quot;unsafe\(\)&quot;&gt;@example.com Bcc: fake@example.com/);
  assert.match(firstSection, /<strong>副本：<\/strong>copy\+&lt;tag&gt;@example.com/);
  assert.match(firstSection, /<textarea id="subject-1"[^>]*>手改 &lt;script&gt;unsafe\(\)&lt;\/script&gt; &amp; &quot;主旨&quot; Bcc: not-a-header@example.com<\/textarea>/);
  assert.match(firstSection, /<textarea id="recipients-1"[^>]*>buyer@example.com; attacker&lt;img src=x onerror=&quot;unsafe\(\)&quot;&gt;@example.com Bcc: fake@example.com<\/textarea>/);
  assert.match(firstSection, /<textarea id="text-1"/);
  assert.ok(firstSection.indexOf('<textarea id="text-1"') < firstSection.indexOf('<textarea id="subject-1"'), "the HTML clipboard fallback still reads the full-mail textarea first");
  assert.doesNotMatch(firstSection, /<script>|<img|\r|\nBcc:/);
  const secondSection = html.match(/<section class="mail" id="mail-2">([\s\S]*?)<\/section>/)[1];
  assert.doesNotMatch(secondSection, /<strong>收件人：|<strong>副本：/);
  assert.match(secondSection, /data-copy="recipients-2" disabled>複製收件人<\/button>/);
  assert.doesNotMatch(html, /mailto:|fetch\(|XMLHttpRequest/);
});

test("the 複製表格版本 copy keeps real column widths for Outlook", () => {
  assert.doesNotMatch(exportSource, /stage\.style\.cssText = "[^"]*width:1px/, "a 1 px copy stage collapses every column in Outlook");
  assert.match(exportSource, /stage\.style\.cssText = "position:fixed;left:-10000px;top:0;width:900px;/);
  assert.match(exportSource, /<table width="100%" border="1" cellpadding="6" cellspacing="0"/);
  assert.match(exportSource, /head\("Name", "30%"\)/);
  assert.match(exportSource, /<th width="\$\{width\}"/);
});

test("vendor mail bounds long table values with copy-safe inline layout instead of clipping data", async () => {
  const longRef = Array.from({ length: 80 }, (_, index) => `R${2301 + index}`).join(",");
  const longMpn = "LONG-MPN".repeat(40);
  const html = await (await captureExport(moduleExports.exportVendorMailHtml, {
    sections: [{ vendor: "Layout test", subject: "Long parts", items: [{
      refDes: longRef, name: "CHIP RES 4.7KJ 1/20W 0201 ASR", manufacturerPartNumber: longMpn,
      qty: "1234567890".repeat(8), partSpec: "SPEC".repeat(60), partUsageStatus: "不可使用".repeat(20),
    }] }],
    messageHtml: "<p>開頭</p>", workspaceName: "Layout BOM", exportedBy: "Test",
  })).text();
  const table = html.match(/<table\b[\s\S]*?<\/table>/)[0];
  assert.match(table, /<table[^>]*style="[^"]*table-layout:fixed/);
  assert.match(table, /<table[^>]*style="[^"]*max-width:100%/);
  const cells = [...table.matchAll(/<(?:th|td)\b[^>]*>/g)].map(([tag]) => tag);
  assert.equal(cells.length, 14);
  for (const tag of cells) {
    assert.match(tag, /style="[^"]*white-space:normal/);
    assert.match(tag, /style="[^"]*overflow-wrap:anywhere/);
    assert.match(tag, /style="[^"]*word-wrap:break-word/);
    assert.doesNotMatch(tag, /nowrap|overflow:hidden|text-overflow:ellipsis/);
  }
  assert.ok(table.includes(",<wbr>R2302"), "comma-separated values have natural soft wrap points");
  assert.ok(table.replaceAll("<wbr>", "").includes(longRef), "all reference designators remain unchanged in the exported table");
  assert.ok(table.includes(longMpn), "long manufacturer part numbers are never shortened");
  assert.match(html, /@media\(max-width:600px\)[\s\S]*?\.mail th,\.mail td\{padding:6px 3px!important;font-size:11px!important\}/, "narrow columns need smaller gutters, not clipped characters");
});

test("mail HTML keeps images and links for the vendor mail but drops scripts; plain text mirrors it", () => {
  const html = '<p>您好<b>急件</b></p><img src="data:image/png;base64,AAA" alt="logo"><script>alert(1)</script><a href="javascript:evil()" onclick="x()">link</a>';
  const safe = moduleExports.sanitizeMailHtml(html);
  assert.match(safe, /<img src="data:image\/png;base64,AAA" alt="logo">/);
  assert.doesNotMatch(safe, /<script|onclick|javascript:/);
  assert.equal(moduleExports.mailHtmlToText(html), "您好急件\n\n[圖片：logo]\nlink");
  const text = moduleExports.renderVendorMailText({ vendor: "V", subject: "S", items: [] }, "開頭", "Vincent\n+886");
  assert.match(text, /\n\nVincent\n\+886$/);
});
