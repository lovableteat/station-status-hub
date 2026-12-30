import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { build } from "vite";
import { jsPDF } from "jspdf";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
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
    configFile: false, publicDir: false, logLevel: "error", worker: { format: "es" }, esbuild: { jsx: "automatic" },
    resolve: { alias: [
      { find: "@/hooks/usePermissions", replacement: path.resolve("tests/comparison/fixtures/comparisonPermissions.ts") },
      ...["@/integrations/supabase/client", "@/components/auth/UserContext"].map(find => ({ find, replacement: mock })),
      { find: "@", replacement: path.resolve("src") },
    ] },
    build: { target: "esnext", write: false, minify: false, rollupOptions: { input: path.resolve("tests/support/comparisonFailureFixture.jsx") } },
  });
  let entry, styles = "";
  for (const asset of bundle.output) {
    if (asset.isEntry) entry = asset.fileName;
    if (asset.fileName.endsWith(".css")) styles += '<link rel="stylesheet" href="/' + asset.fileName + '">';
    assets.set("/" + asset.fileName, { contentType: asset.type === "chunk" || asset.fileName.endsWith(".mjs") ? "text/javascript" : asset.fileName.endsWith(".css") ? "text/css" : "application/octet-stream",
      body: asset.type === "chunk" ? asset.code : asset.source });
  }
  assets.set("/comparison/engine/manifest.json", { contentType: "application/json", body: await readFile("public/comparison/engine/manifest.json") });
  assets.set("/", { contentType: "text/html", body: '<!doctype html><html lang="zh-Hant" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">' + styles + '</head><body><div id="root"></div><script type="module" src="/' + entry + '"></script></body></html>' });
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

async function openBoard(t, mode = "browser", width = 1440, native = false, feedback = true) {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const requests = [], unexpected = [], pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  const controls = { held: false, pending: [], partial: false, missingReport: false };
  const reply = async (type, payload, server) => {
    if (type === "rulepool" && payload.action === "evaluate") return { unconfirmed: [] };
    const paths = files => files.map(file => file.path);
    if (type === "classify") {
      requests.push({ type, files: paths(payload.files) });
      if (controls.held) await new Promise(resolve => controls.pending.push(resolve));
      return classification(paths(payload.files));
    }
    assert.ok(["single", "run"].includes(type), "unexpected engine job " + type);
    requests.push({ type, a: paths(payload.a), b: paths(payload.b) });
    if (controls.failure) throw new Error("pstxprt.dat 解析失敗");
    const entry = boardSnapshot(controls.partial ? "Partial" : "BoardX", type === "single");
    const result = entry.result;
    if (controls.gpio) result.ctrlPull.tables.gpio = controls.gpio;
    if (controls.overLimit) result.syntheticOversize = true;
    result.meta.a.label = payload.aLabel;
    result.meta.b.label = payload.bLabel;
    result.ctrlPull.label = payload.bLabel;
    if (controls.partial) { result.partial = true; result.warnings.push("標註 PDF 未完成"); }
    if (controls.missingReport) result.artifacts.pop();
    result.artifacts = result.artifacts.map(file => ({ ...file, bytes: server ? Buffer.from(file.bytes).toString("base64") : Array.from(new Uint8Array(file.bytes)) }));
    return result;
  };
  await page.exposeFunction("fixtureRequest", (type, payload) => reply(type, payload, false));
  await page.addInitScript(({ mode, origin, feedback }) => {
    sessionStorage.setItem("fixtureFeedback", String(feedback));
    localStorage.setItem("comparison.engine.v1", JSON.stringify({ mode, url: origin, token: "" }));
    const nativeWorker = window.Worker;
    window.Worker = class {
      constructor(url, ...rest) { if (!String(url).includes("autocheck.worker")) return new nativeWorker(url, ...rest); }
      terminate() {}
      async postMessage({ type, payload, id }) {
        try {
          const result = await window.fixtureRequest(type, payload);
          for (const file of result.artifacts ?? []) file.bytes = Uint8Array.from(file.bytes).buffer;
          if (result.syntheticOversize) {
            delete result.syntheticOversize;
            const bytes = new ArrayBuffer(1024 * 1024);
            result.artifacts = Array.from({ length: 257 }, (_, i) => ({ key: "r" + i, name: i + ".txt", mime: "text/plain", bytes }));
          }
          this.onmessage({ data: { id, type: "result", result } });
        } catch (error) { this.onmessage({ data: { id, type: "error", message: error.message } }); }
      }
    };
  }, { mode, origin, feedback });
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
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, width === 390 ? 844 : 900]);
  t.after(() => { assert.deepEqual(unexpected, []); assert.deepEqual(pageErrors, []); });
  const run = page.getByTestId("comparison-run");
  const nav = async label => {
    if (width < 1024) await page.getByRole("button", { name: /^頁面選擇/ }).click();
    await page.getByRole("navigation", { name: "比對系統頁面" }).getByRole("button", { name: label, exact: true }).click();
    await page.locator(".ac-sheet").waitFor({ state: "hidden" });
  };
  const files = (side, value) => page.getByLabel("選取 " + side + " 版檔案", { exact: true }).setInputFiles(value);
  const settled = () => page.waitForFunction(() => !document.querySelector(".comparison-progress, .ac-running, .comparison-loading") && !document.body.innerText.includes("正在依桌面版規則選檔"), undefined, { timeout: native ? 90000 : 15000 });
  const importSession = async item => {
    const bytes = await (await exportBackup(item)).arrayBuffer();
    await page.getByLabel("匯入 AutoCheck 備份").setInputFiles(upload("board.autocheck.zip", Buffer.from(bytes)));
    await page.locator(".ac-picker:not(:disabled)").filter({ hasText: item.projectName }).waitFor();
    await settled();
  };
  const choose = async label => {
    const picker = page.locator(".ac-picker:not(:disabled)");
    await picker.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const option = page.locator(".ac-run-list").getByRole("button", { name: new RegExp(label) });
    if (width === 390) await picker.tap(); else await picker.click();
    try {
      if (width === 390) await option.tap(); else await option.click();
      await page.locator(".ac-runs").waitFor({ state: "hidden" });
    } catch (error) {
      const hit = await option.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return { box: rect.toJSON(), viewport: [innerWidth, innerHeight], hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.tagName };
      });
      throw new Error("Result picker hit test " + JSON.stringify(hit), { cause: error });
    }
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
        snapshots.push({ id: entry.id, name: entry.projectName, findings: entry.result.findings.length, partial: entry.result.partial, controls: entry.result.ctrlPull?.tables,
          keys: entry.result.rows.map(row => row.key), replies: entry.replies, history: entry.history, reports });
      }
      return snapshots;
    } finally { db.close(); }
  });
  return { page, run, nav, files, settled, importSession, choose, snapshots, requests, controls };
}

