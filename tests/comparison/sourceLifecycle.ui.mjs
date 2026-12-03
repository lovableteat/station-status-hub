import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "vite";
import { exportBackup } from "../../src/components/comparison/backup.ts";
import { comparisonNames } from "../../src/components/comparison/files.ts";
import { reviewSession, shortKey } from "./fixtures/controlReview.mjs";

const qa = createRequire(path.resolve(process.env.AUDIT_QA_DIR || "../qa-tools", "package.json"));
const { chromium } = qa("playwright");
const origin = "https://boards.test";
const assets = new Map();
let browser;

before(async () => {
  const mock = path.resolve("tests/support/comparisonFailureMock.ts");
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: "error",
    resolve: { alias: [
      ...["@/integrations/supabase/client", "@/components/auth/UserContext", "@/hooks/usePermissions"].map(find => ({ find, replacement: mock })),
      { find: "@", replacement: path.resolve("src") },
    ] },
    build: { target: "esnext", write: false, minify: false, rollupOptions: { input: path.resolve("tests/support/comparisonFailureFixture.jsx") } },
  });
  let entry, css;
  for (const asset of bundle.output) {
    if (asset.isEntry) entry = asset.fileName;
    if (asset.fileName.endsWith(".css")) css = asset.fileName;
    assets.set("/" + asset.fileName, { contentType: asset.type === "chunk" ? "text/javascript" : asset.fileName.endsWith(".css") ? "text/css" : "application/octet-stream",
      body: asset.type === "chunk" ? asset.code : asset.source });
  }
  assets.set("/comparison/engine/manifest.json", { contentType: "application/json", body: await readFile("public/comparison/engine/manifest.json") });
  assets.set("/", { contentType: "text/html", body: '<!doctype html><html lang="zh-Hant" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/' + css + '"></head><body><div id="root"></div><script type="module" src="/' + entry + '"></script></body></html>' });
  browser = await chromium.launch({ channel: "chrome" });
});
after(async () => browser?.close());

function boardSnapshot(label, single = true) {
  const entry = reviewSession(single);
  entry.projectName = label;
  entry.result.meta.a.label = single ? label : "EVT";
  entry.result.meta.b.label = single ? label : "DVT";
  entry.id = JSON.stringify([label, entry.result.meta.a.label, entry.result.meta.b.label]);
  entry.result.ctrlPull.label = entry.result.meta.b.label;
  entry.result.artifacts = Array.from({ length: label === "BoardY" ? 10 : 4 }, (_, i) => ({
    key: "report" + i, name: label + "-" + i + ".txt", mime: "text/plain", bytes: new TextEncoder().encode(label + "-raw-" + i).buffer,
  }));
  entry.replies[shortKey] = { disp: "確認", owner: "測試組", target_rev: "下一版", note: label + "-reply", filled: "2026-12-03" };
  entry.history = [{ key: shortKey, field: "note", old: "", value: label + "-reply", at: entry.savedAt }];
  return entry;
}

