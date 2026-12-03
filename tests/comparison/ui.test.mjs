import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const read = path => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const librarySource = await read("src/components/comparison/ComparisonLibrary.tsx");

function libraryHarness(request) {
  const state = [], effects = [], refs = [];
  let cursor = 0, effectCursor = 0, refCursor = 0, tree;
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const hooks = {
    useState(initial) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial; return [state[index], value => { state[index] = typeof value === "function" ? value(state[index]) : value; }]; },
    useRef(initial) { const index = refCursor++; return refs[index] ??= { current: initial }; },
    useEffect(effect, deps) { const index = effectCursor++; if (!effects[index] || deps.some((value, i) => value !== effects[index].deps[i])) { effects[index]?.cleanup?.(); effects[index] = { deps, setup: effect, pending: effect }; } },
  };
  const source = ts.transpileModule(librarySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, URL, URLSearchParams, window: { location: { search: "", href: "https://example.test/?workspace=comparison&comparisonTab=library" }, addEventListener() {}, removeEventListener() {} }, require(name) { if (name === "react") return hooks; if (name === "react/jsx-runtime") return { jsx, jsxs: jsx }; return new Proxy({}, { get: (_, key) => key === "replaceWorkspaceHistory" ? () => {} : String(key) }); } };
  vm.runInNewContext(source, context);
  const entries = [], saves = [];
  const props = { selection: { files: [], activePath: "", work: {} }, runtime: { request }, yaml: "devices: []\n", entries, onEntries(next) { entries.splice(0, entries.length, ...next); }, onSave: async yaml => saves.push(yaml), canEdit: true, signedBy: "Tester", busy: false, runJob: async work => { try { return await work(); } catch { return undefined; } } };
  const render = () => { cursor = 0; effectCursor = 0; refCursor = 0; tree = context.exports.ComparisonLibrary(props); return tree; };
  const flush = async () => { for (const effect of effects) if (effect.pending) { const pending = effect.pending; delete effect.pending; effect.cleanup = pending(); } await new Promise(resolve => setImmediate(resolve)); return render(); };
  const unmount = () => effects.forEach(effect => effect.cleanup?.());
  const replayEffects = () => { unmount(); effects.forEach(effect => { effect.cleanup = effect.setup(); }); };
  return { render, flush, unmount, replayEffects, entries, saves, get tree() { return tree; } };
}
function nodes(node) { if (!node || typeof node !== "object") return []; return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
function content(node) { if (typeof node === "string" || typeof node === "number") return String(node); if (!node || typeof node !== "object") return ""; return [node.props?.children].flat(Infinity).map(content).join(""); }
const result = { entries: [{ name: "Built-in device", verified: false }], yaml: "devices: []\n", errors: [], warnings: [] };

test("opening the library loads its rows automatically without saving user data", async () => {
  const requests = [];
  const harness = libraryHarness(async (...args) => { requests.push(args); return result; });
  harness.render();
  assert.match(content(harness.tree), /正在載入位址庫/);
  await harness.flush();
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], "library");
  assert.equal(harness.entries[0].name, "Built-in device");
  assert.deepEqual(harness.saves, []);
  assert.doesNotMatch(content(harness.tree), /尚未載入位址庫/);
});

test("library failure keeps the table headings and offers a working retry", async () => {
  let attempts = 0;
  const harness = libraryHarness(async () => { if (++attempts === 1) throw new Error("網路中斷"); return result; });
  harness.render(); await harness.flush();
  assert.match(content(harness.tree), /網路中斷/);
  assert.deepEqual(nodes(harness.tree).filter(node => node.type === "TableHead").map(content), ["來源", "名稱", "料號規則", "位址", "已驗證", "簽核", "出處"]);
  const retry = nodes(harness.tree).find(node => node.type === "Button" && content(node) === "重新載入");
  assert.ok(retry, "retry must be reachable in the empty table");
  await retry.props.onClick(); await harness.flush();
  assert.equal(attempts, 2);
  assert.equal(harness.entries.length, 1);
});

