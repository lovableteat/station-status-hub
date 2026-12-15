import seed from '../fixtures/materialWorkbook.synthetic.json';
import { useSyncExternalStore } from 'react';
import { supplierSearchContacts } from './supplierSearchCases.js';
import { supabase as baseSupabase } from './vendorMailMock';

let user = { userId: '00000000-0000-4000-8000-000000000001', username: 'qa', displayName: 'QA 目前使用者', role: 'admin', access: 'edit' };
const accountListeners = new Set();
const subscribeAccount = listener => { accountListeners.add(listener); return () => accountListeners.delete(listener); };
const getAccount = () => user;
export const setQaMaterialAccount = (access, secondAccount = false) => {
  user = { ...user, access, userId: secondAccount ? '00000000-0000-4000-8000-000000000002' : '00000000-0000-4000-8000-000000000001', displayName: secondAccount ? 'QA 第二位同仁' : 'QA 目前使用者', role: access === 'edit' ? 'admin' : 'engineer' };
  accountListeners.forEach(listener => listener());
};
const project = { id: 'qa-project', name: 'QA 專案', status: 'active' };
const projects = [project];
const editorsByRecordId = new Map();
const files = new Map();
const privateMarks = new Map();
export const useUser = () => ({ user: useSyncExternalStore(subscribeAccount, getAccount), sessionMode: 'authenticated', isRealtimeAuthenticated: true });
export const usePermissions = () => {
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  return { canEditModule: () => account.access === 'edit', canViewModule: () => account.access !== 'none' };
};
export const useTestProject = () => ({ activeProject: project, activeProjectId: project.id, allProjects: projects, projects });
export const useMaterialBomPresence = () => ({ editorsByRecordId, onlineUserCount: 2 });
export const logMaterialRecordChange = () => {};
export const logMaterialReportExport = () => {};
export const logMaterialWorkspaceAction = () => {};
// Shared preference rows (問題收集 keeps one per question) and the notifications sent, all in this page.
const preferenceRows = globalThis.__qaPreferenceRows = new Map((globalThis.__qaSeedPreferenceRows ?? []).map(row => [row.table_key, row]));
const sentNotices = globalThis.__qaNotices = [];
function preferenceQuery() {
  const filters = []; let operation = 'select', payload, single = false, returnRows = false;
  const query = {
    select() { if (operation !== 'select') returnRows = true; return this; }, abortSignal() { return this; },
    eq(key, value) { filters.push(row => row[key] === value); return this; },
    like(key, pattern) { const prefix = pattern.replace(/%$/, ''); filters.push(row => String(row[key]).startsWith(prefix)); return this; },
    maybeSingle() { single = true; return this; }, insert(row) { operation = 'insert'; payload = row; return this; }, update(patch) { operation = 'update'; payload = patch; return this; },
    then(resolve, reject) { return Promise.resolve().then(() => {
      if (operation === 'insert') {
        if (preferenceRows.has(payload.table_key)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        preferenceRows.set(payload.table_key, { ...structuredClone(payload), updated_at: new Date().toISOString() }); return { data: null, error: null };
      }
      const matched = [...preferenceRows.values()].filter(row => filters.every(test => test(row)));
      if (operation === 'update') {
        const changed = matched.map(row => { const next = { ...row, ...structuredClone(payload), updated_at: new Date(Math.max(Date.now(), Date.parse(row.updated_at) + 1)).toISOString() }; preferenceRows.set(row.table_key, next); return next; });
        return { data: returnRows ? changed.map(row => ({ table_key: row.table_key })) : null, error: null };
      }
      const rows = matched.map(row => structuredClone(row));
      return { data: single ? rows[0] ?? null : rows, error: null };
    }).then(resolve, reject); },
  };
  return query;
}
export const supabase = { ...baseSupabase, from(table) {
  if (table === 'ui_table_preferences') return preferenceQuery();
  if (table === 'user_notifications') return { insert(rows) { sentNotices.push(...structuredClone(rows)); return this; }, abortSignal() { return this; }, then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); } };
  if (table === 'material_personal_marks') {
    const filters={}; let method='select',payload;
    const query={select(){return this},eq(key,value){filters[key]=value;return this},in(key,values){filters[key]=values;return this},order(){return this},range(){return this},abortSignal(){return this},
      upsert(row){method='upsert';payload=row;return this},delete(){method='delete';return this},
      then(resolve,reject){return Promise.resolve().then(()=>{
        const rows=Array.isArray(payload)?payload:[payload];
        const owner=rows[0]?.owner_id??filters.owner_id;
        if(owner!==user.userId||user.access==='none')return{data:[],error:new Error('QA owner boundary')};
        const workspace=rows[0]?.workspace_id??filters.workspace_id;
        const key=JSON.stringify([owner,workspace]);const marks=privateMarks.get(key)??new Set();
        if(method==='upsert')rows.forEach(row=>marks.add(row.group_key));
        if(method==='delete')(Array.isArray(filters.group_key)?filters.group_key:[filters.group_key]).forEach(key=>marks.delete(key));
        privateMarks.set(key,marks);return{data:[...marks].map(group_key=>({group_key})),error:null};
      }).then(resolve,reject)}};return query;
  }
  if (table !== 'company_supplier_contacts') return baseSupabase.from(table);
  let range = [0, 499];
  return { select() { return this; }, order() { return this; }, range(a,b) { range=[a,b]; return this; }, abortSignal() { return this; },
    then(resolve,reject) { return Promise.resolve({data:structuredClone(supplierSearchContacts.slice(range[0],range[1]+1)),error:null}).then(resolve,reject); } };
}, rpc: async name => name === "list_active_collaboration_members" ? { data: [{user_id:user.userId, username:user.username, display_name:user.displayName}, {user_id:"00000000-0000-4000-8000-000000000002", username:"ce", display_name:"CE 王同學"}], error:null } : { data: [], error:null }, storage: { from() { return {
  async upload(path, file) {
    if (path.includes('/_bom-source/')) await globalThis.__qaBomUploadSourceGate;
    files.set(path, file);
    return { error: null };
  },
  async createSignedUrl(path) {
    const query = new URLSearchParams(window.location.search);
    if (query.has('qaDatasheets') && query.has('qaDatasheetSlow')) {
      await new Promise(resolve => setTimeout(resolve, Number(query.get('qaDatasheetSlow')) || 750));
    }
    return files.has(path) ? { data: { signedUrl: URL.createObjectURL(files.get(path)) } } : { error: new Error('QA file not found') };
  },
  async remove(paths) { paths.forEach(path => files.delete(path)); return { error: null }; },
}; } } };