const roles = ["pstxnet", "pstxprt", "pstchip"];
const upload = (name, content) => ({ name, mimeType: name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream", buffer: Buffer.from(content) });
const trio = label => roles.map(role => upload(role + ".dat", label + "-" + role));
const candidates = label => [...trio(label), upload("notes.txt", "一般說明檔"), upload("main.pdf", "%PDF-1.7"), upload("extra.pdf", "%PDF-1.7"),
  upload("main.dsn", "MAIN"), upload("extra.dsn", "EXTRA")];
function classification(paths) {
  const selected = {};
  for (const [role, name] of [["pstxnet", "pstxnet.dat"], ["pstxprt", "pstxprt.dat"], ["pstchip", "pstchip.dat"], ["bom", "bom.csv"], ["pdf", paths.includes("replacement.pdf") ? "replacement.pdf" : "main.pdf"], ["dsn", "main.dsn"]]) {
    const file = paths.find(path => path.split("/").at(-1) === name);
    if (file) selected[role] = file;
  }
  return { selected, reasons: {}, bomParents: [] };
}

const execute = promisify(execFile);
async function nativeRequest(type, fields, payload) {
  const parts = {};
  for (const [part, value] of fields) {
    if (value instanceof Blob) parts[part] = Buffer.from(await value.arrayBuffer()).toString("base64");
  }
  const job = execute(process.env.AUTOCHECK_PYTHON, ["tests/comparison/fixtures/library_datasheets.py"],
    { encoding: "utf8", maxBuffer: 12 * 1024 * 1024, env: { ...process.env, PYTHONUTF8: "1" } });
  job.child.stdin.end(JSON.stringify({ type, payload, parts }));
  return JSON.parse((await job).stdout);
}

async function openBoard(t, mode = "browser", width = 1440, native = false) {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const requests = [], unexpected = [], pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const controls = { held: false, pending: [], partial: false, missingReport: false };
  const reply = async (type, payload, server) => {
    const paths = files => files.map(file => file.path);
    if (type === "classify") {
      requests.push({ type, files: paths(payload.files) });
      if (controls.held) await new Promise(resolve => controls.pending.push(resolve));
      return classification(paths(payload.files));
    }
    assert.ok(["single", "run"].includes(type), "unexpected engine job " + type);
    requests.push({ type, a: paths(payload.a), b: paths(payload.b) });
    const entry = boardSnapshot(controls.partial ? "Partial" : "BoardX", type === "single");
    const result = entry.result;
    result.meta.a.label = payload.aLabel;
    result.meta.b.label = payload.bLabel;
    result.ctrlPull.label = payload.bLabel;
    if (controls.partial) { result.partial = true; result.warnings.push("標註 PDF 未完成"); }
    if (controls.missingReport) result.artifacts.pop();
    result.artifacts = result.artifacts.map(file => ({ ...file, bytes: server ? Buffer.from(file.bytes).toString("base64") : Array.from(new Uint8Array(file.bytes)) }));
    return result;
  };
  await page.exposeFunction("fixtureRequest", (type, payload) => reply(type, payload, false));
  await page.addInitScript(({ mode, origin }) => {
    localStorage.setItem("comparison.engine.v1", JSON.stringify({ mode, url: origin, token: "" }));
    const nativeWorker = window.Worker;
    window.Worker = class {
      constructor(url, ...rest) { if (!String(url).includes("autocheck.worker")) return new nativeWorker(url, ...rest); }
      terminate() {}
      async postMessage({ type, payload, id }) {
        try {
          const result = await window.fixtureRequest(type, payload);
          for (const file of result.artifacts ?? []) file.bytes = Uint8Array.from(file.bytes).buffer;
          this.onmessage({ data: { id, type: "result", result } });
        } catch (error) { this.onmessage({ data: { id, type: "error", message: error.message } }); }
      }
    };
  }, { mode, origin });
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.origin === origin && url.pathname.startsWith("/api/autocheck/")) {
      const request = new Request(origin, { method: "POST", headers: route.request().headers(), body: route.request().postDataBuffer() });
      const fields = await request.formData();
      const type = url.pathname.split("/").at(-1), payload = JSON.parse(fields.get("request"));
      if (native) {
        try {
          const result = await nativeRequest(type, fields, payload);
          requests.push({ type, sent: payload, selected: result.selected, meta: result.meta });
          return route.fulfill({ json: result });
        } catch (error) {
          const message = error.stderr?.trim().split(/\r?\n/).at(-1) || error.message;
          return route.fulfill({ status: 400, json: { error: message } });
        }
      }
      const result = await reply(type, payload, true);
      return route.fulfill({ json: result });
    }
    unexpected.push(url.href);
    return route.abort();
  });
  await page.goto(origin + "/?workspace=comparison");
  await page.getByTestId("comparison-run").waitFor();
  t.after(() => { assert.deepEqual(unexpected, []); assert.deepEqual(pageErrors, []); });
  const run = page.getByTestId("comparison-run");
  const nav = label => page.getByRole("navigation", { name: "比對系統頁面" }).getByRole("button", { name: label, exact: true }).click();
  const files = (side, value) => page.getByLabel("選取 " + side + " 版檔案", { exact: true }).setInputFiles(value);
  const settled = () => page.waitForFunction(() => !document.querySelector(".comparison-progress") && !document.body.innerText.includes("正在依桌面版規則選檔"), undefined, { timeout: native ? 45000 : 6000 });
  const importSession = async item => {
    const bytes = await (await exportBackup(item)).arrayBuffer();
    await page.getByLabel("匯入 AutoCheck 備份").setInputFiles(upload("board.autocheck.zip", Buffer.from(bytes)));
    await page.getByRole("combobox", { name: "已儲存的比對" }).waitFor();
    await settled();
  };
  const choose = async label => {
    await page.getByRole("combobox", { name: "已儲存的比對" }).click();
    await page.getByRole("option", { name: new RegExp(label) }).click();
  };
  const snapshots = () => page.evaluate(async () => {
    const db = await new Promise(resolve => { const open = indexedDB.open("work-platform:comparison:v1"); open.onsuccess = () => resolve(open.result); });
    try {
      const rows = await new Promise(resolve => { const read = db.transaction("sessions").objectStore("sessions").getAll(); read.onsuccess = () => resolve(read.result); });
      const snapshots = [];
      for (const entry of rows) {
        const reports = [];
        for (const file of entry.result.artifacts) {
          const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", file.bytes));
          reports.push([file.key, file.name, Array.from(hash)]);
        }
        snapshots.push({ id: entry.id, name: entry.projectName, partial: entry.result.partial, controls: entry.result.ctrlPull?.tables,
          keys: entry.result.rows.map(row => row.key), replies: entry.replies, history: entry.history, reports });
      }
      return snapshots;
    } finally { db.close(); }
  });
  return { page, run, nav, files, settled, importSession, choose, snapshots, requests, controls };
}