test("invalid user rules keep available library rows visible and do not save", async () => {
  const harness = libraryHarness(async () => ({ ...result, errors: ["使用者 YAML 格式無效"] }));
  harness.render(); await harness.flush();
  assert.match(content(harness.tree), /使用者 YAML 格式無效/);
  assert.equal(harness.entries[0]?.name, "Built-in device");
  assert.deepEqual(harness.saves, []);
});

test("leaving the library discards an unfinished load result", async () => {
  let resolve;
  const harness = libraryHarness(() => new Promise(done => { resolve = done; }));
  harness.render(); await harness.flush(); assert.equal(typeof resolve, "function", "mount must initiate a load"); harness.unmount(); resolve(result);
  await new Promise(done => setImmediate(done));
  assert.equal(harness.entries.length, 0);
});

test("initial effect replay keeps one load and accepts its result", async () => {
  let resolve, requests = 0;
  const harness = libraryHarness(() => { requests++; return new Promise(done => { resolve = done; }); });
  harness.render(); await harness.flush(); harness.replayEffects();
  assert.equal(requests, 1, "initial load must not be duplicated by effect replay");
  resolve(result); await harness.flush();
  assert.equal(harness.entries.length, 1);
  assert.doesNotMatch(content(harness.tree), /載入未完成/);
});

test("results expose semantic severity and change state while filters remain persistent", async () => {
  const source = await read("src/components/comparison/ComparisonResults.tsx");
  assert.match(source, /data-severity=\{row\.severity\}/);
  assert.match(source, /comparison-row-status is-\$\{row\.status\.toLowerCase\(\)\}/);
  assert.ok(source.indexOf('className="comparison-filterbar"') < source.indexOf('<Table className="comparison-result-table"'));
  assert.match(source, /清除\$\{chip\.field\}條件/);
  assert.match(source, /onClick=\{clear\}>全部清除/);
});

test("the report list is open by default, so the Excel tracker is found without a click", async () => {
  // 2026-11-19, a colleague: folded by default, people did not find the Excel tracker and the other reports.
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const ast = ts.createSourceFile("Workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let opening;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === "details"
      && node.attributes.properties.some(attribute => attribute.name?.getText(ast) === "className" && attribute.initializer?.getText(ast) === '"comparison-section comparison-reports"')) opening = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(opening, "the report list is a section of the result");
  const attribute = name => opening.attributes.properties.find(item => item.name?.getText(ast) === name);
  const open = attribute("open");
  assert.ok(open, "open without a click");
  assert.ok(!open.initializer || open.initializer.expression?.getText(ast) === "true", "always open, not tied to a condition that could fold it again");
  const key = attribute("key")?.initializer?.getText(ast) ?? "";
  assert.ok(key.includes("session.id") && key.includes("reportRuns"), "another result and a finished comparison show it open again");
  assert.ok(!key.includes("savedAt"), "saving a reply must not open a list the user folded");
  assert.ok(source.includes("setReportRuns(count => count + 1)"), "a finished comparison counts as a new list");
  assert.match(await read("src/components/comparison/ComparisonGuide.tsx"), /「報表與完整資料」下載（預設展開）/);
});

test("the comparison header loads just the version manifest and the datasheet shortcut opens the address library", async () => {
  const workspace = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const version = await read("src/components/comparison/ComparisonEngineVersion.tsx");
  assert.match(workspace, /comparison-page-header[\s\S]*?<ComparisonEngineVersion \/>/);
  assert.match(version, /comparison\/engine\/manifest\.json/);
  assert.match(version, /引擎 \$\{[^}]*version\} · \$\{[^}]*revision\}/);
  assert.doesNotMatch(version, /new Worker|createRuntime|loadPackage/);
  for (const entry of ["src/App.tsx", "src/pages/Index.tsx"]) assert.doesNotMatch(await read(entry), /engine\/manifest\.json|ComparisonEngineVersion/);
  assert.match(workspace, /IC Datasheet 規格書 PDF（選用）[\s\S]{0,220}title="[^"]+" onClick=\{\(\) => update\("tab", "library"\)\}>前往位址庫/);
});

