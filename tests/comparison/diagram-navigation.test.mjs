import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as reviewTools from "../../src/components/comparison/reviewTools.ts";
import { runToken } from "../../src/components/comparison/filters.ts";
import { runListItem } from "../../src/components/comparison/storage.ts";
import * as files from "../../src/components/comparison/files.ts";
import * as inputBytes from "../../src/components/comparison/inputBytes.ts";
import * as datasheetSelection from "../../src/components/comparison/datasheetSelection.ts";
import * as diagramZoom from "../../src/components/comparison/diagramZoom.ts";
import * as runPresentation from "../../src/components/comparison/runPresentation.ts";
import { missingAddressSummary } from "../../src/components/comparison/controlSignals.ts";
import vm from "node:vm";
import ts from "typescript";

const accountA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accountB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
const children = node => !node || typeof node !== "object" ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(children)];
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : !node || typeof node !== "object" ? "" : [node.props?.children].flat(Infinity).map(text).join("");

function hooks() {
  const states = [], refs = [], memos = [], effects = [];
  let stateIndex = 0, refIndex = 0, memoIndex = 0, effectIndex = 0;
  const changed = (before, after) => !before || !after || before.length !== after.length || after.some((value, index) => !Object.is(value, before[index]));
  const react = {
    Suspense: "Suspense", lazy: () => "LazyDiagramEditor",
    useState(initial) { const index = stateIndex++; if (!(index in states)) states[index] = typeof initial === "function" ? initial() : initial; return [states[index], next => { states[index] = typeof next === "function" ? next(states[index]) : next; }]; },
    useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial }; },
    useMemo(make, dependencies) { const index = memoIndex++; if (!memos[index] || changed(memos[index].dependencies, dependencies)) memos[index] = { value: make(), dependencies }; return memos[index].value; },
    useCallback(callback, dependencies) { return react.useMemo(() => callback, dependencies); },
    useEffect(setup, dependencies) { const index = effectIndex++; if (!effects[index] || changed(effects[index].dependencies, dependencies)) { effects[index]?.cleanup?.(); effects[index] = { setup, dependencies, pending: true }; } },
    useLayoutEffect(setup, deps) { react.useEffect(setup, deps); },
  };
  return {
    react,
    reset() { stateIndex = refIndex = memoIndex = effectIndex = 0; },
    async flush() { for (const effect of effects) if (effect.pending) { effect.pending = false; effect.cleanup = effect.setup(); } await new Promise(resolve => setImmediate(resolve)); },
    dispose() { for (const effect of effects) effect.cleanup?.(); },
  };
}