for (const [tab, action, width] of [["Power Tree", "只畫單板圖", 1440], ["I²C Map", "只畫單板圖", 390], ["控制訊號", "檢查另一張板子", 390]]) {
  test(tab + " switching X → saved Y clears inputs and retains Y reports, control keys and replies", async t => {
    const ui = await openBoard(t, "browser", width);
    const { page } = ui;
    await ui.importSession(boardSnapshot("BoardY"));
    const original = (await ui.snapshots())[0];
    assert.equal(original.reports.length, 10);
    assert.equal(original.controls.all.length, 3);
    assert.ok(original.controls.warn.some(row => row._key === shortKey));
    await page.getByRole("button", { name: "新比對", exact: true }).click();
    await page.getByRole("button", { name: "單板檢查", exact: true }).click();
    await ui.files("B", trio("BoardX"));
    await page.getByLabel("單板版本名稱").fill("BoardX");
    await ui.settled();
    await ui.run.click();
    await page.getByText("單板：BoardX", { exact: true }).waitFor();
    await ui.nav(tab);
    await ui.choose("BoardY");
    await page.getByRole("button", { name: action, exact: true }).click();
    const couldRun = await ui.run.isEnabled();
    if (couldRun) { await ui.run.click(); await ui.settled(); }
    await ui.choose("BoardX");
    await ui.choose("BoardY");
    assert.deepEqual((await ui.snapshots()).find(item => item.id === original.id), original, "Y was overwritten after opening " + tab);
    assert.equal(couldRun, false, "Y requires newly authorized inputs after switching from X");
  });
}