test("a comparison without a B annotation explains missing input separately from report failure", async () => {
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const message = "B 資料夾沒有線路圖 PDF，這次沒有產生框選標註檔。把 OrCAD 匯出的 PDF 放進 B 資料夾再跑即可。";
  assert.ok(source.includes(message));
  assert.match(source, /filters\.tab === "compare" && session\.result\.mode !== "single" && !schematic/);
  assert.match(source, /hasSchematicPdfB \?\? session\.result\.ctrlPull\?\.hasPdf/);
});

test("the optional tools are open by default too, below the run button", async () => {
  // 2026-11-19, the same request: a folded 選用工具 is not found either. It stays optional and can be folded by hand.
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const ast = ts.createSourceFile("Workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let opening;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === "details"
      && node.attributes.properties.some(attribute => attribute.name?.getText(ast) === "className" && attribute.initializer?.getText(ast) === '"comparison-optional"')) opening = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(opening, "the optional tools are one section");
  const open = opening.attributes.properties.find(attribute => attribute.name?.getText(ast) === "open");
  assert.ok(open && (!open.initializer || open.initializer.expression?.getText(ast) === "true"), "open without a click, not tied to a condition");
  assert.ok(source.indexOf('className="comparison-run-actions"') < source.indexOf('className="comparison-optional"'), "the run button is not pushed down by them");
  // The notes about skipped checks and reports that failed sit under the report list; the manual tells people to read them.
  assert.ok(source.includes('<details open className="comparison-report-hints"><summary title='), "解析與輸出提示 is open by default as well");
});

test("a failed job is explained and recorded; a prompt for missing input and a stopped job are not", async () => {
  // 2026-11-19: a user got the engine's raw traceback and nobody else could see it. Every failure is now recorded in
  // the backend through the 意見收集 store, without a new table.
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  assert.ok(source.includes('const canRecordFailures = sessionMode === "authenticated" && Boolean(accountId) && canViewModule("ai-chat");'), "the same sign-in as 意見收集; the demo account sends nothing");
  const runJob = source.slice(source.indexOf("const runJob = async"), source.indexOf("const showProgress"));
  assert.ok(runJob.includes("setFailure(null)") && runJob.includes('jobStage.current = "work"'), "a new job starts clean");
  assert.ok(runJob.includes("stillCheckingInput() || !shouldRecordFailure(message) || !(job || summarizeEngineError(message).traceback)"), "prompts, a stopped job and plain messages of unnamed jobs keep the one-line alert");
  assert.ok(runJob.includes("await reportFailure(job ||"), "everything else is explained and recorded");
  const start = source.slice(source.indexOf("const start = async"), source.indexOf("const mutateCurrent"));
  assert.ok(start.indexOf('jobStage.current = "input"') < start.indexOf("if (names.error)"), "checking what was picked is not a failure");
  const handed = start.indexOf('jobStage.current = "work"');
  assert.ok(start.indexOf("readRevision(inspectRevision(a.files)") < handed && start.indexOf("readOption(") < handed, "a file that is too large or cannot be read is still a prompt");
  assert.ok(handed < start.indexOf("runtimeRef.current.request<ComparisonResult>"), "once the engine has the files, a message is a failure");
  assert.ok(start.indexOf("jobFiles.current = [") < handed, "the record knows which files the engine was given");
  assert.ok(start.includes('}, mode === "single" ? "單板檢查" : "比對");'));
  for (const job of ['"匯出備份"', '"匯入備份"', '"下載 Excel 追蹤表"']) assert.ok(source.includes(`}, ${job});`), `${job} is a named job`);
  const report = source.slice(source.indexOf("const reportFailure = async"), source.indexOf("const stillCheckingInput"));
  assert.ok(report.indexOf("queueFailureRecord(store, record)") < report.indexOf("flushFailures(accountId)"), "kept on this computer before it is sent");
  assert.ok(report.includes("Promise.race([look(), new Promise<void>(resolve => setTimeout(resolve, FAILURE_PREVIEW_MS))])"), "looking at the file cannot hold up the notice");
  assert.ok(report.includes("sheets: 0, sheetRows: 80"), "only the top of the first sheet is read");
  assert.ok(source.includes('jobFiles.current = [{ side: "備份", path: file.name, size: file.size }];'), "a failed import names the backup file");
  assert.ok((await read("src/pages/Index.tsx")).includes('"feedbackSource",'), "the new URL key is cleared with the other 意見收集 keys");
  assert.ok(source.includes('{failure && <ComparisonFailureNotice failure={failure} onClose={() => setFailure(null)} />}'));
  const notice = await read("src/components/comparison/ComparisonFailureNotice.tsx");
  assert.ok(notice.indexOf("log.explanation.headline") < notice.indexOf("comparison-failure-raw"), "the plain reason comes first, the engine's message last");
  assert.match(notice, /\(log\.summary\.traceback \|\| log\.raw !== log\.explanation\.headline\) && <details className="comparison-failure-raw">/, "the message as it arrived is always reachable, folded");
  const store = await read("src/components/comparison/failureLogStore.ts");
  assert.ok(store.includes('category: "bug"') && store.includes("screenshots: []"), "stored as a 功能問題 report without pictures");
  assert.match(await read("src/components/comparison/feedback/supabaseAdapter.ts"), /\.like\("title", `\$\{FAILURE_LOG_PREFIX\}%`\)/);
});