function component(path, exported, replacements) {
  const hook = hooks();
  const source = ts.transpileModule(readFileSync(new URL(`../../src/components/comparison/${path}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {};
  class BrowserURL extends URL { static createObjectURL() { return "blob:synthetic"; } static revokeObjectURL() {} }
  const context = {
    exports, URL: BrowserURL, URLSearchParams, Blob, TextEncoder, console,
    require(name) {
      if (name === "react") return hook.react;
      if (name === "@/components/common/recoverableLazy") return { recoverableLazy: hook.react.lazy };
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "Fragment" };
      if (name in replacements) return replacements[name];
      return new Proxy({}, { get: (_, key) => String(key) });
    },
  };
  vm.runInNewContext(source, Object.assign(context, { setTimeout, clearTimeout }), { filename: path });
  return { ...hook, render(props) { hook.reset(); return exports[exported](props); } };
}

function session() {
  return { version: 1, id: '["QA","EVT","DVT"]', projectName: "QA", replies: {}, history: [], savedAt: "2026-10-15T00:00:00Z", result: { powerTree: {}, powerTreeA: {}, findings: [], capRows: [], rows: [], inputIssues: [], warnings: [], library: [], artifacts: [], meta: { a: { label: "EVT" }, b: { label: "DVT" }, tool_version: "QA" } } };
}

function workspace(tab = "diagram", stored = [], engine = { mode: "browser", url: "", token: "" }) {
  let currentAccount = accountA;
  let editable = true;
  const filters = { tab };
  const updates = [];
  const requests = [];
  const saved = [];
  const harness = component("ComparisonWorkspace.tsx", "default", {
    "./useBomWorkspace": { useBomWorkspace: () => ({}) },
    "@/components/auth/UserContext": { useUser: () => ({ user: { userId: currentAccount, displayName: "QA" } }) },
    "@/hooks/use-mobile": { useIsCompactLayout: () => false },
    "@/hooks/usePermissions": { usePermissions: () => ({ canEditModule: () => editable }) },
    "@/hooks/useWorkspaceMutationScope": { useWorkspaceMutationScope: () => ({ capture: () => ({ accountId: currentAccount }), assertCurrent() {} }) },
    "./useRuleProfile": { useComparisonRules: () => ({ name: "全部開啟", switches: { tp_review: true, coupon_review: true }, options: { ruleProfile: null } }) },
    "./useComparisonHistory": { useComparisonHistory: () => ({ async remember() {} }) },
    "./useLiveReview": { useLiveReview: () => undefined },
    "./reviewScope": { allRows: result => [...result.rows, ...result.heldRows ?? []] },
    "./useComparisonFilters": { useComparisonFilters: () => ({ filters, update(key, value) { updates.push([key, value]); filters[key] = value; }, openLibraryImport() { filters.tab = "library"; updates.push(["libraryPanel", "import"]); }, clear() {}, selectRun() {} }) },
    "./runtime": { createRuntime: () => ({ generation: 0, cancel() {}, async request(type, payload) {
      requests.push({ type, payload });
      return { ...session().result, mode: type === "single" ? "single" : "compare", meta: { a: { label: payload.aLabel }, b: { label: payload.bLabel } },
        ctrlPull: { tables: { warn: [{ Net: "PAPER_EN" }, { Net: "PAPER_RST" }] } } };
    } }) },
    "./engineSettings": { readEngineSettings: () => engine, writeEngineSettings() {}, engineHost: url => new URL(url).host },
    "./storage": { runListItem, async readSession(id, run) { return id === accountA ? stored.find(item => item.id === run) : undefined; }, async listSessions(id) { return id === accountA ? stored : []; }, async readLibrary() { return "devices: []\n"; }, async saveSession(id, entry) { saved.push([id, entry]); return entry; } },
    "./backup": { async ensureBackupCapacity() {}, recordedSourcePaths() { return false; } },
    "./files": files,
    "./inputBytes": inputBytes,
    "./reviewTools": reviewTools,
    "./filters": { runToken },
    "./runPresentation": runPresentation,
    "./datasheetSelection": datasheetSelection,
    // 位址庫 list of parts without an address table (2026-12-02): computed from the open result on every render.
    "./controlSignals": { missingAddressSummary },
    // 失敗紀錄 (2026-11-19): the page holds the backend adapter it records failures through; nothing is sent here.
    "./feedback/supabaseAdapter": { createSupabaseFeedbackAdapter: () => ({}) },
  });
  let tree;
  const render = () => tree = harness.render();
  return {
    render,
    async settle() { for (let index = 0; index < 3; index++) { await harness.flush(); render(); } },
    get tree() { return tree; },
    editor() { return children(tree).find(node => node.type === "LazyDiagramEditor"); },
    chart() { return children(tree).find(node => node.type === "ComparisonCharts"); },
    setAccount(value) { currentAccount = value; }, setEditable(value) { editable = value; },
    updates, requests, saved, dispose: harness.dispose,
  };
}

test("the diagram tab opens a lazily loaded editor without requiring a comparison session", async () => {
  const harness = workspace();
  harness.render(); await harness.settle();
  const editor = harness.editor();
  assert.ok(editor);
  assert.equal(editor.key, accountA);
  assert.equal(editor.props.accountId, accountA);
  assert.equal(editor.props.session, null);
  assert.equal(editor.props.canEdit, true);
  assert.equal(editor.props.initialSource, undefined);
  assert.ok(children(harness.tree).some(node => node.type === "Suspense"));
  assert.doesNotMatch(text(harness.tree), /先建立一份比對/);
  const header = children(harness.tree).find(node => node.type === "ComparisonShell");
  const feedback = header.props.feedback;
  assert.equal(feedback.type, "ComparisonFeedback");
  assert.equal(feedback.props.tab, "compare");
  assert.match(feedback.props.projectName, /圖表編輯器/);
  harness.dispose();
});

test("editing a chart navigates to the editor with the B revision exactly until the request is consumed", async () => {
  for (const kind of ["power", "i2c"]) {
    const stored = session();
    const harness = workspace(kind, [stored]);
    harness.render(); await harness.settle();
    harness.chart().props.onEdit(kind);
    harness.render();
    const editor = harness.editor();
    assert.deepEqual(harness.updates.at(-1), ["tab", "diagram"]);
    assert.equal(editor.props.initialSource.kind, kind);
    assert.equal(editor.props.initialSource.revision, "b");
    assert.equal(editor.props.session, stored);
    const initialSource = editor.props.initialSource;
    harness.render();
    assert.equal(harness.editor().props.initialSource, initialSource, "Unrelated parent renders must not create another import request");
    editor.props.onSourceConsumed(); harness.render();
    assert.equal(harness.editor().props.initialSource, undefined);
    harness.dispose();
  }
});

test("account switching removes the previous session and import request before account effects complete", async () => {
  const harness = workspace("power", [session()]);
  harness.render(); await harness.settle();
  harness.chart().props.onEdit("power"); harness.render();
  assert.ok(harness.editor().props.initialSource);
  harness.setAccount(accountB); harness.render();
  const editor = harness.editor();
  assert.equal(editor.key, accountB);
  assert.equal(editor.props.accountId, accountB);
  assert.equal(editor.props.session, null);
  assert.equal(editor.props.initialSource, undefined);
  await harness.settle();
  assert.equal(harness.editor().props.session, null);
  harness.dispose();
});

test("read-only accounts cannot request chart imports and receive a read-only blank editor", async () => {
  const harness = workspace("power", [session()]);
  harness.setEditable(false);
  harness.render(); await harness.settle();
  assert.equal(harness.chart().props.canEdit, false);
  harness.chart().props.onEdit("power");
  assert.deepEqual(harness.updates, []);
  harness.dispose();
  const blank = workspace(); blank.setEditable(false); blank.render(); await blank.settle();
  assert.equal(blank.editor().props.canEdit, false);
  blank.dispose();
});

test("chart toolbar sends its own chart kind and disables editing when not authorized", () => {
  const edits = [];
  const harness = component("ComparisonCharts.tsx", "ComparisonCharts", {
    "./diagramViews": { readDiagramViews: () => ({ compact: "<svg></svg>", expanded: "", instructions: [], legend: [], notes: [] }) },
    "./diagramZoom": diagramZoom,
  });
  const render = (props, panelKind = props.kind) => {
    const tree = harness.render({ artifact: { name: "paper.html" }, blockArtifact: { name: "simple.html" }, ...props });
    const panel = children(tree).find(node => typeof node.type === "function" && node.props.kind === panelKind);
    return panel.type(panel.props);
  };
  const detail = render({ kind: "i2c", canEdit: true });
  assert.equal(children(detail).some(node => node.type === "Button" && text(node) === "編輯此圖"), false);
  for (const kind of ["power", "i2c"]) {
    const tree = render({ kind, canEdit: true, onEdit: value => edits.push(value) }, kind === "i2c" ? "i2c-block" : kind);
    const edit = children(tree).find(node => node.type === "Button" && text(node) === "編輯此圖");
    assert.equal(edit.props.disabled, false);
    edit.props.onClick();
  }
  assert.deepEqual(edits, ["power", "i2c"]);
  const tree = render({ kind: "power", canEdit: false, onEdit: value => edits.push(value) });
  const edit = children(tree).find(node => node.type === "Button" && text(node) === "編輯此圖");
  assert.equal(edit.props.disabled, true);
  edit.props.onClick();
  assert.deepEqual(edits, ["power", "i2c"]);
});

test("graph-initiated single runs finish on the overview and can revisit their own page, open that board's control rows and preserve compare-only files", async () => {
  const board = paths => ({ classification: { selected: Object.fromEntries(["pstchip", "pstxnet", "pstxprt"].map(role => [role, (paths ? paths + "/Netlist/" : "") + role + ".dat"])), reasons: {}, bomParents: [] }, selected: {}, files: ["pstchip.dat", "pstxnet.dat", "pstxprt.dat"].map(name => {
    const file = new File(["paper"], name);
    if (paths) Object.defineProperty(file, "webkitRelativePath", { value: paths + "/Netlist/" + name });
    return file;
  }) });
  for (const [origin, page, folder] of [["power", "Power Tree", ""], ["i2c", "I²C Map", "紙板乙"]]) {
    const h = workspace("compare");
    h.render(); await h.settle();
    const btn = label => children(h.tree).find(n => n.type === "Button" && text(n) === label);
    const field = () => children(h.tree).find(n => n.props.id === "comparison-option-railDomain");
    const input = side => children(h.tree).find(n => n.type === "ComparisonInputs" && n.props.side === side);
    const csv = new File(["rail,domain\nPAPER,TEST"], "paper-domain.csv");
    field().props.onChange(csv);
    input("A").props.onChange(board("FolderA")); input("B").props.onChange(board("FolderB")); h.render();
    const navigate = tab => { children(h.tree).find(node => node.type === "ComparisonShell").props.navigate(tab); h.render(); };
    navigate(origin);
    btn("只畫單板圖").props.onClick(); h.render();
    assert.deepEqual(h.updates.at(-1), ["tab", "compare"]);
    assert.equal(field(), undefined);
    const single = input("B");
    assert.equal(single.props.single, true);
    single.props.onChange(board(folder)); single.props.onLabel(""); h.render();
    const run = () => children(h.tree).find(n => n.props["data-testid"] === "comparison-run");
    assert.equal(run().props.disabled, false);
    run().props.onClick(); await h.settle();
    assert.equal(h.requests.length, 1);
    const { type, payload } = h.requests[0];
    assert.equal(type, "single");
    assert.equal(payload.aLabel, folder || "BOARD");
    assert.equal(payload.bLabel, folder || "BOARD");
    assert.equal("railDomain" in payload.options, false);
    assert.equal(h.saved[0][1].projectName, folder || "BOARD");
    assert.deepEqual(h.updates.at(-1), ["tab", "compare"]);
    assert.match(text(h.tree), /完成總覽/);
    btn(page).props.onClick(); h.render();
    assert.deepEqual(h.updates.at(-1), ["tab", origin]);
    const source = h.chart().props.sourceTools;
    children(source).find(node => node.type === "Button" && text(node) === "控制訊號 PU／PD · 待確認 2 筆").props.onClick(); h.render();
    const control = children(h.tree).find(n => n.type === "ComparisonControlSignals");
    assert.equal(control.props.session, h.saved[0][1]);
    assert.deepEqual(h.updates.at(-1), ["tab", "control"]);
    navigate("compare");
    btn("更換來源檔，重新比對").props.onClick(); h.render();
    btn("A／B 版本比對").props.onClick(); h.render();
    assert.equal(field().props.file, csv);
    run().props.onClick(); await h.settle();
    assert.equal(h.requests[1].type, "run");
    assert.equal(h.requests[1].payload.structuredProgress, true);
    assert.equal(h.requests[1].payload.options.ruleProfile, null);
    assert.equal(h.requests[1].payload.options.railDomain.path, csv.name);
    assert.equal(new TextDecoder().decode(h.requests[1].payload.options.railDomain.bytes), await csv.text());
    h.dispose();
  }
});

test("the input and library share files across navigation, reset on account change, and report the active PDF destination", async () => {
  for (const mode of ["browser", "server"]) {
    const h = workspace("compare", [], { mode, url: "https://engine.test:8042/service", token: "" });
    h.render(); await h.settle();
    const view = type => children(h.tree).find(n => n.type === type);
    const click = label => { children(h.tree).find(n => n.type === "Button" && text(n) === label).props.onClick(); h.render(); };
    const fields = () => children(h.tree).filter(n => n.props.id?.startsWith("comparison-option-")).map(n => n.props.label);
    const all = ["Net 電壓對照 CSV", "電源域 CSV", "I²C Block Diagram 對照 CSV", "自訂 Power 庫 YAML", "規則設定 YAML"];
    assert.deepEqual(fields(), all);
    click("單板檢查"); assert.deepEqual(fields(), [all[0], all[2], all[3], all[4]]);
    click("A／B 版本比對");
    const sheets = ["ZZ9002.pdf", "ZZ9000.pdf", "tmp9999.PDF"].map(name => ({ name, webkitRelativePath: "folder/" + name }));
    view("DatasheetFiles").props.onChange(sheets); h.render();
    click("前往位址庫");
    assert.deepEqual(h.updates.at(-1), ["libraryPanel", "import"]);
    let library = view("ComparisonLibrary").props;
    assert.equal(library.selection.files, sheets);
    assert.equal(library.selection.activePath, "folder/tmp9999.PDF");
    const guide = children(view("ComparisonShell").props.tools).find(n => n.type === "ComparisonGuide");
    assert.equal(guide.props.processing, library.processing);
    assert.match(library.processing, mode === "server" ? /所選的 PDF 會送到設定的伺服器 engine\.test:8042 處理/ : /只在這台電腦的瀏覽器處理/);
    library.onFiles(sheets.slice(1)); h.render();
    view("ComparisonShell").props.navigate("review"); h.render(); view("ComparisonShell").props.navigate("compare"); h.render(); assert.deepEqual(view("DatasheetFiles").props.value, sheets.slice(1));
    click("前往位址庫"); h.setAccount(accountB); h.render(); await h.settle();
    library = view("ComparisonLibrary").props;
    assert.equal(library.selection.files.length, 0);
    assert.equal(Object.keys(library.selection.work).length, 0);
    h.dispose();
  }
});

test("single-board and comparison results show each skipped library rule in the open report hints", async () => {
  const warnings = ["使用者位址庫第 2 筆（ZZ9999）已略過：位址 0xFF 超過 7-bit"];
  for (const mode of ["compare", "single"]) {
    const stored = session();
    stored.result.mode = mode;
    stored.result.warnings = warnings;
    const h = workspace("compare", [stored]);
    h.render(); await h.settle();
    const reports = children(h.tree).find(node => node.type === "details" && node.props.className?.includes("comparison-reports"));
    assert.equal(reports?.props.open, true);
    const hints = children(reports).find(node => node.type === "details" && node.props.className === "comparison-report-hints");
    assert.equal(hints?.props.open, true);
    assert.equal(text(children(hints).find(node => node.type === "summary")), "解析與輸出提示 · 1");
    assert.deepEqual(children(hints).filter(node => node.type === "p").map(text), warnings);
    h.dispose();
  }
});