test("importing and starting a new comparison clear A, B and single-board files", async t => {
  const ui = await openBoard(t);
  const { page } = ui;
  await ui.files("A", trio("A"));
  await ui.files("B", trio("B"));
  await page.getByRole("button", { name: "單板檢查", exact: true }).click();
  await ui.files("B", trio("BoardX"));
  await ui.settled();
  await ui.importSession(boardSnapshot("BoardY"));
  await ui.nav("Power Tree");
  await page.getByRole("button", { name: "只畫單板圖" }).click();
  assert.equal(await ui.run.isEnabled(), false);
  for (const side of ["A", "B"]) assert.ok(await page.getByRole("button", { name: new RegExp("沿用 " + side) }).isDisabled());
  await ui.files("B", trio("BoardY"));
  await page.getByRole("button", { name: "新比對", exact: true }).click();
  assert.ok(await ui.run.isDisabled());
  await page.getByRole("button", { name: "單板檢查", exact: true }).click();
  assert.ok(await ui.run.isDisabled());
});

test("pending browser classification blocks a run and replacing files ignores older replies", async t => {
  const ui = await openBoard(t);
  const { controls, page } = ui;
  controls.held = true;
  await ui.files("A", candidates("Old"));
  await ui.files("B", candidates("B"));
  await page.getByText("正在依桌面版規則選檔…", { exact: true }).first().waitFor();
  assert.equal(await ui.run.isEnabled(), false, "a run must wait until both sides finish classifying");
  await ui.files("A", [upload("replacement.pdf", "%PDF-1.7")]);
  await page.waitForTimeout(20);
  controls.held = false;
  const pending = controls.pending.splice(0);
  assert.ok(pending.length >= 3);
  pending.reverse().forEach(resolve => resolve());
  await ui.settled();
  await ui.run.click(); await ui.settled();
  const job = ui.requests.find(item => item.type === "run");
  for (const side of [job.a, job.b]) {
    assert.ok(side.includes(side === job.a ? "replacement.pdf" : "main.pdf") && side.includes("main.dsn"));
    assert.ok(!side.includes("notes.txt"));
  }
});

test("server start classifies automatically and respects manual PDF choice and DSN omission", async t => {
  const ui = await openBoard(t, "server");
  const { page } = ui;
  await ui.files("A", [...candidates("A"), upload("bom.csv", "RefDes,MPN\nR1,TEST-A")]);
  await ui.files("B", [...candidates("B"), upload("bom.csv", "RefDes,MPN\nR1,TEST-B")]);
  await page.getByRole("combobox", { name: "B 版電路圖 PDF來源" }).click();
  await page.getByRole("option", { name: "extra.pdf", exact: true }).click();
  await page.getByRole("combobox", { name: "B 版電路設計原檔 DSN來源" }).click();
  await page.getByRole("option", { name: "不使用", exact: true }).click();
  assert.equal(ui.requests.length, 0, "file selection alone must not send server requests");
  await ui.run.click(); await ui.settled();
  assert.deepEqual(ui.requests.map(item => item.type), ["classify", "classify", "run"]);
  const job = ui.requests.at(-1);
  assert.deepEqual(job.a, [...roles.map(role => role + ".dat"), "bom.csv", "main.dsn", "main.pdf"]);
  assert.deepEqual(job.b, [...roles.map(role => role + ".dat"), "bom.csv", "extra.pdf"]);
});

test("empty required DAT and invalid PDF fail before saving and identify the source", async t => {
  const ui = await openBoard(t);
  await ui.importSession(boardSnapshot("Pair", false));
  const [original] = await ui.snapshots();
  await ui.page.locator(".comparison-source-settings > summary").click();
  await ui.files("A", trio("A"));
  await ui.files("B", [upload("pstxnet.dat", ""), ...trio("B").slice(1)]);
  await ui.settled();
  if (await ui.run.isEnabled()) { await ui.run.click(); await ui.settled(); }
  assert.deepEqual((await ui.snapshots())[0], original, "an empty B netlist overwrote the complete result");
  assert.match(await ui.page.locator(".comparison-workspace").innerText(), /B[^\n]*pstxnet.dat[^\n]*空|B[^\n]*空[^\n]*pstxnet.dat/);
  await ui.files("B", [...trio("B"), upload("main.pdf", "plain text")]);
  await ui.settled(); await ui.run.click(); await ui.settled();
  assert.equal(ui.requests.filter(item => item.type === "run").length, 0);
  assert.match(await ui.page.getByRole("alert").innerText(), /B[^\n]*main.pdf/);
  assert.deepEqual((await ui.snapshots())[0], original);
});