// Rows 7 and 10 have no part numbers (pending applications); row 8 is owned by CE and mid-application.
const hasPart = (index) => index > 1 && index !== 7 && index !== 10;
const makeRecord = (ref, index, overrides = {}) => ({
  ...seed.records[0], id: `qa-${index}`, level: 2, sourceGroupKey: ref, isGroupStart: true,
  refGroup: ref, refDes: ref, name: index === 5 ? 'IND 3.5uH 0402' : `RES 10K 1% 0402 ${ref}`, qty: 1,
  manufacturer: index % 2 ? 'QA Vendor B' : 'QA Vendor A', manufacturerPartNumber: `QA-MPN-${index}`,
  virtualAlternative: hasPart(index) ? '000-VIRTUAL' : '', partNumber: hasPart(index) ? `000-PHYSICAL-${index}` : '',
  requestOwnerId: index === 8 ? '00000000-0000-4000-8000-000000000002' : undefined, requestOwnerName: index === 8 ? 'CE 王同學' : undefined,
  // Keep the synthetic V2 baseline aligned with the V3 workbook in auditBomVersions.browser.cjs.
  sectionName: 'Sub-BOM Board Level Components', schematicPart: 'C', pcbFootprint: 'c0402',
  partName: 'QA 公司料名', partSpec: '10K 1% 0402', assemblyName: 'QA 原始模組', remark: 'QA 原始備註保留',
  trackingStatus: index === 8 ? 'SYMBOL申請中' : index === 0 ? '處理中' : '', trackingHistory: [], trackingNote: '', sourcingStatus: 'Approved', ...overrides,
});
const records = ['R1', 'R1', 'PR1', 'R10', 'R1_C0P1', 'LB48', 'C1', 'J1', 'U1', 'J2', 'J2'].map((ref, index) => makeRecord(ref, index));
if (new URLSearchParams(window.location.search).has('qaMainRows')) {
  const shared={name:'QA MERGED CAP 10uF',partNumber:'QA-PHYSICAL-CAP',virtualAlternative:'QA-VIRTUAL-CAP',manufacturer:'QA MAIN CO',manufacturerPartNumber:'QA-MAIN-CAP',partSpec:'CAP 10uF',pcbFootprint:'C0402'};
  records.push(makeRecord('C101_CP1',101,{...shared,qty:2}),makeRecord('C101_CP1',102,{...shared,isGroupStart:false,manufacturer:'ALT ONLY VENDOR',manufacturerPartNumber:'QA-ALT-VIRTUAL',virtualAlternative:'QA-ALT-VIRTUAL'}),
    makeRecord('C202_CP2',103,{...shared,qty:3}),makeRecord('C202_CP2',104,{...shared,isGroupStart:false,manufacturer:'ALT ONLY VENDOR',manufacturerPartNumber:'QA-ALT-FOOTPRINT',virtualAlternative:''}),
    makeRecord('C202_CP2',105,{...shared,isGroupStart:false,manufacturer:'ALT ONLY VENDOR',manufacturerPartNumber:'QA-ALT-NO-FOOTPRINT',virtualAlternative:'',pcbFootprint:''}),
    makeRecord('C202_CP2',106,{...shared,isGroupStart:false,manufacturer:'ALT ONLY VENDOR',manufacturerPartNumber:'QA-ALT-ODM',partUsageStatus:'新設計產品不建議使用 - ODM'}));
}
if (new URLSearchParams(window.location.search).has('qaPages')) {
  records.push(...Array.from({ length: 30 }, (_, index) => makeRecord(`R${100 + index}`, 11 + index)));
}
records[0].trackingHistory = [
  { id: 'qa-history-old', status: '已發信', createdAt: '2026-10-27T02:13:40Z', createdBy: 'QA 同仁', requestInfo: '等待廠商回覆', note: 'QA 歷史紀錄保留' },
  { id: 'qa-history-latest', status: '文件已收齊', createdAt: '2026-10-30T09:10:56Z', createdBy: 'QA 工程師（跨部門料件申請與追蹤測試）', requestInfo: '文件已收齊，準備申請', note: '' },
];
// V1 of the same board: C1/J1/U1/J2 are missing, R10 had qty 2 and an old vendor, and a tracked U9 was dropped in V2.
const previousRecords = [
  ...['R1', 'R1', 'PR1'].map((ref, index) => makeRecord(ref, index)),
  makeRecord('R10', 3, { qty: 2, manufacturer: 'QA Vendor OLD', manufacturerPartNumber: 'QA-MPN-OLD' }),
  makeRecord('R1_C0P1', 4), makeRecord('LB48', 5),
  makeRecord('U9', 9, { name: 'IC removed in V2', manufacturerPartNumber: 'QA-MPN-U9', partNumber: '000-PHYSICAL-U9', trackingStatus: '處理中', trackingHistory: [{ id: 'tracking-qa-u9', status: '處理中', note: 'QA 追蹤：等待申請', createdAt: '2026-10-01T00:00:00.000Z', createdBy: 'QA' }] }),
];
// ?qaRecarry: an older upload left V1's website data on PR1 and R1_C0P1 behind, although V2 has the same parts.
if (new URLSearchParams(window.location.search).has('qaRecarry')) {
  previousRecords[2] = { ...previousRecords[2], trackingStatus: '料號申請中', requestOwnerName: 'CE 王同學', trackingHistory: [{ id: 'tracking-qa-pr1', status: '料號申請中', note: 'QA：V1 申請中', createdAt: '2026-11-01T00:00:00.000Z', createdBy: 'QA' }] };
  previousRecords[4] = { ...previousRecords[4], note: 'QA：V1 的 Note' };
}
// ?qaManualV2: a part added by hand on V2 (no number yet) that V1 does not have; back on V1 it shows under 「V2 的料」.
if (new URLSearchParams(window.location.search).has('qaManualV2')) {
  records.push(makeRecord('J9', 60, { id: 'manual-qa-j9', name: 'CONN 手動新增 J9', manufacturer: 'QA Vendor M', manufacturerPartNumber: 'QA-MANUAL-J9', partNumber: '', virtualAlternative: '', isGroupStart: true }));
}
// ?qaWiped (E1.s V16, 2026-11-23): V2's Excel left 料號, Schematic_Part and Footprint blank on PR1 and LB48, which V1 holds;
// an upload before the fix wiped them, so finished parts were listed as needing an application again.
if (new URLSearchParams(window.location.search).has('qaWiped')) {
  for (const index of [2, 5]) records[index] = { ...records[index], partNumber: '', virtualAlternative: '', schematicPart: '', pcbFootprint: '' };
}
// ?qaDatasheets: byte-identical original attachments, two same-named PDFs, repeated positions, an alternate vendor,
// an unnumbered part, one missing Storage object and one part without a SPEC. Default QA data is unchanged.
if (new URLSearchParams(window.location.search).has('qaDatasheets')) {
  const encode = text => new TextEncoder().encode(text);
  const pdf = label => {
    const stream = `BT /F1 16 Tf 40 100 Td (${label}) Tj ET\n`;
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 160] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    ];
    let text = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((body, index) => { offsets.push(text.length); text += `${index + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = text.length;
    text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    text += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return encode(text);
  };
  const originalFiles = [
    { path: 'qa-datasheets/p1-first.pdf', name: 'same-name.pdf', type: 'application/pdf', bytes: pdf('QA P1 FIRST ORIGINAL') },
    { path: 'qa-datasheets/p1-second.pdf', name: 'same-name.pdf', type: 'application/pdf', bytes: pdf('QA P1 SECOND ORIGINAL') },
    { path: 'qa-datasheets/p2-legacy.zip', name: 'legacy-source.zip', type: 'application/zip', bytes: Uint8Array.from(atob('UEsDBBQAAAAAAAAAj11suQmGEwAAABMAAAANAAAAZGF0YXNoZWV0LnR4dFFBLVAyLVpJUC1PUklHSU5BTApQSwECFAAUAAAAAAAAAI9dbLkJhhMAAAATAAAADQAAAAAAAAAAAAAAgAEAAAAAZGF0YXNoZWV0LnR4dFBLBQYAAAAAAQABADsAAAA+AAAAAAA='), character => character.charCodeAt(0)) },
    { path: 'qa-datasheets/unnumbered.step', name: 'box-original.step', type: 'application/octet-stream', bytes: encode("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('QA UNNUMBERED ORIGINAL'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n") },
  ];
  const documents = originalFiles.map(file => {
    files.set(file.path, new File([file.bytes], file.name, { type: file.type }));
    return { name: file.name, path: file.path, mimeType: file.type, size: file.bytes.byteLength, uploadedAt: '2026-12-15T01:00:00.000Z', uploadedBy: 'QA 目前使用者' };
  });
  const broken = { name: 'missing-original.pdf', path: 'qa-datasheets/missing-object.pdf', mimeType: 'application/pdf', size: 123, uploadedAt: '2026-12-15T01:00:00.000Z' };
  const common = { name: 'QA Datasheet 元件', manufacturer: 'QA Datasheet Vendor', virtualAlternative: 'QA-VIRTUAL-SHARED', trackingStatus: '', trackingHistory: [], specDocument: undefined, specDocuments: undefined };
  records.splice(0, records.length,
    makeRecord('U900', 900, { ...common, partNumber: 'PEGA-P1', manufacturerPartNumber: 'QA-DS-P1', specDocuments: [documents[0], documents[1]], specDocument: documents[0] }),
    makeRecord('U900', 902, { ...common, partNumber: 'PEGA-P2', manufacturerPartNumber: 'QA-DS-P2-ALT', manufacturer: 'QA Alternate Vendor', isGroupStart: false, specDocument: documents[2] }),
    makeRecord('U901', 901, { ...common, partNumber: 'PEGA-P1', manufacturerPartNumber: 'QA-DS-P1', specDocument: documents[0] }),
    makeRecord('U902', 903, { ...common, partNumber: '', manufacturerPartNumber: 'QA-DS-UNNUMBERED', virtualAlternative: 'VIRTUAL-ONLY', specDocument: documents[3] }),
    makeRecord('U903', 904, { ...common, partNumber: 'PEGA-FAILED', manufacturerPartNumber: 'QA-DS-FAILED', specDocument: broken }),
    makeRecord('U904', 905, { ...common, partNumber: 'PEGA-NO-SPEC', manufacturerPartNumber: 'QA-DS-NO-SPEC' }),
  );
  // Test-only expected original bytes for comparing files extracted from the downloaded ZIP and 7z.
  globalThis.__qaDatasheetFixture = {
    recordCount: 6, partCount: 4, groupCount: 5, uniqueAttachmentCount: 5, missingPartNumberCount: 1, missingSpecCount: 1,
    originals: originalFiles.map(file => ({ path: file.path, name: file.name, bytes: Array.from(file.bytes) })),
    expectedSuccessfulPaths: ['PEGA-P1/PEGA-P1.pdf', 'PEGA-P1/PEGA-P1_02.pdf', 'PEGA-P2/PEGA-P2.zip', '未編料/QA-DS-UNNUMBERED/QA-DS-UNNUMBERED.step'],
    expectedFailedPath: 'PEGA-FAILED/PEGA-FAILED.pdf',
  };
}
const seriesId = 'series:qa';
const stamp = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString();
const workspace = {
  id: 'bom:qa-board:v2:qa0002', name: 'QA 主板（僅隔離資料）', updatedAt: stamp(1), project: { projectId: project.id, projectName: project.name },
  payload: { ...seed, sourceFile: 'QA_主板_v2.xlsx', sheetName: 'QA', records, recordCount: records.length }, recordMeta: {},
  version: { seriesId, seriesName: 'QA 主板（僅隔離資料）', versionNumber: 2, label: 'EVT rev B', note: 'QA：移除 U9、新增 C1／J1／U1／J2、R10 改料', uploadedAt: stamp(1), uploadedBy: 'QA 目前使用者', previousWorkspaceId: 'bom:qa-board:v1:qa0001', isCurrent: true, currentChangedAt: stamp(1), carry: { matched: 6, orphaned: 1, manual: 0 } },
};
const previousWorkspace = {
  id: 'bom:qa-board:v1:qa0001', name: 'QA 主板（僅隔離資料）', updatedAt: stamp(9), project: { projectId: project.id, projectName: project.name },
  payload: { ...seed, sourceFile: 'QA_主板_v1.xlsx', sheetName: 'QA', records: [], recordCount: previousRecords.length }, recordMeta: {},
  version: { seriesId, seriesName: 'QA 主板（僅隔離資料）', versionNumber: 1, label: 'EVT rev A', note: '', uploadedAt: stamp(9), uploadedBy: 'QA 目前使用者', isCurrent: false, currentChangedAt: stamp(1) },
};
// ?qaPagesSplit (2026-11-21, V1 90 % / V2 60 %): the copies saved before 頁數進度 became the board's: V1 (current) moved on
// to 54/60 while V2 kept the 36/60 it copied at upload. Both versions must show 54/60, and a save writes both.
if (new URLSearchParams(window.location.search).has('qaPagesSplit')) {
  const pages = (done) => Array.from({ length: 60 }, (_, index) => ({ pageNumber: index + 1, status: index < done ? 'done' : 'pending', note: '' }));
  previousWorkspace.version = { ...previousWorkspace.version, isCurrent: true, currentChangedAt: stamp(0.9) };
  workspace.version = { ...workspace.version, isCurrent: false, currentChangedAt: stamp(0.9) };
  previousWorkspace.pageTracker = { totalPages: 60, currentPage: 54, pages: pages(54), updatedAt: stamp(0.5) };
  workspace.pageTracker = { totalPages: 60, currentPage: 36, pages: pages(36), updatedAt: stamp(1) };
}
const legacyWorkspace = {
  id: 'bom:qa-legacy', name: 'QA 舊格式 BOM.xlsx', updatedAt: stamp(20), project: undefined,
  payload: { ...seed, sourceFile: 'QA 舊格式 BOM.xlsx', sheetName: 'Sheet1', records: [], recordCount: 3 }, recordMeta: {},
};
const store = new Map([[workspace.id, workspace], [previousWorkspace.id, previousWorkspace], [legacyWorkspace.id, legacyWorkspace]]);
const fullRecords = new Map([[workspace.id, records], [previousWorkspace.id, previousRecords], [legacyWorkspace.id, previousRecords.slice(0, 3)]]);
// ?qaProjectParts: QA 專案 has a second board that shares U1 and J1 with the main board, adds a CPU and a connector
// of its own, and an archived board that 專案總料表 must leave out. ?qaProjectPartsFail: the second board fails once.
// The connector also sits on a row whose 位號 holds a number and whose quantity is "-", as real CE BOMs have.
if (new URLSearchParams(window.location.search).has('qaProjectParts')) {
  const subId = 'bom:qa-sub:v1:qa0101', oldId = 'bom:qa-old:v1:qa0201';
  const subRecords = [
    makeRecord('U3', 8, { qty: 2 }), makeRecord('J4', 7, { qty: 2 }),
    makeRecord('U20', 70, { name: 'QA CPU 子板主晶片', manufacturer: 'QA CPU CO', manufacturerPartNumber: 'QA-CPU-77', partNumber: '000-PHYSICAL-CPU', virtualAlternative: '' }),
    makeRecord('J30', 71, { name: 'QA CONN 子板高速連接器', manufacturer: 'QA CONN CO', manufacturerPartNumber: 'QA-CONN-88', partNumber: '', virtualAlternative: '', qty: 4 }),
    makeRecord('TEMP-QA-0001', 72, { name: 'QA CONN 子板高速連接器', manufacturer: 'QA CONN CO', manufacturerPartNumber: 'QA-CONN-88', partNumber: '', virtualAlternative: '', qty: '-' }),
  ];
  const version = (id, name) => ({ seriesId: `series:${id}`, seriesName: name, versionNumber: 1, label: '', note: '', uploadedAt: stamp(3), uploadedBy: 'QA 目前使用者', isCurrent: true, currentChangedAt: stamp(3) });
  store.set(subId, { id: subId, name: 'QA 子板（僅隔離資料）.xlsx', updatedAt: stamp(3), project: { projectId: project.id, projectName: project.name }, payload: { ...seed, sourceFile: 'QA 子板（僅隔離資料）.xlsx', sheetName: 'QA', records: [], recordCount: subRecords.length }, recordMeta: {}, version: version('qa-sub', 'QA 子板（僅隔離資料）.xlsx') });
  store.set(oldId, { id: oldId, name: 'QA 封存板（僅隔離資料）.xlsx', updatedAt: stamp(30), project: { projectId: project.id, projectName: project.name }, archive: { archivedAt: stamp(10), archivedBy: 'QA' }, payload: { ...seed, sourceFile: 'QA 封存板.xlsx', sheetName: 'QA', records: [], recordCount: 1 }, recordMeta: {}, version: version('qa-old', 'QA 封存板（僅隔離資料）.xlsx') });
  fullRecords.set(subId, subRecords);
  fullRecords.set(oldId, [makeRecord('U99', 99, { name: 'QA 封存板才有的料', manufacturerPartNumber: 'QA-ARCHIVED-ONLY' })]);
  if (new URLSearchParams(window.location.search).has('qaProjectPartsFail')) window.__qaFailOnce = new Set([subId]);
}
const safetyMode = new URLSearchParams(window.location.search).get('qaBomSafety');
if (safetyMode === 'empty') { store.clear(); fullRecords.clear(); }
if (safetyMode) window.__qaBomSafety = { reads: 0, writes: [] };

const snapshot = (preferredId) => [...store.values()].map(item => structuredClone({ ...item, payload: { ...item.payload, records: item.id === (preferredId ?? workspace.id) ? (fullRecords.get(item.id) ?? []) : [] }, isLoaded: item.id === (preferredId ?? workspace.id) }));
const liveRecords = new URLSearchParams(window.location.search).has('qaLiveRecords');
if (liveRecords) for (const item of store.values()) item.recordMeta = Object.fromEntries((fullRecords.get(item.id) ?? []).map(record => [record.id, { updatedAt: '2026-11-01T00:00:00.000Z' }]));
let lastRecordStamp = 0;
const nextRecordStamp = () => new Date(lastRecordStamp = Math.max(Date.now(), lastRecordStamp + 1)).toISOString();
const noteChannel = liveRecords || new URLSearchParams(window.location.search).has('qaLiveNotes') ? new BroadcastChannel(liveRecords ? 'qa-material-records' : 'qa-material-notes') : null;
const workspaceListeners = new Set();
function applyQaNote(workspaceId, noteSnapshot) {
  const row = noteSnapshot.record;
  const list = fullRecords.get(workspaceId);
  if (!list) return;
  const index = list.findIndex(item => item.id === row.id);
  if (index === -1) return;
  fullRecords.set(workspaceId, list.map(item => item.id === row.id ? row : item));
  const item = store.get(workspaceId);
  item.recordMeta[row.id] = noteSnapshot.recordMeta;
  if (liveRecords) lastRecordStamp = Math.max(lastRecordStamp, Date.parse(noteSnapshot.recordMeta.updatedAt));
  return { workspaceId, recordId: row.id, orderIndex: index, snapshot: noteSnapshot };
}
noteChannel?.addEventListener('message', ({ data: { workspaceId, noteSnapshot, missingPayload, silent, change: metadataChange } }) => {
  if (metadataChange) {
    workspaceListeners.forEach(listener => listener(metadataChange));
    if (liveRecords) setTimeout(() => { window.__qaLiveRecords.touches += 1; }, 50);
    return;
  }
  const change = applyQaNote(workspaceId, noteSnapshot);
  if (change && !silent && !globalThis.__qaMuteNoteUpdates) workspaceListeners.forEach(listener => listener({ workspaceIds: [workspaceId], records: [missingPayload ? { workspaceId, recordId: change.recordId } : change] }));
});
if (liveRecords) window.__qaLiveRecords = {
  loads: 0,
  catchups: 0,
  touches: 0,
  record: id => structuredClone(fullRecords.get(workspace.id)?.find(record => record.id === id)),
  touch() {
    const { sourceFile, sheetName, generatedAt, recordCount } = workspace.payload;
    const change = { workspaceIds: [workspace.id], records: [], workspaceHeaders: [{ id: workspace.id, name: workspace.name, sourceFile, sheetName, generatedAt, recordCount }], preferenceWorkspaceIds: [], invalidatedWorkspaceIds: [] };
    workspaceListeners.forEach(listener => listener(change));
    noteChannel.postMessage({ change });
  },
  patch(id, fields, missingPayload = false, silent = false) {
    const record = fullRecords.get(workspace.id)?.find(record => record.id === id);
    if (!record) throw new Error('QA record not found');
    const noteSnapshot = { record: { ...record, ...fields }, recordMeta: { updatedAt: nextRecordStamp() } };
    const change = applyQaNote(workspace.id, noteSnapshot);
    if (!silent) workspaceListeners.forEach(listener => listener({ workspaceIds: [workspace.id], records: [missingPayload ? { workspaceId: workspace.id, recordId: id } : change] }));
    noteChannel.postMessage({ workspaceId: workspace.id, noteSnapshot, missingPayload, silent });
  },
  silentPatch(id, fields) { this.patch(id, fields, false, true); },
};

export class BomRecordConflictError extends Error {}
export const loadCachedBomWorkspacesDetailed = async () => safetyMode === 'read-error' ? { mode: 'remote', workspaces: snapshot(workspace.id) } : null;
export const loadBomWorkspacesDetailed = async (preferredId, options = {}) => {
  if (safetyMode) window.__qaBomSafety.reads += 1;
  if (safetyMode === 'read-error') throw new Error('QA simulated read failure');
  if (liveRecords) window.__qaLiveRecords.loads += 1;
  const result = { mode: 'remote', workspaces: snapshot(store.has(preferredId) ? preferredId : undefined) };
  options.onPreview?.(result);
  return result;
};
export const loadBomWorkspaceArchives = async () => new Map([...store.values()].flatMap(item => (item.archive ? [[item.id, item.archive]] : [])));
export const loadBomWorkspaceProjects = async () => new Map([...store.values()].flatMap(item => (item.project ? [[item.id, item.project]] : [])));
export const loadBomWorkspaceVersions = async () => new Map([...store.values()].flatMap(item => (item.version ? [[item.id, item.version]] : [])));
export const loadPageTrackerMap = async () => new Map([...store.values()].flatMap(item => (item.pageTracker ? [[item.id, item.pageTracker]] : [])));
export const loadTableColorThemeMap = async () => new Map([...store.values()].flatMap(item => (item.tableColorTheme ? [[item.id, item.tableColorTheme]] : [])));
export const loadBomWorkspaceForWrite = async (target) => { await new Promise(resolve => setTimeout(resolve, 120)); if (!fullRecords.has(target.id)) throw new Error('QA：找不到這個版本'); const rows = structuredClone(fullRecords.get(target.id)); return { ...target, payload: { ...target.payload, records: rows, recordCount: rows.length }, recordMeta: structuredClone(store.get(target.id)?.recordMeta ?? {}) }; };
export const loadBomWorkspaceRecords = async (workspaceId) => {
  await new Promise(resolve => setTimeout(resolve, 120));
  if (window.__qaFailOnce?.delete(workspaceId)) throw new Error('QA：模擬讀取失敗');
  if (!fullRecords.has(workspaceId)) throw new Error('QA：找不到這個版本');
  return structuredClone(fullRecords.get(workspaceId));
};
// The real one reads this browser's copy first; the QA store is in memory, so it simply reads the version.
export const loadBomVersionRecords = async (workspaceId) => {
  window.__qaVersionLoads = [...(window.__qaVersionLoads ?? []), workspaceId];
  return loadBomWorkspaceRecords(workspaceId);
};
export const loadBomWorkspaceRecordChanges = async (current) => {
  const change = { workspaceIds: [current.id], records: [] };
  if (!liveRecords || !fullRecords.has(current.id)) return change;
  window.__qaLiveRecords.catchups += 1;
  const rows = fullRecords.get(current.id), target = store.get(current.id);
  if (rows.length !== current.payload.records.length || rows.some((record, index) => record.id !== current.payload.records[index]?.id)) {
    return { ...change, invalidatedWorkspaceIds: [current.id] };
  }
  change.records = rows.flatMap((record, orderIndex) => {
    const recordMeta = target.recordMeta[record.id];
    return recordMeta?.updatedAt !== current.recordMeta?.[record.id]?.updatedAt
      ? [{ workspaceId: current.id, recordId: record.id, orderIndex, snapshot: { record, recordMeta } }] : [];
  });
  return structuredClone(change);
};
export const subscribeBomWorkspaceChanges = (listener, onStatusChange) => {
  let active = true;
  workspaceListeners.add(listener);
  queueMicrotask(() => { if (active) onStatusChange?.('SUBSCRIBED'); });
  return () => { active = false; workspaceListeners.delete(listener); };
};
export const saveBomWorkspace = async (next) => { if (safetyMode) window.__qaBomSafety.writes.push({ method: 'save', id: next.id }); store.set(next.id, structuredClone({ ...next, payload: { ...next.payload, records: [] } })); fullRecords.set(next.id, structuredClone(next.payload.records)); };
export const saveBomWorkspacePageTracker = async (id, pageTracker) => { const item = store.get(id); if (item) item.pageTracker = pageTracker; };
export const saveBomWorkspaceArchive = async (id, archive) => { const item = store.get(id); if (item) item.archive = archive ?? undefined; };
export const saveBomWorkspaceProject = async (id, nextProject) => { const item = store.get(id); if (item) item.project = nextProject ?? undefined; };
export const saveBomWorkspaceVersion = async (id, version) => { const item = store.get(id); if (item) item.version = structuredClone(version); };
export const saveBomWorkspaceTableColorTheme = async (id, theme) => {
  if (globalThis.__qaFailTableThemeSave) throw new Error('QA simulated save failure');
  const item = store.get(id); if (item) item.tableColorTheme = structuredClone(theme);
};
export const removeBomWorkspace = async (id) => { if (safetyMode) window.__qaBomSafety.writes.push({ method: 'delete', id }); store.delete(id); fullRecords.delete(id); };
export const saveBomWorkspaceRecord = async (target, record) => {
  if (globalThis.__qaBomRecordSaveGate) await globalThis.__qaBomRecordSaveGate;
  const list = fullRecords.get(target.id) ?? [];
  const index = list.findIndex(item => item.id === record.id);
  if (liveRecords && index >= 0 && target.recordMeta?.[record.id]?.updatedAt !== store.get(target.id).recordMeta[record.id]?.updatedAt) throw new BomRecordConflictError('QA record revision conflict');
  if (index >= 0) list[index] = structuredClone(record); else list.push(structuredClone(record));
  fullRecords.set(target.id, list);
  if (!liveRecords && target.updatedAt && store.has(target.id)) store.get(target.id).updatedAt = target.updatedAt;
  const recordMeta = { updatedAt: liveRecords ? nextRecordStamp() : new Date().toISOString(), updatedBy: user.displayName, version: 1 };
  if (liveRecords) {
    const noteSnapshot = { record: structuredClone(record), recordMeta };
    const change = applyQaNote(target.id, noteSnapshot);
    workspaceListeners.forEach(listener => listener({ workspaceIds: [target.id], records: [change] }));
    noteChannel.postMessage({ workspaceId: target.id, noteSnapshot });
  }
  return recordMeta;
};
export const loadBomWorkspaceNoteRecord = async (workspaceId, recordId) => {
  if (globalThis.__qaFailNoteRead) throw new Error('QA simulated Note read failure');
  const record = fullRecords.get(workspaceId)?.find(item => item.id === recordId);
  return record ? structuredClone({ record, recordMeta: store.get(workspaceId).recordMeta[recordId] }) : null;
};
export const saveBomWorkspaceNote = async (workspaceId, recordId, note, expectedNote, assertWrite = () => {}) => {
  assertWrite();
  if (globalThis.__qaNoteWriteDelay) await new Promise(resolve => setTimeout(resolve, globalThis.__qaNoteWriteDelay));
  assertWrite();
  if (globalThis.__qaFailNoteSave) throw new Error('QA simulated Note save failure');
  const target = store.get(workspaceId);
  if (user.access === 'none' || target.version?.isCurrent === false) throw new Error('Note access denied');
  const current = fullRecords.get(workspaceId)?.find(item => item.id === recordId);
  if (!current || (current.note ?? '') !== expectedNote) throw new BomRecordConflictError();
  const noteSnapshot = { record: { ...current, note }, recordMeta: { updatedAt: new Date().toISOString() } };
  applyQaNote(workspaceId, noteSnapshot);
  noteChannel?.postMessage({ workspaceId, noteSnapshot });
  return structuredClone(noteSnapshot);
};