test("restored results start with sources collapsed while new comparisons keep inputs open", async () => {
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  assert.match(source, /className="comparison-source-settings" open=\{!session\}/);
  assert.match(source, /展開來源檔案，重新比對/);
  assert.ok(source.indexOf('className="comparison-run-actions"') < source.indexOf('className="comparison-optional"'));
  const controls = source.slice(source.indexOf('className="comparison-setup-controls"'), source.indexOf('className="comparison-revision-grid"'));
  assert.match(controls, /className="comparison-project-name"/);
  assert.match(controls, /placeholder=\{names\.suggested\}/);
  assert.match(controls, /\{!compact && runActions\}/, "desktop run controls stay on the 比對名稱 row");
  assert.ok(source.indexOf('{compact && runActions}') > source.indexOf('className="comparison-revision-grid"'), "mobile run controls follow both revision inputs");
  assert.match(controls, /比對名稱（選填）/);
  assert.doesNotMatch(controls, /必填|aria-required="true"/);
  const inputs = await readFile(new URL("../../src/components/comparison/ComparisonInputs.tsx", import.meta.url), "utf8");
  assert.match(inputs, /onDrop=\{handleDrop\}/);
  assert.match(inputs, /readDroppedFiles\(event\.dataTransfer\)/);
  assert.match(inputs, /不會跳確認視窗/);
  const datasheets = await readFile(new URL("../../src/components/comparison/DatasheetFiles.tsx", import.meta.url), "utf8");
  assert.match(datasheets, /droppedDatasheets\(event\.dataTransfer\)/);
  assert.doesNotMatch(source, /<p key=\{index\}><Badge/);
});

test("input integrity opens for WARN and ERROR, with a native summary to fold it by hand", async () => {
  const source = await read("src/components/comparison/ComparisonWorkspace.tsx");
  const ast = ts.createSourceFile("Workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let opening;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === "details"
      && node.attributes.properties.some(attribute => attribute.name?.getText(ast) === "className" && attribute.initializer?.getText(ast) === '"comparison-input-issues"')) opening = node;
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(opening, "input warnings must be a disclosure, not a tall always-open panel");
  const open = opening.attributes.properties.find(attribute => attribute.name?.getText(ast) === "open");
  assert.ok(open && !open.initializer, "all severities start expanded");
  assert.match(opening.parent.getText(ast), /<summary[^>]*>輸入完整性/);
});