test("a partial rerun keeps its own name, complete reports and replies survive a later successful rerun", async t => {
  const ui = await openBoard(t);
  const old = boardSnapshot("Pair", false);
  await ui.importSession(old);
  const [original] = await ui.snapshots();
  await ui.page.locator(".comparison-source-settings > summary").click();
  await ui.files("A", trio("A")); await ui.files("B", trio("B")); await ui.settled();
  ui.controls.partial = true;
  await ui.run.click(); await ui.settled();
  const records = await ui.snapshots();
  assert.equal(records.length, 2, "partial results need separate storage");
  assert.deepEqual(records.find(record => record.id === original.id), original);
  assert.ok(records.some(record => record.partial && record.name !== old.projectName));
  assert.match(await ui.page.locator(".comparison-notice").first().innerText(), /未完整|部分/);
  await ui.choose("Pair ·");
  await ui.page.locator(".comparison-source-settings > summary").click();
  await ui.files("A", trio("A")); await ui.files("B", trio("B")); await ui.settled();
  ui.controls.partial = false;
  await ui.run.click(); await ui.settled();
  const complete = (await ui.snapshots()).find(record => record.id === original.id);
  assert.equal(complete.reports[0][1], "BoardX-0.txt");
  assert.deepEqual(complete.replies, original.replies);
  assert.deepEqual(complete.history, original.history);
});

test("Windows-invalid report labels and case-only duplicates are rejected before execution", () => {
  const invalid = ['EV"T', "E<V", "E>V", "E|V", "EVT.", "EVT "];
  for (const label of invalid) {
    assert.ok(comparisonNames("compare", label, "DVT", "", "").error, label);
    assert.ok(comparisonNames("single", "", "", label, "").error, label);
  }
  assert.ok(comparisonNames("compare", "EVT", "evt", "", "").error);
  assert.equal(comparisonNames("compare", "", "", "", "").error, "");
});

test("a missing report from a previously complete result is kept separately even without an engine marker", async t => {
  const ui = await openBoard(t);
  await ui.importSession(boardSnapshot("Pair", false));
  const [original] = await ui.snapshots();
  await ui.page.locator(".comparison-source-settings > summary").click();
  await ui.files("A", trio("A")); await ui.files("B", trio("B")); await ui.settled();
  ui.controls.missingReport = true;
  await ui.run.click(); await ui.settled();
  const records = await ui.snapshots();
  assert.deepEqual(records.find(record => record.id === original.id), original);
  assert.ok(records.some(record => record.partial && record.reports.length === original.reports.length - 1));
});