async function newComparison(page) {
  if (await page.locator(".ac-mobile-nav").isVisible()) await page.getByTestId("comparison-mobile-tools-trigger").click();
  await page.getByRole("button", { name: "新比對", exact: true }).click();
  await page.getByTestId("comparison-mobile-tools").waitFor({ state: "hidden" });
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
    await newComparison(page);
    await page.getByRole("button", { name: "單板檢查", exact: true }).click();
    await ui.files("B", trio("BoardX"));
    await page.getByLabel("單板版本名稱").fill("BoardX");
    await ui.settled();
    await ui.run.click();
    await page.locator(".ac-overview").getByText(/單板 BoardX/).waitFor();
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

for (const width of [1440, 390]) {
  test("single board source change, empty I2C and missing link recovery at " + width,
    { skip: !process.env.AUTOCHECK_PYTHON, timeout: 120000 }, async t => {
      const folder = await mkdtemp(path.join(tmpdir(), "comparison-source-"));
      await execute(process.env.AUTOCHECK_PYTHON, ["tests/comparison/fixtures/parity_board.py", folder]);
      const next = path.join(folder, "NoBus");
      await mkdir(next);
      for (const role of roles) {
        const filename = role + ".dat";
        const text = await readFile(path.join(folder, "B", filename), "utf8");
        await writeFile(path.join(next, filename), text.replaceAll("'SDA'", "'PAPER_DATA'").replaceAll("'SCL'", "'PAPER_CLOCK'"), "utf8");
      }
      const ui = await openBoard(t, "server", width, true), { page } = ui;
      const pick = page.getByLabel("選取 B 版資料夾", { exact: true });
      const chart = page.getByRole("region", { name: "I²C Map", exact: true });
      const summary = page.getByRole("region", { name: "單板檢查訊息" });
      const inspect = async source => {
        await page.getByRole("button", { name: "只畫單板圖", exact: true }).click();
        await pick.setInputFiles(source);
        await page.getByLabel("單板版本名稱", { exact: true }).fill("PaperV1");
        await ui.run.click();
        await ui.settled();
        // Desktop ui_nav: "<label> 的圖已產生：<folder>　(<sorted file names>)"
        await summary.getByText(/^PaperV1 的圖已產生：單板_PaperV1　\(.*i2c_map_PaperV1[^,]*\.html.*\)$/).waitFor();
      };
      await ui.nav("I²C Map");
      await inspect(path.join(folder, "B"));
      // The single-board messages stay on the finished overview, where the run ends.
      await summary.getByText(/power tree \d+ 個 rail \/ \d+ 個轉換器；I2C bus 1 條/).waitFor();
      await ui.nav("I²C Map");
      await chart.locator(".ac-legend summary").click();
      await chart.getByText("來源資料夾：B", { exact: true }).waitFor();
      await chart.locator(".comparison-svg svg").waitFor();
      const [old] = await ui.snapshots();
      await inspect(next);
      const picker = page.locator(".ac-picker:not(:disabled)");
      await picker.getByText(/來源變更/).waitFor();
      await page.getByText(/上次用的是另一個資料夾（B），這次是 NoBus/).first().waitFor();
      await summary.getByText("沒有 BOM，每顆零件都當成上件。", { exact: true }).waitFor();
      await ui.nav("I²C Map");
      await chart.locator(".ac-legend summary").click();
      await chart.getByText("來源資料夾：NoBus", { exact: true }).waitFor();
      await chart.getByText("沒有 I2C map 可以畫。", { exact: true }).waitFor();
      await page.getByText("這次沒有 I2C map，所以也沒有陽春版。", { exact: true }).waitFor();
      assert.equal(await chart.locator(".comparison-svg svg").count(), 0);
      const downloaded = page.waitForEvent("download");
      await chart.getByRole("button", { name: "下載 HTML", exact: true }).click();
      assert.match(await readFile(await (await downloaded).path(), "utf8"), /data-autocheck-no-i2c/);
      const saved = await ui.snapshots();
      assert.equal(saved.length, 2);
      assert.deepEqual(saved.find(item => item.id === old.id), old);
      assert.ok(!saved.find(item => item.id !== old.id).reports.some(([key]) => ["i2c_csv", "i2c_block_html", "i2c_drawio_b"].includes(key)));
      const stale = new URL(page.url());
      stale.searchParams.set("compareRun", "rdeletedpaper");
      await page.goto(stale.href);
      await picker.getByText(/來源變更/).waitFor();
      await page.waitForFunction(() => new URL(location.href).searchParams.get("compareRun") !== "rdeletedpaper");
      await ui.nav("比對檢查");
      await summary.getByText("沒有 BOM，每顆零件都當成上件。", { exact: true }).waitFor();
      await ui.nav("Power Tree");
      await page.locator(".ac-legend summary").click();
      await page.getByRole("region", { name: "Power Tree", exact: true }).getByText("來源資料夾：NoBus", { exact: true }).waitFor();
      await ui.nav("I²C Map");
      await page.getByText("這次沒有 I2C map，所以也沒有陽春版。", { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await chart.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(folder, width + "-no-i2c.png") });
      t.diagnostic("Synthetic chart screenshot folder " + path.basename(folder));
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
  for (let i = 0; i < 100 && controls.pending.length < 3; i++) await page.waitForTimeout(20);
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
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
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
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
  await ui.files("A", trio("A")); await ui.files("B", trio("B")); await ui.settled();
  ui.controls.partial = true;
  await ui.run.click(); await ui.settled();
  const records = await ui.snapshots();
  assert.equal(records.length, 2, "partial results need separate storage");
  assert.deepEqual(records.find(record => record.id === original.id), original);
  assert.ok(records.some(record => record.partial && record.name !== old.projectName));
  assert.match(await ui.page.locator(".comparison-notice").first().innerText(), /未完整|部分/);
  await ui.choose("Pair ·");
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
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
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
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
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
  await ui.files("A", trio("X-old")); await ui.files("B", trio("X-new")); await ui.settled();
  await ui.page.locator("input#comparison-option-config").setInputFiles(upload("boardX.yaml", "netrules: {}"));
  await ui.page.waitForFunction(() => !document.querySelector('[data-testid="comparison-run"]').disabled);
  assert.ok(await ui.run.isEnabled());
  for (const label of ["BoardY", "BoardX"]) {
    await ui.choose(label);
    await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
    const panel = ui.page.locator(".comparison-run-settings");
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
    await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
    const pdf = await readFile("tests/comparison/fixtures/B/schematic.pdf");
    const { stdout: extreme } = await execute(process.env.AUTOCHECK_PYTHON, ["-c", "import sys,io,base64; sys.path.insert(0, 'server'); import runpy; scale=runpy.run_path('server/tests/test_api.py')['scaled_schematic']; print(base64.b64encode(scale(open('tests/comparison/fixtures/B/schematic.pdf','rb').read(), 1e308)).decode())"]);
    async function inputs(side, invalid = "") {
      const list = [];
      for (const name of [...roles.map(role => role + ".dat"), "bom.csv"]) {
        const data = invalid === "net" && name === "pstxprt.dat" ? "header without parts" : await readFile("tests/comparison/fixtures/" + side + "/" + name);
        list.push(upload(name, data));
      }
      list.push(upload("notes.txt", "Paper assembly notes"), upload("extra.pdf", pdf),
        upload("main_sch.pdf", invalid === "pdf" ? "%PDF-1.7\ntruncated" : invalid === "scale" ? Buffer.from(extreme.trim(), "base64") : pdf));
      await ui.files(side, list);
    }
    await inputs("A"); await inputs("B", "net");
    await ui.run.click(); await ui.settled();
    await ui.page.getByText(/B 版.*pstxprt.dat.*零/).first().waitFor();
    assert.deepEqual(await ui.snapshots(), [original]);
    await inputs("B", "pdf");
    await ui.run.click(); await ui.settled();
    await ui.page.getByText(/B 版電路圖 PDF.*重新匯出 PDF/).first().waitFor();
    assert.deepEqual(await ui.snapshots(), [original]);
    await inputs("B", "scale");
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


async function downloadSession(page) {
  await page.getByRole("button", { name: "匯出", exact: true }).click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "匯出備份", exact: true }).click();
  const file = await pending;
  const bytes = await readFile(await file.path());
  await page.locator(".ac-exports").waitFor({ state: "hidden" });
  return { bytes, saved: await importBackup(new File([bytes], "board.autocheck.zip")) };
}

for (const width of [1440, 390]) {
  test("replacing one DAT preserves the 124 rows, and single-board backup restores 57 rows at " + width,
    { skip: !process.env.AUTOCHECK_PYTHON, timeout: 150000 }, async t => {
      const folder = await mkdtemp(path.join(tmpdir(), "comparison-board-"));
      await execute(process.env.AUTOCHECK_PYTHON, ["tests/comparison/fixtures/parity_board.py", folder]);
      const ui = await openBoard(t, "server", width, true);
      const { page } = ui;
      for (const side of ["A", "B"]) await page.getByLabel("選取 " + side + " 版資料夾", { exact: true }).setInputFiles(path.join(folder, side));
      await ui.run.click(); await ui.settled();
      const [first] = await ui.snapshots();
      assert.deepEqual([first.findings, first.keys.length], [124, 124]);
      assert.deepEqual(first.keys.filter(key => key.startsWith('I2C_RISE_BUDGET|')).sort(),
        ['I2C_RISE_BUDGET|I2C_QA_SCL', 'I2C_RISE_BUDGET|I2C_QA_SDA']);
      await page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
      const slot = page.locator('[data-slot="pstxprt"]').last();
      const picker = page.waitForEvent("filechooser");
      await slot.getByRole("button", { name: /更換 B/ }).click();
      await (await picker).setFiles(path.join(folder, "B", "pstxprt.dat"));
      await ui.run.click(); await ui.settled();
      assert.equal(ui.requests.filter(job => job.type === "run").length, 2);
      const [second] = await ui.snapshots();
      assert.deepEqual(second.keys, first.keys);
      await newComparison(page);
      await page.getByRole("button", { name: "單板檢查", exact: true }).click();
      await page.getByLabel("選取 B 版資料夾", { exact: true }).setInputFiles(path.join(folder, "B"));
      await ui.run.click(); await ui.settled();
      const { saved } = await downloadSession(page, width);
      assert.deepEqual([saved.result.findings.length, saved.result.rows.length], [57, 57]);
      await ui.importSession(saved);
      const restored = (await ui.snapshots()).find(item => item.name !== saved.projectName && item.findings === 57);
      assert.deepEqual(restored.keys, saved.result.rows.map(row => row.key));
    });

  test("long engine cells survive save, reopen, export, isolated storage clear and import at " + width, { skip: !process.env.AUTOCHECK_PYTHON }, async t => {
    const ui = await openBoard(t, "browser", width);
    const table = await execute(process.env.AUTOCHECK_PYTHON, ["tests/comparison/fixtures/parity_board.py", "--long-gpio"], { maxBuffer: 4 * 1024 * 1024 });
    const gpio = JSON.parse(table.stdout).map(row => ({ ...row, _key: "", _status: "" }));
    assert.deepEqual(gpio.map(row => row["node 內 net"].length), [25000, 1000001]);
    ui.controls.gpio = gpio;
    await ui.files("A", trio("LongA")); await ui.files("B", trio("LongB")); await ui.settled();
    await ui.run.click(); await ui.settled();
    await ui.page.reload(); await ui.settled();
    const { bytes, saved } = await downloadSession(ui.page, width);
    assert.deepEqual(saved.result.ctrlPull.tables.gpio, gpio);
    await ui.page.evaluate(async () => {
      const db = await new Promise(resolve => { const request = indexedDB.open("work-platform:comparison:v1"); request.onsuccess = () => resolve(request.result); });
      const tx = db.transaction("sessions", "readwrite");
      tx.objectStore("sessions").clear();
      await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onerror = fail; });
      db.close();
    });
    await ui.page.reload(); await ui.settled();
    assert.equal((await ui.snapshots()).length, 0);
    await ui.page.getByLabel("匯入 AutoCheck 備份").setInputFiles(upload("long.autocheck.zip", bytes));
    await ui.page.locator(".ac-picker:not(:disabled)").waitFor();
    assert.deepEqual((await ui.snapshots())[0].controls, saved.result.ctrlPull.tables);
  });

  for (const feedback of [true, false]) test("processing notice agrees with offline feedback capture at " + width + " permission " + feedback, async t => {
    const ui = await openBoard(t, "browser", width, false, feedback);
    await ui.page.getByTestId("comparison-mobile-tools-trigger").click();
    await ui.page.getByTitle("選擇比對在哪裡處理").click();
    const dialog = ui.page.getByRole("dialog", { name: "比對在哪裡處理" });
    assert.match(await dialog.innerText(), /檔名及可取得的相關內容預覽送到本站「意見收集」後台/);
    assert.match(await dialog.innerText(), feedback ? /目前帳號會送出/ : /只顯示在本機/);
    await dialog.getByRole("button", { name: "取消" }).click();
    await dialog.waitFor({ state: "hidden" });
    await ui.page.keyboard.press("Escape");
    await ui.page.getByTestId("comparison-mobile-tools").waitFor({ state: "hidden" });
    await ui.files("A", trio("SampleA")); await ui.files("B", trio("SampleB")); await ui.settled();
    ui.controls.failure = true;
    await ui.run.click(); await ui.settled();
    await ui.page.getByText(/pstxprt.dat 解析失敗/).first().waitFor();
    if (feedback) await ui.page.waitForFunction(() => window.__failureQA.rows.some(row => row.is_submitted));
    const rows = await ui.page.evaluate(() => window.__failureQA.rows);
    assert.equal(rows.length, feedback ? 1 : 0);
    if (feedback) {
      assert.match(rows[0].description, /pstxprt\.dat/);
      for (const label of ["SampleA", "SampleB"]) assert.ok(rows[0].description.includes(label + "-pstxprt"));
    }
  });
}


for (const width of [1440, 390]) test("direct entry selects a usable session and RefDes opens physical page 10001 at " + width, async t => {
  const ui = await openBoard(t, "browser", width);
  const { page } = ui;
  const charts = boardSnapshot("Chart board", false), newest = boardSnapshot("One board");
  charts.result.meta.generated = "2026-11-28";
  newest.result.meta.generated = "2026-11-29";
  const doc = new jsPDF();
  for (let i = 1; i < 10001; i++) doc.addPage();
  doc.text("U10001", 20, 20);
  charts.result.artifacts = [{ key: "schematic_a", name: "long.pdf", mime: "application/pdf", bytes: doc.output("arraybuffer") }];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><a href="long.pdf#page=10001"><text y="30">U10001</text></a><a href="long.pdf#page=10002"><text y="60">U10002</text></a></svg>';
  for (const key of ["ptree_html_a", "i2c_html_a"]) charts.result.artifacts.push({ key, name: key + ".html", mime: "text/html", bytes: new TextEncoder().encode(svg).buffer });
  await ui.importSession(charts);
  await ui.importSession(newest);
  for (const tab of ["review", "power", "i2c"]) {
    await page.goto(origin + "/?workspace=comparison&comparisonTab=" + tab);
    const picker = page.locator(".ac-picker:not(:disabled)");
    await picker.getByText(/Chart board/).waitFor();
    if (tab === "review") {
      await page.getByRole("button", { name: "批次填寫", exact: true }).click();
      await page.getByText(/這次比對沒有 B 版標註線路圖/).waitFor();
    } else {
      const link = page.getByRole("link", { name: "查看線路圖第 10001 頁" });
      await link.waitFor();
      assert.equal(await page.getByRole("link", { name: "查看線路圖第 10002 頁" }).count(), 0);
      const pending = page.context().waitForEvent("page");
      await link.click();
      const popup = await pending;
      await popup.waitForURL(/#page=10001$/, { waitUntil: "commit" });
      await popup.close();
    }
    await ui.choose("One board");
    await page.reload();
    await picker.getByText(/One board/).waitFor();
  }
});


for (const width of [1440, 390]) test("annotation wording and named FitR destination at " + width, async t => {
  const ui = await openBoard(t, "browser", width);
  const item = reviewSession();
  const doc = new jsPDF();
  doc.text("Index", 20, 20); doc.addPage();
  doc.text("CARD_RST", 25, 25); doc.text("J1", 50, 50); doc.rect(48, 43, 16, 12);
  doc.internal.events.subscribe("putCatalog", () => {
    const pageId = doc.internal.getPageInfo(2).objId;
    doc.internal.write("/Dests << /item0 [" + pageId + " 0 R /FitR 80 600 180 720] >>");
  });
  item.result.artifacts = [
    { key: "schematic", name: "named.pdf", mime: "application/pdf", bytes: doc.output("arraybuffer") },
    { key: "annotations", name: "annotations.json", mime: "application/json", bytes: new TextEncoder().encode(JSON.stringify({ rows: {
      [shortKey]: { pdf_page: 2, boxed: true, found: ["J1"] },
      [item.result.rows[1].key]: { pdf_page: 2 },
    } })).buffer },
  ];
  await ui.importSession(item);
  for (const [index, phrase] of [[0, "已框選相關零件 J1"], [1, "標框狀態未知"]]) {
    const net = item.result.rows[index].nets[0];
    await ui.nav("控制訊號");
    if (width === 1440) await ui.page.getByRole("button", { name: net, exact: true }).click();
    const note = await ui.page.getByRole("link", { name: "看圖 " + net, exact: true }).getAttribute("title");
    assert.ok(note.includes(phrase)); assert.ok(!note.includes("圖上找不到"));
    await ui.page.getByRole("button", { name: "審查 " + net, exact: true }).click();
    await ui.page.getByText("定位與追蹤資料", { exact: true }).click();
    const info = ui.page.locator(".comparison-review-info");
    await info.getByText(new RegExp(phrase)).first().waitFor();
    const pane = ui.page.locator('.comparison-pdf-pane[data-side="b"]');
    await pane.getByText(new RegExp(phrase)).waitFor();
    const canvas = pane.getByRole("img", { name: /第 2 頁（已顯示）/ });
    await canvas.waitFor();
    if (!index) {
      await ui.page.waitForFunction(el => el.getBoundingClientRect().width > el.closest(".comparison-pdf-scroll").clientWidth * 1.5, await canvas.elementHandle());
      assert.ok(await canvas.evaluate(el => el.closest(".comparison-pdf-scroll").scrollTop > 0));
    }
  }
});


test("an oversized run retains the previous saved result and explains the aggregate limit", async t => {
  const ui = await openBoard(t);
  await ui.importSession(boardSnapshot("Pair", false));
  const before = await ui.snapshots();
  await ui.page.getByRole("button", { name: "更換來源檔，重新比對" }).click();
  await ui.files("A", trio("A")); await ui.files("B", trio("B")); await ui.settled();
  ui.controls.overLimit = true;
  await ui.run.click(); await ui.settled();
  await ui.page.getByText(/這份結果無法完整保存.*256 MiB.*原有結果已保留/).first().waitFor();
  assert.deepEqual(await ui.snapshots(), before);
});

test("review lists the exact unmatched legacy BOM key and its saved reply", async t => {
  const ui = await openBoard(t);
  const item = boardSnapshot("Unmatched BOM", false);
  const legacy = "BOM_ALT_ORPHAN|";
  const exact = legacy + "a".repeat(24);
  item.result.rows = [exact, exact + "#2"].map(key => ({ ...item.result.rows[0], key, rule: "BOM_ALT_ORPHAN" }));
  item.replies = { [legacy]: { disp: "修改", owner: "設計組", target_rev: "R2", note: "保留這筆舊回覆", filled: "2026-11-28" } };
  await ui.importSession(item); await ui.nav("審查追蹤");
  await ui.page.getByText("這幾筆舊回覆沒有對到列（1 筆）", { exact: true }).waitFor();
  await ui.page.locator(".ac-unmatched summary").click();
  assert.match(await ui.page.locator(".ac-unmatched li").innerText(), /BOM_ALT_ORPHAN\|.*保留這筆舊回覆/);
  assert.deepEqual((await ui.snapshots())[0].replies, item.replies);
});

for (const width of [1900, 1280, 820, 390]) {
  test("DSN selection, review and unchecked charts at " + width + "px", {
    skip: !process.env.AUTOCHECK_PYTHON, timeout: 120000,
  }, async t => {
    const ui = await openBoard(t, "server", width, true);
    const { page } = ui;
    const { stdout } = await execute(process.env.AUTOCHECK_PYTHON, ["-B", "-c",
      "import json,base64,runpy; make=runpy.run_path('tests/comparison/fixtures/dsn_revisions.py')['revision_dsn']; print(json.dumps([base64.b64encode(make(n)).decode() for n in (False,True)]))"]);
    const [old, next] = JSON.parse(stdout).map(value => Buffer.from(value, "base64"));
    const button = page.getByRole("button", { name: "選擇 A 版電路設計原檔 DSN", exact: true });
    const chooser = page.waitForEvent("filechooser");
    await button.click();
    await (await chooser).setFiles(upload("old.dsn", old));
    await ui.files("B", [upload("new.dsn", next)]);
    for (const side of ["A", "B"]) {
      const panel = page.getByRole("region", { name: side + " 版資料" });
      await panel.getByText("只用 DSN 比", { exact: true }).waitFor();
      const status = panel.locator(".comparison-file-name").filter({ hasText: "沒有放，改用 DSN" });
      assert.equal(await status.count(), 3);
      assert.ok(await status.first().isVisible());
      const badSlots = await panel.locator(".comparison-input-file[data-slot]").evaluateAll(rows => rows.filter(row => {
        const action = row.querySelector(".comparison-slot-pick").getBoundingClientRect();
        const label = row.querySelector(".comparison-file-role").getBoundingClientRect();
        return action.right > innerWidth || label.right > action.left;
      }).length);
      assert.equal(badSlots, 0);
    }
    // The phone run bar keeps the hint and leaves out the step buttons, the panels above say the same.
    if (width >= 1024) await page.getByTitle("舊版 A 只放了 DSN：會比零件與屬性").click();
    else await page.locator("#comparison-run-hint").waitFor();
    await ui.run.click();
    await ui.settled();
    const notice = page.getByRole("status").filter({ hasText: /線路連接、基本 DRC.*補上兩版的 Netlist 三份/ });
    await notice.waitFor();
    for (const tab of ["審查追蹤", "控制訊號", "Power Tree", "I²C Map", "比對檢查"]) {
      await ui.nav(tab);
      await notice.waitFor();
      if (tab === "控制訊號") await page.getByText("這次沒有 Netlist，控制訊號沒有檢查。補上兩版的 Netlist 三份再比一次。").waitFor();
      if (["Power Tree", "I²C Map"].includes(tab)) await page.getByText("這次沒有 Netlist，" + tab + " 沒有檢查。").waitFor();
    }
    assert.equal((await ui.snapshots())[0].keys.length, 4);
  });
}