test("the input page reads as a checklist: one tool row, numbered steps and a picker on every file slot", async () => {
  const [workspace, inputs, files, css, guide] = await Promise.all([read("src/components/comparison/ComparisonWorkspace.tsx"), read("src/components/comparison/ComparisonInputs.tsx"), read("src/components/comparison/files.ts"), read("src/components/comparison/comparison.css"), read("src/components/comparison/ComparisonGuide.tsx")]);
  // Title, tabs and tools share one bar on desktop; the engine badge moved in with the other tools.
  const topbar = workspace.slice(workspace.indexOf('className="comparison-topbar"'), workspace.indexOf("{compact && <MobileToolsSheet"));
  assert.match(topbar, /className="comparison-page-header"[\s\S]*className="comparison-workspace-nav"/);
  assert.match(topbar, /<EngineSettingsControl settings=\{engine\} canRecordFailures=\{canRecordFailures\} onChange=\{changeEngine\} disabled=\{busy\}[^>]*\/>/);
  assert.match(css, /@media \(min-width: 1024px\) \{\s*\.comparison-topbar \{ display: flex;/);
  assert.match(css, /\.comparison-topbar > \.comparison-page-header, \.comparison-topbar > \.comparison-page-header > header \{ display: contents; \}/);
  // The mode switch no longer takes its own row above the name field.
  const setup = workspace.slice(workspace.indexOf('className="comparison-setup-heading"'), workspace.indexOf('className="comparison-revision-grid"'));
  assert.match(setup, /className="comparison-mode-switch"[\s\S]*className="comparison-setup-controls"/);
  assert.match(workspace, /<ol className="comparison-steps" aria-label="比對步驟">/);
  assert.match(workspace, /data-testid="comparison-run"/);
  assert.match(workspace, /nextStep === "run" \? "資料已齊" : "下一步"/);
  assert.match(workspace, /sameRevisionSources\(a, b\)/, "one folder picked for both sides is flagged before the run");
  assert.match(workspace, /onDragOver=\{guardFileDrag\} onDrop=\{guardFileDrag\}/, "a file dropped beside the panels must not navigate away");
  // Every slot can be filled on its own and earlier picks stay.
  assert.match(inputs, /className="comparison-slot-pick"[^>]*onClick=\{\(\) => pickSlot\(role\.key\)\}/);
  assert.match(inputs, /input\.accept = INPUT_ROLE_ACCEPT\[role\];/);
  assert.match(inputs, /dropped\.hasDirectory \? loadFolder\(list\) : addFiles\(list\)/, "a folder replaces the version, loose files are added to it");
  assert.match(inputs, /changeFiles\(addRevisionFiles\(value, list\)\)/);
  assert.match(inputs, /onChange\(latest => latest.files === sourceFiles/);
  assert.match(inputs, /版本名稱（可改）/);
  assert.match(files, /export function addRevisionFiles/);
  assert.doesNotMatch(files, /每個版本最多選取 1000 個檔案/, "unrelated files in a folder no longer block the run");
  assert.doesNotMatch(guide, /用不到的檔案也算在上限裡|要一次選齊/);
  // A desktop flex-basis must not leak into the stacked phone layout, where it would become a height.
  const flow = css.slice(css.indexOf("One-row tools and a step-by-step input flow"));
  const desktop = flow.slice(flow.indexOf("@media (min-width: 1024px) {"), flow.indexOf("/* Narrower desktops"));
  for (const rule of [".comparison-setup-controls { flex: 1 1 760px;", ".comparison-setup-controls .comparison-project-name { flex: 0 1 400px;", ".comparison-run-status { flex: 1 1 150px; }"]) {
    assert.ok(desktop.includes(rule), rule);
    assert.equal(flow.split(rule).length, 2, `${rule} must only exist inside the desktop block`);
  }
});

test("desktop parity register accounts for every numbered finding and the four unnumbered platform exceptions", async () => {
  const integration = await read("docs/autocheck-1202-integration.md");
  const register = integration.split("### 與桌面版的差異總表")[1];
  const expected = [];
  for (const [prefix, differences, missing] of [["A",18,6], ["R",23,1], ["P",6,6], ["I",3,4], ["L",11,1], ["C",8,0]]) {
    for (let index = 1; index <= differences; index++) expected.push(prefix + index);
    for (let index = 1; index <= missing; index++) expected.push(prefix + "缺" + index);
  }
  const actual = [...register.matchAll(/^\| ([ARPILC]缺?\d+) \| (?:保留差異|已對齊|刻意不做|不適用) \| (.+) \|$/gm)];
  assert.deepEqual(actual.map(match => match[1]).sort(), expected.sort());
  assert.ok(actual.every(match => match[2].trim().length > 10));
  for (const entry of ["A／B 原生路徑", "發布網址", "審查頁本機", "位址庫建立預設資料夾"]) assert.ok(register.includes("| " + entry));
});