test("identical netlists keep the exact BOM notice and the comparison still runs", async t => {
  const ui = await openBoard(t);
  for (const side of ["A", "B"]) {
    await ui.page.getByLabel("選取 " + side + " 版檔案", { exact: true }).evaluate((input, side) => {
      const transfer = new DataTransfer();
      for (const role of ["pstxnet", "pstxprt", "pstchip"]) transfer.items.add(new File([role], role + ".dat", { lastModified: 100 }));
      transfer.items.add(new File(["RefDes,MPN\nR1," + side], "bom.csv", { lastModified: 100 }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, side);
  }
  await ui.settled();
  const notice = ui.page.locator(".comparison-input-warning").filter({ hasText: "A、B 的 Netlist" });
  assert.equal(await notice.innerText(), "A、B 的 Netlist 三份看起來是同一份；連線與零件不會有差異，只會比出 BOM 等其他檔案的不同。請確認沒有選到同一個資料夾。");
  await ui.run.click(); await ui.settled();
  const job = ui.requests.find(item => item.type === "run");
  assert.ok(job.a.includes("bom.csv") && job.b.includes("bom.csv"));
});

test("switching comparison X to Y and back clears optional files, sources and their selection", async t => {
  const ui = await openBoard(t);
  await ui.importSession(boardSnapshot("BoardY", false));
  await ui.importSession(boardSnapshot("BoardX", false));
  const before = await ui.snapshots();
  await ui.page.locator(".comparison-source-settings > summary").click();
  await ui.files("A", trio("X-old")); await ui.files("B", trio("X-new")); await ui.settled();
  await ui.page.locator("#comparison-option-config").setInputFiles(upload("boardX.yaml", "netrules: {}"));
  assert.ok(await ui.run.isEnabled());
  for (const label of ["BoardY", "BoardX"]) {
    await ui.choose(label);
    const panel = ui.page.locator(".comparison-source-settings");
    if (await panel.getAttribute("open") === null) await panel.locator(":scope > summary").click();
    assert.ok(await ui.run.isDisabled());
    assert.equal(await panel.locator(".comparison-slot-remove").count(), 0);
    assert.equal(await panel.getByText("boardX.yaml", { exact: false }).count(), 0);
  }
  assert.deepEqual(await ui.snapshots(), before);
});

test("native server start uses its classified BOM and PDF, then preserves a saved board through parse and annotation failures",
  { skip: !process.env.AUTOCHECK_PYTHON, timeout: 120000 }, async t => {
    const ui = await openBoard(t, "server", 1440, true);
    await ui.importSession(boardSnapshot("Pair", false));
    const [original] = await ui.snapshots();
    await ui.page.locator(".comparison-source-settings > summary").click();
    const pdf = await readFile("tests/comparison/fixtures/B/schematic.pdf");
    async function inputs(side, invalid = "") {
      const list = [];
      for (const name of [...roles.map(role => role + ".dat"), "bom.csv"]) {
        const data = invalid === "net" && name === "pstxprt.dat" ? "header without parts" : await readFile("tests/comparison/fixtures/" + side + "/" + name);
        list.push(upload(name, data));
      }
      list.push(upload("notes.txt", "Paper assembly notes"), upload("extra.pdf", pdf),
        upload("main_sch.pdf", invalid === "pdf" ? "%PDF-1.7\ntruncated" : pdf));
      await ui.files(side, list);
    }
    await inputs("A"); await inputs("B", "net");
    await ui.run.click(); await ui.settled();
    await ui.page.getByText(/B 版.*pstxprt.dat.*零/).first().waitFor();
    assert.deepEqual(await ui.snapshots(), [original]);
    await inputs("B", "pdf");
    await ui.run.click(); await ui.settled();
    const run = ui.requests.find(item => item.type === "run");
    assert.ok(run);
    for (const side of ["a", "b"]) {
      const names = run.sent[side].map(file => file.path);
      assert.ok(names.includes("main_sch.pdf") && names.includes("bom.csv"));
      assert.ok(!names.includes("extra.pdf") && !names.includes("notes.txt"));
      assert.deepEqual(new Set(run.meta[side].sources.map(source => source.path)), new Set([...roles.map(role => role + ".dat"), "bom.csv"]));
      assert.ok(ui.requests.some(item => item.type === "classify" && item.selected?.pdf === "main_sch.pdf" && item.selected?.bom === "bom.csv"));
    }
    const after = await ui.snapshots();
    assert.equal(after.length, 2);
    assert.deepEqual(after.find(item => item.id === original.id), original);
    assert.match(await ui.page.locator(".comparison-notice").first().innerText(), /無法標註.*原有的「Pair」已保留/);
  });
