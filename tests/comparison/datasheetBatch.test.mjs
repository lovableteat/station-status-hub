import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { missingAddressSummary } from "../../src/components/comparison/controlSignals.ts";
import * as selection from "../../src/components/comparison/datasheetSelection.ts";
import * as inputBytes from "../../src/components/comparison/inputBytes.ts";

const source = await readFile(new URL("../../src/components/comparison/ComparisonLibrary.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const emptyLibrary = { entries: [], yaml: "devices: []\n", errors: [], warnings: [] };
const turn = () => new Promise(resolve => setImmediate(resolve));

function nodes(node) {
  if (!node || typeof node !== "object") return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
}
function content(node) {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  return [node.props?.children].flat(Infinity).map(content).join("");
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function pdf(path, read = async () => new ArrayBuffer(8)) {
  return { name: path.split("/").at(-1), webkitRelativePath: path, size: 8, reads: 0, arrayBuffer() { this.reads++; return read(); } };
}
function draft(payload) {
  return { entry: { name: payload.name, verified: false }, entry_yaml: `name: ${payload.name}\nsource: ${payload.file.path}\n`, pages: [1], notes: [], pageTexts: [{ page: 1, text: `Original PDF: ${payload.file.path}` }] };
}
async function until(predicate) {
  for (let index = 0; index < 40; index++) {
    if (predicate()) return;
    await turn();
  }
  assert.fail("expected asynchronous batch state was not reached");
}

async function libraryHarness({ datasheet = async payload => draft(payload), library = async () => emptyLibrary, savedYaml = emptyLibrary.yaml } = {}) {
  const state = [], refs = [], effects = [], jobs = new Set();
  const calls = [], saves = [], published = [], entries = [];
  let cursor = 0, refCursor = 0, effectCursor = 0, tree, unmounted = false;
  const timers = new Set();
  let activeRequests = 0, maximumRequests = 0, writesAfterUnmount = 0;
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === "function" ? initial() : initial;
      return [state[index], value => {
        if (unmounted) writesAfterUnmount++;
        state[index] = typeof value === "function" ? value(state[index]) : value;
      }];
    },
    useRef(initial) { const index = refCursor++; return refs[index] ??= { current: initial }; },
    useEffect(effect, deps) {
      const index = effectCursor++;
      if (!effects[index] || deps.some((value, position) => value !== effects[index].deps[position])) {
        effects[index]?.cleanup?.();
        effects[index] = { deps, pending: effect };
      }
    },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const context = {
    exports: {}, URL, URLSearchParams,
    setTimeout(callback, delay) { assert.equal(delay, 500); timers.add(callback); return callback; },
    clearTimeout(callback) { timers.delete(callback); },
    window: { location: { search: "", href: "https://example.test/?workspace=comparison&comparisonTab=library" }, addEventListener() {}, removeEventListener() {} },
    require(name) {
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "./files") return { filePath: file => file.webkitRelativePath || file.name };
      if (name === "./datasheetSelection") return selection;
      if (name === "./inputBytes") return inputBytes;
      return new Proxy({}, { get: (_, key) => key === "replaceWorkspaceHistory" ? () => {} : String(key) });
    },
  };
  vm.runInNewContext(compiled, context, { filename: "ComparisonLibrary.tsx" });
  const runtime = {
    generation: 0,
    async request(type, payload) {
      calls.push({ type, payload });
      if (type === "library") return library(payload);
      assert.equal(type, "datasheet");
      activeRequests++;
      maximumRequests = Math.max(maximumRequests, activeRequests);
      try { return await datasheet(payload); }
      finally { activeRequests--; }
    },
  };
  const props = {
    selection: { files: [], work: {}, activePath: "" },
    setSelection(update) { if (unmounted) writesAfterUnmount++; props.selection = update(props.selection); },
    onFiles(files) { props.selection = selection.selectDatasheets(props.selection, files); },
    runtime, yaml: savedYaml, entries, canEdit: true, signedBy: "Reviewer", busy: false,
    onEntries(next) { published.push(next); entries.splice(0, entries.length, ...next); },
    onSave: async yaml => { saves.push(yaml); props.yaml = yaml; return { saved: true }; },
    runJob(work) {
      const job = (async () => { try { return await work(); } catch { return undefined; } })();
      jobs.add(job);
      void job.finally(() => jobs.delete(job));
      return job;
    },
  };
  const render = () => {
    cursor = 0; refCursor = 0; effectCursor = 0;
    tree = context.exports.ComparisonLibrary(props);
    for (const effect of effects) {
      if (effect.pending) { const pending = effect.pending; delete effect.pending; effect.cleanup = pending(); }
    }
    return tree;
  };
  const settle = async () => {
    while (jobs.size) await Promise.all([...jobs]);
    await turn();
    if (!unmounted) {
      render();
      for (const check of timers) { timers.delete(check); await check(); }
      render();
    }
  };
  const button = label => nodes(tree).find(node => node.type === "Button" && content(node) === label);
  const picker = () => nodes(tree).find(node => node.type === "Select" && nodes(node).some(child => child.props["aria-label"] === "要核對的 Datasheet"));
  const select = path => { picker().props.onValueChange(path); render(); };
  const candidate = () => nodes(tree).find(node => node.type === "Textarea" && node.props.id === "compare-entry-yaml")?.props.value;
  const choose = files => { nodes(tree).find(node => node.type === "DatasheetFiles").props.onChange(files); render(); };
  const start = () => { button("批次產生候選規則").props.onClick(); render(); };
  const unmount = () => { effects.forEach(effect => effect.cleanup?.()); unmounted = true; };
  render();
  for (const effect of effects) {
    if (effect.pending) { const pending = effect.pending; delete effect.pending; effect.cleanup = pending(); }
  }
  await settle();
  return {
    render, settle, choose, start, select, candidate, button, unmount, runtime, props, calls, saves, published,
    get tree() { return tree; },
    get maximumRequests() { return maximumRequests; },
    get writesAfterUnmount() { return writesAfterUnmount; },
    get datasheetCalls() { return calls.filter(call => call.type === "datasheet"); },
  };
}

test("batch extraction is sequential, retains successful PDFs around a failure, and never saves candidates automatically", async () => {
  const harness = await libraryHarness({ datasheet: async payload => {
    await turn();
    if (payload.file.path.endsWith("bad.pdf")) throw new Error("Unreadable PDF");
    return draft(payload);
  } });
  harness.choose([pdf("IC/first.pdf"), pdf("IC/bad.pdf"), pdf("IC/last.pdf")]);
  harness.start();
  await harness.settle();
  harness.select("IC/first.pdf");
  assert.deepEqual(harness.datasheetCalls.map(call => call.payload.file.path), ["IC/first.pdf", "IC/bad.pdf", "IC/last.pdf"]);
  assert.equal(harness.maximumRequests, 1);
  assert.match(content(harness.tree), /待核對 2 份.*失敗 1 份/);
  assert.match(harness.candidate(), /source: IC\/first\.pdf/);
  harness.select("IC/bad.pdf");
  assert.equal(harness.candidate(), undefined);
  assert.match(content(harness.tree), /Unreadable PDF/);
  harness.select("IC/last.pdf");
  assert.match(harness.candidate(), /source: IC\/last\.pdf/);
  assert.deepEqual(harness.saves, []);
  assert.equal(harness.published.length, 1, "only the initial library load may publish active rules");
  harness.start();
  await harness.settle();
  assert.deepEqual(harness.datasheetCalls.slice(3).map(call => call.payload.file.path), ["IC/bad.pdf"], "retry must preserve completed candidates");
});

test("same-named PDFs from different subfolders retain distinct candidate names and source paths", async () => {
  const harness = await libraryHarness();
  harness.choose([pdf("VendorA/part.pdf"), pdf("VendorB/part.pdf")]);
  harness.start();
  await harness.settle();
  assert.deepEqual(harness.datasheetCalls.map(call => call.payload.name), ["VendorA/part", "VendorB/part"]);
  assert.match(harness.candidate(), /VendorA\/part/);
  harness.select("VendorB/part.pdf");
  assert.match(harness.candidate(), /VendorB\/part/);
  assert.doesNotMatch(harness.candidate(), /VendorA/);
  harness.select("VendorA/part.pdf");
  assert.match(harness.candidate(), /VendorA\/part/);
});

test("cancelling while file bytes are pending prevents engine dispatch and later files, then unlocks retry", async () => {
  const reading = deferred();
  const first = pdf("first.pdf", () => reading.promise), second = pdf("second.pdf");
  const harness = await libraryHarness();
  harness.choose([first, second]); harness.start();
  await until(() => first.reads === 1);
  harness.runtime.generation++;
  reading.resolve(new ArrayBuffer(8));
  await harness.settle();
  assert.equal(harness.datasheetCalls.length, 0);
  assert.equal(second.reads, 0);
  assert.match(content(harness.tree), /辨識已中斷/);
  harness.start();
  await harness.settle();
  assert.equal(harness.datasheetCalls.length, 2, "cancelled work must be retryable");
});

test("cancelling a pending engine response retains earlier successes and never starts the next PDF", async () => {
  const response = deferred();
  const harness = await libraryHarness({ datasheet: payload => payload.file.path === "pending.pdf" ? response.promise : draft(payload) });
  const third = pdf("never.pdf");
  harness.choose([pdf("completed.pdf"), pdf("pending.pdf"), third]); harness.start();
  await until(() => harness.datasheetCalls.length === 2);
  harness.runtime.generation++;
  response.resolve(draft(harness.datasheetCalls[1].payload));
  await harness.settle();
  assert.equal(harness.datasheetCalls.length, 2);
  assert.equal(third.reads, 0);
  assert.match(harness.candidate(), /completed\.pdf/);
  harness.select("pending.pdf");
  assert.equal(harness.candidate(), undefined, "late results from the cancelled runtime must be discarded");
  assert.match(content(harness.tree), /辨識已中斷/);
  assert.deepEqual(harness.saves, []);
});

test("unmounting while extraction is pending drops late state updates and prevents subsequent requests", async () => {
  const response = deferred();
  const harness = await libraryHarness({ datasheet: () => response.promise });
  const next = pdf("next.pdf");
  harness.choose([pdf("first.pdf"), next]); harness.start();
  await until(() => harness.datasheetCalls.length === 1);
  harness.unmount();
  response.resolve(draft(harness.datasheetCalls[0].payload));
  await harness.settle();
  assert.equal(harness.datasheetCalls.length, 1);
  assert.equal(next.reads, 0);
  assert.equal(harness.writesAfterUnmount, 0);
  assert.equal(harness.published.length, 1);
  assert.deepEqual(harness.saves, []);
});

test("a cancelled worker rejection stops the queue instead of being treated as a recoverable PDF error", async () => {
  const response = deferred();
  const harness = await libraryHarness({ datasheet: () => response.promise });
  const next = pdf("next.pdf");
  harness.choose([pdf("pending.pdf"), next]); harness.start();
  await until(() => harness.datasheetCalls.length === 1);
  harness.runtime.generation++;
  response.reject(new Error("已取消執行"));
  await harness.settle();
  assert.equal(harness.datasheetCalls.length, 1);
  assert.equal(next.reads, 0);
  harness.select("pending.pdf");
  assert.match(content(harness.tree), /辨識已中斷/);
  assert.deepEqual(harness.saves, []);
});

test("switching candidates resets confirmation and signing uses the saved library, preserving a separate editor draft", async () => {
  const harness = await libraryHarness({ library: async payload => !payload.validateOnly && payload.entryYaml ? { ...emptyLibrary, signed: { name: "VendorB/part", signed_by: "研發組", signed_date: "2026-01-01" }, yaml: "signed-selected-rule", entries: [{ name: "VendorB/part", verified: true }] } : emptyLibrary });
  harness.choose([pdf("VendorA/part.pdf"), pdf("VendorB/part.pdf")]); harness.start();
  await harness.settle();
  nodes(harness.tree).find(node => node.type === "Checkbox").props.onCheckedChange(true);
  harness.render();
  assert.equal(harness.button("簽核並儲存").props.disabled, false);
  harness.select("VendorB/part.pdf");
  assert.equal(harness.button("簽核並儲存").props.disabled, true);
  const editor = nodes(harness.tree).find(node => node.type === "Textarea" && node.props["aria-label"] === "使用者位址庫 YAML");
  editor.props.onChange({ target: { value: "latest-user-library" } });
  nodes(harness.tree).find(node => node.type === "Checkbox").props.onCheckedChange(true);
  harness.render();
  await harness.settle();
  assert.equal(harness.button("簽核並儲存").props.disabled, false);
  harness.button("簽核並儲存").props.onClick();
  await harness.settle();
  const signoffs = harness.calls.filter(call => call.type === "library" && call.payload.entryYaml && !call.payload.validateOnly);
  assert.equal(signoffs.length, 1);
  assert.equal(signoffs[0].payload.yaml, emptyLibrary.yaml);
  assert.equal(nodes(harness.tree).find(node => node.props["aria-label"] === "使用者位址庫 YAML").props.value, "latest-user-library");
  assert.match(content(harness.tree), /編輯器有尚未儲存的修改，這次簽核沒有套用它/);
  assert.match(signoffs[0].payload.entryYaml, /VendorB\/part/);
  assert.doesNotMatch(signoffs[0].payload.entryYaml, /VendorA/);
  assert.deepEqual(harness.saves, ["signed-selected-rule"]);
  assert.match(content(harness.tree), /VendorB\/part.*簽核人為 研發組，日期為 2026-01-01.*重新執行後生效/);
  assert.match(content(harness.tree), /待核對 1 份.*已簽核 1 份/);
  harness.select("VendorA/part.pdf");
  assert.match(harness.candidate(), /VendorA\/part/);
  assert.equal(harness.button("簽核並儲存").props.disabled, true);
});

test("review starts at the first filename without case sensitivity, uses folder names only for duplicates and passes typed rules verbatim", async () => {
  const harness = await libraryHarness();
  harness.choose([pdf("A/ZZ9000GF.pdf"), pdf("C/Tmp9999.PDF"), pdf("B/tmp9999.pdf")]);
  const field = id => nodes(harness.tree).find(node => node.props.id === id);
  const options = nodes(harness.tree).filter(node => node.type === "SelectItem" && /\.pdf$/i.test(node.props.value));
  assert.deepEqual(options.map(node => node.props.value), ["B/tmp9999.pdf", "C/Tmp9999.PDF", "A/ZZ9000GF.pdf"]);
  assert.equal(field("compare-library-name").props.value, "B/tmp9999");
  assert.equal(field("compare-library-mpn").props.value, "");
  harness.select("A/ZZ9000GF.pdf");
  assert.equal(field("compare-library-name").props.value, "ZZ9000GF");
  assert.match(field("compare-library-mpn").props.placeholder, /留空.*自動產生.*自行填寫/);
  field("compare-library-mpn").props.onChange({ target: { value: "^ZZ9000GF$" } });
  harness.render();
  harness.start(); await harness.settle();
  assert.deepEqual(harness.datasheetCalls.map(({ payload }) => [payload.name, payload.mpn]),
    [["ZZ9000GF", "^ZZ9000GF$"], ["C/Tmp9999", ""], ["B/tmp9999", ""]]);
});

test("every engine note precedes the YAML, the heading lists all hits, and only the first of four excerpts starts open", async () => {
  const notes = ["同一組狀態讀到不同位址", "疑似 8-bit，已換算成 7-bit", "抓不到位址腳名"];
  const pages = [3, 7, 12, 15, 20];
  const harness = await libraryHarness({ datasheet: async payload => ({ ...draft(payload), notes, pages,
    pageTexts: pages.slice(0, 4).map(page => ({ page, text: "PDF " + page })) }) });
  harness.choose([pdf("ZZ9000GF.pdf")]); harness.start(); await harness.settle();
  const all = nodes(harness.tree);
  const warnings = all.filter(node => node.type === "p" && node.props.role === "alert");
  assert.deepEqual(warnings.map(content), notes);
  assert.ok(warnings.every(node => node.props.className === "comparison-datasheets-error" && all.indexOf(node) < all.findIndex(n => n.props.id === "compare-entry-yaml")));
  assert.equal(content(all.find(node => node.type === "h3")), "PDF 原文（第 3、7、12、15、20 頁，請逐列對照）");
  assert.deepEqual(all.filter(node => node.type === "details" && node.props.open && node.props.children?.some?.(child => child?.type === "pre")).map(content),
    ["第 3 頁PDF 3"]);
  assert.equal(all.filter(node => node.type === "details" && node.props.children?.some?.(child => child?.type === "pre")).length, 4);
  const empty = await libraryHarness({ datasheet: async payload => ({ ...draft(payload), notes: ["沒找到「狀態 + 位址」成對的列"], pages: [], pageTexts: [] }) });
  empty.choose([pdf("ZZ9100.pdf")]); empty.start(); await empty.settle();
  assert.match(content(empty.tree), /沒找到「狀態 \+ 位址」成對的列.*PDF 原文（第 \? 頁/);
});

test("debounced edits and blur validate the current draft only; stale replies cannot enable signing", async () => {
  const slow = deferred();
  const harness = await libraryHarness({ library: async payload => {
    if (!payload.validateOnly) return emptyLibrary;
    if (payload.entryYaml === "name: [") return slow.promise;
    if (payload.entryYaml === "name: ZZ9000") return { errors: ["缺 mpn", "缺 src"], warnings: [] };
    return { errors: [], warnings: ["使用者庫已有同名 'ZZ9000'，簽核會取代舊的"] };
  } });
  harness.choose([pdf("ZZ9000.pdf")]); harness.start(); await harness.settle();
  const field = id => nodes(harness.tree).find(node => node.props.id === id);
  const button = () => harness.button("簽核並儲存");
  const change = (node, value) => { node.props.onChange({ target: { value } }); harness.render(); };
  const edit = value => change(field("compare-entry-yaml"), value);
  const confirm = () => { nodes(harness.tree).find(node => node.type === "Checkbox").props.onCheckedChange(true); harness.render(); };
  const previews = () => harness.calls.filter(call => call.payload.validateOnly);
  assert.equal(previews().length, 1);
  assert.match(content(harness.tree), /會覆蓋現有規則。使用者庫已有同名 'ZZ9000'/);
  assert.equal(nodes(harness.tree).filter(node => node.props.role === "alert").length, 0);
  confirm(); assert.equal(button().props.disabled, false);
  change(nodes(harness.tree).find(node => node.props["aria-label"] === "位址規則簽核人"), "  ");
  assert.equal(button().props.disabled, true);
  assert.match(content(harness.tree), /請填寫簽核人/);
  edit("name: ["); confirm();
  assert.equal(previews().length, 1);
  assert.equal(button().props.disabled, true);
  field("compare-entry-yaml").props.onBlur();
  assert.equal(previews().length, 2);
  edit("name: ZZ9000"); await harness.settle();
  assert.equal(previews().length, 3);
  slow.resolve({ errors: [], warnings: [] }); await turn(); harness.render();
  assert.equal(field("compare-entry-yaml").props["aria-invalid"], true);
  assert.match(content(harness.tree), /缺 mpn缺 src/);
  assert.equal(button().props.disabled, true);
  assert.deepEqual(harness.saves, []);
  assert.equal(harness.published.length, 1);
});

test("an unsaved bulk edit cannot hide a saved name collision, and a missing signature receipt cannot save", async () => {
  const savedYaml = "devices:\n  - name: ZZ9000\n";
  const collision = "使用者庫已有同名 'ZZ9000'，簽核會取代舊的";
  const harness = await libraryHarness({ library: async payload => {
    if (payload.validateOnly) return { errors: [], warnings: payload.yaml === savedYaml ? [collision] : [] };
    return emptyLibrary;
  } });
  harness.props.yaml = savedYaml;
  harness.render(); await harness.settle();
  harness.choose([pdf("ZZ9000.pdf")]); harness.start(); await harness.settle();
  const editor = nodes(harness.tree).find(node => node.props["aria-label"] === "使用者位址庫 YAML");
  editor.props.onChange({ target: { value: emptyLibrary.yaml } });
  harness.render(); await harness.settle();
  assert.deepEqual(harness.calls.filter(call => call.payload.validateOnly).map(call => call.payload.yaml), [savedYaml]);
  assert.ok(content(harness.tree).includes("會覆蓋現有規則。" + collision));
  assert.deepEqual(harness.saves, []);
  nodes(harness.tree).find(node => node.type === "Checkbox").props.onCheckedChange(true);
  harness.render();
  const sign = harness.button("簽核並儲存");
  assert.equal(sign.props.disabled, false);
  sign.props.onClick(); await harness.settle();
  assert.match(content(harness.tree), /引擎未回傳簽核紀錄/);
  assert.deepEqual(harness.saves, []);
  assert.equal(harness.published.length, 1);
});

function rule(name) {
  return { name, mpn: name, fixed: "0x48", src: name + ".pdf p.1" };
}
const savedRules = (...devices) => JSON.stringify({ devices });
const candidateFor = async payload => ({ ...draft(payload), entry_yaml: JSON.stringify(rule(payload.name)) });
function libraryWithRules({ yaml, entryYaml, signedBy, validateOnly }) {
  let entries;
  try { entries = JSON.parse(yaml).devices; }
  catch { return { entries: [], yaml, errors: ["YAML 格式錯誤"], warnings: [] }; }
  const entry = entryYaml && JSON.parse(entryYaml);
  const previous = entry && entries.filter(row => row.name === entry.name);
  const warnings = previous?.length ? ["使用者庫已有同名 " + entry.name] : [];
  if (validateOnly || !entry) return { entries, yaml, errors: [], warnings };
  const signed = { name: entry.name, signed_by: signedBy, signed_date: "2026-01-01" };
  const next = [...entries.filter(row => row.name !== entry.name), { ...entry, ...signed }];
  return { entries: next, yaml: savedRules(...next), signed, errors: [], warnings, replacedRuleVersion: JSON.stringify(previous) };
}
const bulkField = harness => nodes(harness.tree).find(node => node.props["aria-label"] === "使用者位址庫 YAML");
function changeField(harness, node, value) {
  node.props.onChange({ target: { value } });
  harness.render();
}
function confirmSign(harness) {
  nodes(harness.tree).find(node => node.type === "Checkbox").props.onCheckedChange(true);
  harness.render();
  const sign = harness.button("簽核並儲存");
  assert.equal(sign.props.disabled, false);
  sign.props.onClick();
}

test("saving A and B, deleting B only in the editor and signing a third rule survive a fresh component load", async () => {
  const a = rule("SYN1001"), b = rule("SYN1002"), c = rule("SYN1003");
  const config = { library: libraryWithRules, datasheet: candidateFor, savedYaml: savedRules() };
  const harness = await libraryHarness(config);
  changeField(harness, bulkField(harness), savedRules(a, b));
  harness.button("驗證並儲存").props.onClick(); await harness.settle();
  changeField(harness, bulkField(harness), savedRules(a));
  harness.choose([pdf(c.name + ".pdf")]); harness.start(); await harness.settle();
  confirmSign(harness); await harness.settle();
  assert.equal(bulkField(harness).props.value, savedRules(a));
  assert.match(content(harness.tree), /編輯器有尚未儲存的修改，這次簽核沒有套用它/);
  const [savedA, savedB, signed] = JSON.parse(harness.saves.at(-1)).devices;
  assert.deepEqual([savedA, savedB], [a, b]);
  assert.equal(signed.name, c.name);
  const fresh = await libraryHarness({ ...config, savedYaml: harness.saves.at(-1) });
  assert.deepEqual(fresh.props.entries.map(item => item.name), [a.name, b.name, c.name]);
  assert.equal(bulkField(fresh).props.value, harness.saves.at(-1));
  changeField(fresh, bulkField(fresh), "devices: [");
  fresh.button("驗證並儲存").props.onClick(); await fresh.settle();
  assert.match(content(fresh.tree), /YAML 格式錯誤/);
  assert.deepEqual(fresh.saves, []);
});

test("manual candidate edits and source evidence survive changes to its name and pattern until explicit regeneration", async () => {
  const harness = await libraryHarness();
  harness.choose([pdf("sheets/SYN1001.pdf")]); harness.start(); await harness.settle();
  const field = id => nodes(harness.tree).find(node => node.props.id === id);
  const edited = harness.candidate() + "# manual correction";
  changeField(harness, field("compare-entry-yaml"), edited);
  for (const [id, value] of [["compare-library-name", "SYN-variant"], ["compare-library-mpn", "^SYN1001$"]]) {
    changeField(harness, field(id), value);
    assert.equal(harness.candidate(), edited);
    assert.match(content(harness.tree), /Original PDF: sheets\/SYN1001.pdf/);
    assert.match(content(harness.tree), /名稱或料號規則已改，按『產生這份候選規則』才會重新產生；現在的候選內容不會自動更新/);
    assert.equal(harness.datasheetCalls.length, 1);
  }
  harness.button("產生這份候選規則").props.onClick(); await harness.settle();
  assert.deepEqual(harness.datasheetCalls.map(({ payload }) => [payload.name, payload.mpn]), [["SYN1001", ""], ["SYN-variant", "^SYN1001$"]]);
  assert.match(harness.candidate(), /name: SYN-variant/);
  assert.doesNotMatch(content(harness.tree), /現在的候選內容不會自動更新/);
});

test("missing bus rows and their evidence precede open candidates, the filtered catalog and the bulk editor", async () => {
  const harness = await libraryHarness();
  harness.props.missing = missingAddressSummary({ i2cMap: {
    buses: [{ bid: "BUS1", devices: ["U5"] }, { bid: "BUS2", devices: ["U5", "U99"] }],
    devices: { U5: { symbol: "SYN1001", addr_note: "料號不在 I2C 庫" } },
  } });
  const message = harness.props.missing.message;
  assert.match(message, /裝置資料不足/);
  harness.render();
  const sections = nodes(harness.tree).filter(node => ["details", "section"].includes(node.type) && node.props.className?.includes("comparison-section"));
  assert.deepEqual(sections.map(node => node.props.className.split(" ").at(-1)), ["comparison-library-missing","comparison-library-candidates","comparison-library-main","comparison-section"]);
  assert.equal(sections[1].props.open, true);
  assert.match(content(sections[0]), /1 顆/);
  assert.match(content(sections[0]), /BUS1U5.*BUS2U5/);
  assert.ok(content(sections[0]).includes(message));
  harness.props.missing = missingAddressSummary({ i2cMap: { devices: { U99: {} } } });
  harness.render();
  const empty = content(nodes(harness.tree).find(n => n.props.className?.includes("comparison-library-missing")));
  assert.match(empty, /沒有保存 bus 順序.*裝置資料不足.*BusRefDes.*沒有可列出的缺料紀錄/);
  harness.props.missing = missingAddressSummary({ i2cMap: { buses: [] } });
  harness.render();
  const knownEmpty = content(nodes(harness.tree).find(n => n.props.className?.includes("comparison-library-missing")));
  assert.match(knownEmpty, /BusRefDes.*這次檢查沒有找到 I²C bus。/);
  assert.match(content(sections[1]), /symbol VALUE.*BOM 主料.*替代料.*太短/i);
});

test("a concurrent save rebases an unrelated change but requires fresh confirmation for a changed same-name rule", async () => {
  const a = rule("SYN1001"), b = rule("SYN1002"), c = rule("SYN1003");
  for (const collision of [false, true]) {
    const initial = savedRules(a, c);
    const external = savedRules(a, b, collision ? { ...c, fixed: "0x4A" } : c);
    const harness = await libraryHarness({ library: libraryWithRules, datasheet: candidateFor, savedYaml: initial });
    harness.choose([pdf(c.name + ".pdf")]); harness.start(); await harness.settle();
    let stored = external;
    harness.props.onSave = async (next, expected) => {
      if (expected !== stored) { harness.props.yaml = stored; return { saved: false, currentYaml: stored }; }
      stored = next; harness.props.yaml = next; return { saved: true };
    };
    confirmSign(harness); await harness.settle();
    if (collision) {
      assert.equal(stored, external);
      assert.equal(harness.button("簽核並儲存").props.disabled, true);
      assert.match(content(harness.tree), /同名規則.*重新核對/);
      confirmSign(harness); await harness.settle();
    }
    assert.deepEqual(JSON.parse(stored).devices.map(item => item.name), [a.name, b.name, c.name]);
    assert.equal(JSON.parse(stored).devices[2].signed_by, "Reviewer");
  }
});
