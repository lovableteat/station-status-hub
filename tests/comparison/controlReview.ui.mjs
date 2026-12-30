// Run from the repository root with node --test tests/comparison/controlReview.ui.mjs.
// The real workspace reads its backups from IndexedDB. All HTTP requests are fulfilled in memory.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { build } from "vite";
import * as XLSX from "xlsx";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
import { runToken } from "../../src/components/comparison/filters.ts";
import { findingSession, reviewSession, shortKey, wordedFindingSession } from "./fixtures/controlReview.mjs";
import { createDiagramFromResult } from "../../src/components/comparison/diagramModel.ts";
import { engineReports } from "./fixtures/diagramReports.mjs";

const qa = createRequire(path.resolve(process.env.AUDIT_QA_DIR || "../qa-tools", "package.json"));
const { chromium } = qa("playwright");
const origin = "https://comparison.test";

let fixture;
function buildFixture() {
  return fixture ??= buildAssets();
}

async function buildAssets() {
  const mock = path.resolve("tests/support/comparisonFailureMock.ts");
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: "error", worker: { format: "es" }, esbuild: { jsx: "automatic" },
    resolve: { alias: [
      ...["@/integrations/supabase/client", "@/components/auth/UserContext", "@/hooks/usePermissions"].map(find => ({ find, replacement: mock })),
      { find: "@", replacement: path.resolve("src") },
    ] },
    build: { target: "esnext", write: false, minify: false,
      rollupOptions: { input: path.resolve("tests/support/comparisonFailureFixture.jsx") } },
  });
  const files = new Map();
  let entry = "", styles = "";
  for (const output of bundle.output) {
    if (output.type === "chunk" && output.isEntry) entry = output.fileName;
    const ext = path.extname(output.fileName);
    const contentType = ({ ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" })[ext] || "application/octet-stream";
    files.set("/" + output.fileName, { contentType, body: output.type === "chunk" ? output.code : Buffer.from(output.source) });
    if (ext === ".css") styles += '<link rel="stylesheet" href="/' + output.fileName + '">';
  }
  assert.ok(entry && styles);
  // Opening the address library requests its catalog. Supply just that worker reply for the UI test.
  files.set("/comparison/engine/manifest.json", { contentType: "application/json", body: await readFile("public/comparison/engine/manifest.json") });
  files.set("/comparison/autocheck.worker.js", { contentType: "text/javascript", body: `
    self.onmessage = ({data: {id, type}}) => self.postMessage(type === "library"
      ? { id, type: "result", result: { entries: [], errors: [], warnings: [], yaml: "devices: []" } }
      : { id, type: "error", message: "Unexpected job " + type });
  ` });
  files.set("/", { contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="zh-Hant" class="dark"><head><title>AutoCheck</title><meta name="viewport" content="width=device-width, initial-scale=1">' + styles +
    '</head><body><div id="root"></div><script type="module" src="/' + entry + '"></script></body></html>' });
  return files;
}

async function go(page, name) {
  const menu = page.getByRole("button", { name: /^頁面選擇/ });
  if (await menu.isVisible()) await menu.click();
  await page.locator(".ac-navigation").getByRole("button", { name: name === "位址庫" ? "I²C 位址庫" : name, exact: true }).click();
  await page.locator(".ac-sheet").waitFor({ state: "hidden" });
}
async function tools(page) {
  await page.getByTestId("comparison-mobile-tools-trigger").click();
  await page.getByTestId("comparison-mobile-tools").waitFor();
}
async function closeTools(page) {
  await page.keyboard.press("Escape");
  await page.getByTestId("comparison-mobile-tools").waitFor({ state: "hidden" });
}
/** On a phone the filters, their chips, the jump box and the list share one sheet. */
async function inList(page, phone, work) {
  if (phone) { await page.getByRole("button", { name: /^審查清單/ }).click(); await page.locator(".rv-sheet").waitFor(); }
  await work();
  if (phone) { await page.getByRole("button", { name: "返回看圖與回覆" }).click(); await page.locator(".rv-sheet").waitFor({ state: "hidden" }); }
}
async function newRun(page) {
  if (await page.locator(".ac-mobile-nav").isVisible()) await tools(page);
  await page.getByRole("button", { name: "新比對", exact: true }).click();
}
async function chooseChart(page, heading) {
  if (heading.includes("I²C")) await page.getByRole("button", { name: heading.includes("陽春") ? "陽春版" : "詳細圖", exact: true }).click();
}
async function importSession(page, session) {
  const blob = await exportBackup(session);
  await page.waitForFunction(() => document.querySelector(".comparison-workspace") && !document.querySelector(".comparison-loading"));
  await page.getByLabel("匯入 AutoCheck 備份").setInputFiles({ name: "test.autocheck.zip", mimeType: "application/zip", buffer: Buffer.from(await blob.arrayBuffer()) });
  await page.locator(".ac-picker:not([disabled])").filter({ hasText: session.projectName }).waitFor().catch(async error => {
    throw new Error("備份匯入未開啟結果：" + (await page.locator(".comparison-alert").allTextContents()).join(" "), { cause: error });
  });
  await page.waitForFunction(() => !document.querySelector(".comparison-progress"));
}

/** Chrome's own folder dialog has no test hook. Without it the page falls back to its folder input. */
function plainFolderInput() { delete window.showDirectoryPicker; }

test("phone title and open review settings at 390 × 844", { timeout: 180000 }, async t => {
  const files = await buildFixture();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    await context.addInitScript(plainFolderInput);
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      const asset = url.origin === origin && files.get(url.pathname);
      return asset ? route.fulfill(asset) : route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin + "/?workspace=comparison&module=comparison");
    await t.test("the whole heading fits and the engine version opens under tools", async () => {
      const heading = page.getByRole("button", { name: /頁面選擇，比對檢查/ });
      const { visible, textWidth } = await heading.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return { visible: element.clientWidth, textWidth: range.getBoundingClientRect().width };
      });
      assert.ok(visible >= Math.floor(textWidth), `title has ${visible}px for ${textWidth.toFixed(1)}px of text`);
      assert.equal(await page.locator(".comparison-page-header .comparison-engine-badge").count(), 0);
      const tools = page.getByTestId("comparison-mobile-tools-trigger");
      assert.ok((await tools.boundingBox()).height >= 44);
      await tools.click();
      await page.getByRole("dialog").getByText(/^引擎 .+ · /).waitFor();
      await closeTools(page);
      await heading.waitFor();
    });
    await t.test("both PDF sides can be tapped while settings are open", async () => {
      await importSession(page, findingSession());
      await go(page, "審查追蹤");
      const sides = page.getByRole("group", { name: "切換線路圖" });
      const a = sides.getByRole("button", { name: "A · A1" }), b = sides.getByRole("button", { name: "B · B1" });
      await a.click();
      const settings = page.locator(".comparison-review-settings");
      await page.getByRole("button", { name: "工具", exact: true }).click();
      await settings.locator("summary").click();
      await settings.getByLabel("定位縮放").waitFor();
      assert.equal(await settings.getAttribute("open"), "");
      await b.scrollIntoViewIfNeeded();
      const hit = await b.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      });
      assert.ok(hit, "the expanded settings intercept the B button");
      await b.tap();
      assert.equal(await b.getAttribute("aria-pressed"), "true");
      await a.tap();
      assert.equal(await a.getAttribute("aria-pressed"), "true");
    });
  } finally { await browser.close(); }
});

test("offline workspace review and single-board controls on desktop and phone", { timeout: 150000 }, async t => {
  const files = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-control-ui-"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
      await context.addInitScript(plainFolderInput);
      const unexpected = [], errors = [];
      try {
        await context.route("**/*", async route => {
          const url = new URL(route.request().url());
          const asset = url.origin === origin && files.get(url.pathname);
          if (asset) return route.fulfill(asset);
          unexpected.push(url.href);
          return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        const nav = name => go(page, name);
        await page.goto(origin + "/?workspace=comparison&module=comparison&comparisonTab=control");
        await page.getByRole("heading", { name: "控制訊號 PU／PD 審查" }).waitFor();
        assert.equal(await page.title(), "AutoCheck");
        assert.equal(await page.getByText("先建立一份比對", { exact: true }).count(), 0);
        await page.getByRole("button", { name: "開始單板檢查" }).click();
        assert.equal(await page.getByRole("button", { name: "單板檢查", exact: true }).getAttribute("aria-pressed"), "true");
        assert.ok(await page.getByTestId("comparison-run").isVisible());

        await nav("控制訊號");
        await importSession(page, reviewSession());
        const review = page.getByRole("button", { name: "審查 CARD_RST", exact: true });
        await review.waitFor();
        const cardOrRow = width === 390 ? "article" : "tr";
        const how = page.locator(".comparison-control").locator(cardOrRow).filter({ hasText: "FAN_EN" });
        assert.doesNotMatch(await how.innerText(), /已由其他規則報告/);
        assert.equal(await how.getByRole("button", { name: /審查/ }).count(), 0);
        for (const [net, n, note] of [["CARD_RST", 2, /net 名已框/], ["CARD_RST_N", 3, /圖上沒有框/]]) {
          if (width !== 390) await page.getByRole("button", { name: net, exact: true }).click();
          const link = page.getByRole("link", { name: "看圖 " + net, exact: true });
          assert.match(await link.getAttribute("title"), note);
          assert.ok((await link.getAttribute("href")).endsWith("#page=" + n));
          const popup = context.waitForEvent("page");
          await link.click();
          await (await popup).close();
        }
        const search = page.getByRole("textbox", { name: "搜尋控制訊號" });
        await search.focus();
        if (width === 390) await page.setViewportSize({ width, height: 500 });
        await search.fill("NO_MATCH");
        await page.getByText("目前篩選條件沒有符合的控制訊號", { exact: true }).waitFor();
        assert.equal(await page.locator(".comparison-control-table thead th").count(), 4);
        await search.press("Tab");
        await page.getByRole("button", { name: "清除搜尋條件" }).click();
        if (width === 390) await page.setViewportSize({ width, height: 844 });
        if (width !== 390) await page.getByRole("button", { name: "CARD_RST", exact: true }).click();
        await review.click();
        const picker = page.getByRole("combobox", { name: "審查項目" });
        const verifyExact = async () => {
          await picker.waitFor();
          assert.equal(new URL(page.url()).searchParams.get("compareKey"), shortKey);
          assert.equal(await picker.inputValue(), shortKey);
          assert.deepEqual(await picker.locator("option").allTextContents(), ["#1 · WARN · U1, J1 · 控制訊號沒有上下拉"]);
          // The condition is named on the phone page itself, not only inside the sheet.
          if (width === 390) assert.ok((await page.locator(".rv-overview").innerText()).includes("追蹤 Key：" + shortKey));
          await inList(page, width === 390, async () => {
            assert.ok((await page.getByRole("button", { name: "清除追蹤 Key條件" }).innerText()).includes("追蹤 Key：" + shortKey));
          });
        };
        await verifyExact();
        await page.reload();
        await verifyExact();
        await inList(page, width === 390, async () => {
          await page.getByRole("button", { name: "清除追蹤 Key條件" }).scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(evidence, width + "-review.png") });
          await page.getByRole("button", { name: "清除追蹤 Key條件" }).click();
        });
        assert.equal(await picker.locator("option").count(), 2);
        assert.equal(new URL(page.url()).searchParams.has("compareKey"), false);
        await nav("控制訊號");
        await review.click();
        await inList(page, width === 390, () => page.locator(".comparison-filter-chips").getByRole("button", { name: "全部清除" }).click());
        assert.equal(await picker.locator("option").count(), 2);
        assert.equal(new URL(page.url()).searchParams.get("workspace"), "comparison");
        await page.getByRole("button", { name: "批次填寫", exact: true }).click();
        assert.equal(await page.locator(".comparison-batch-table small[title='CTRL_PULL_NONE']").first().innerText(), "控制訊號沒有上下拉");
        await page.getByRole("button", { name: "結果清單", exact: true }).click();
        const list = page.locator(width === 390 ? ".comparison-result-cards" : ".comparison-result-table");
        assert.match(await list.innerText(), /控制訊號沒有上下拉/);
        await page.getByRole("button", { name: "檢查規則", exact: true }).click();
        await page.getByLabel("控制訊號沒有上下拉 · CTRL_PULL_NONE").check();
        await page.keyboard.press("Escape");
        assert.equal(new URL(page.url()).searchParams.get("compareRule"), "CTRL_PULL_NONE");

        await nav("位址庫");
        const missing = page.getByRole("region", { name: "缺位址表的料" });
        await missing.getByText("2 顆", { exact: true }).waitFor();
        assert.deepEqual(await missing.locator("tbody tr").evaluateAll(rows => rows.map(row => [row.cells[0].innerText, row.cells[1].innerText])),
          [["Bus 1", "U10"], ["Bus 2", "U2"], ["Bus 2", "U10"]]);
        await nav("控制訊號");
        const single = reviewSession(true);
        await importSession(page, single);
        const save = page.getByRole("button", { name: "下載標註線路圖", exact: true });
        await save.waitFor();
        const openPdf = page.getByRole("link", { name: "開啟標註線路圖", exact: true });
        assert.ok(await openPdf.isVisible());
        const pdfTab = context.waitForEvent("page");
        await openPdf.click();
        await (await pdfTab).close();
        await save.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(evidence, width + "-single.png") });
        const download = page.waitForEvent("download");
        await save.click();
        const file = await download;
        assert.equal(file.suggestedFilename(), single.result.artifacts[0].name);
        assert.deepEqual(await readFile(await file.path()), Buffer.from(single.result.artifacts[0].bytes));
        await page.getByRole("button", { name: "檢查另一張板子" }).click();
        assert.equal(await page.getByRole("button", { name: "單板檢查", exact: true }).getAttribute("aria-pressed"), "true");
        assert.ok(await page.getByTestId("comparison-run").isVisible());
        await nav("控制訊號");
        const old = reviewSession();
        delete old.result.ctrlPull;
        delete old.result.i2cMissing;
        await importSession(page, old);
        await page.getByText("這份結果沒有記錄控制訊號的計算狀態，無法確認當時是否執行。", { exact: true }).waitFor();
        await page.getByRole("button", { name: "回比對檢查重新比對" }).click();
        assert.equal(await page.getByRole("button", { name: "A／B 版本比對", exact: true }).getAttribute("aria-pressed"), "true");
        assert.ok(await page.getByTestId("comparison-run").isVisible());
        assert.equal(await page.locator("vite-error-overlay").count(), 0);
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});


test("offline chart tools, downloads, edit links and single-board return on desktop and phone", { timeout: 180000 }, async t => {
  const assets = await buildFixture();
  const reports = engineReports().compare;
  const revisions = engineReports("ab");
  const mapped = reviewSession();
  mapped.projectName = "Revision charts";
  mapped.id = JSON.stringify([mapped.projectName, mapped.result.meta.a.label, mapped.result.meta.b.label]);
  Object.assign(mapped.result, revisions.models);
  mapped.result.artifacts = revisions.artifacts.map(({ base64, ...file }) => ({
    ...file, bytes: Uint8Array.from(Buffer.from(base64, "base64")).buffer,
  }));
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-diagrams-"));
  const folder = path.join(evidence, "PaperBoard");
  await mkdir(folder);
  for (const role of ["pstchip", "pstxnet", "pstxprt"]) await writeFile(path.join(folder, role + ".dat"), "PAPER");
  const stored = reviewSession();
  for (const [key, file, source] of [
    ["ptree_html", "power.html", "ptree_html"], ["i2c_html", "detail.html", "i2c_html"],
    ["i2c_block_html", "block.html", "i2c_block_html"], ["power_drawio_b", "power.drawio", "ptree_drawio"],
    ["i2c_drawio_b", "block.drawio", "i2c_block_drawio"],
  ]) stored.result.artifacts.push({ key, name: file, mime: file.endsWith(".html") ? "text/html" : "application/vnd.jgraph.mxfile",
    bytes: new TextEncoder().encode(reports[source]).buffer });
  const singleResult = reviewSession(true).result;
  singleResult.artifacts = [];
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const phone = width === 390;
      const size = { width, height: phone ? 844 : 900 };
      const context = await browser.newContext({ viewport: size, isMobile: phone, hasTouch: phone, reducedMotion: "reduce", serviceWorkers: "block" });
      await context.addInitScript(plainFolderInput);
      const errors = [], unexpected = [];
      try {
        await context.route("**/*", async route => {
          const url = new URL(route.request().url());
          if (url.origin === origin && assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
          // Verify entering the real editor with its local document, with the external frame served in memory.
          if (url.hostname === "embed.diagrams.net") return route.fulfill({ contentType: "text/html", body: "<title>Offline editor fixture</title>" });
          unexpected.push(url.href);
          return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
        await page.addInitScript(single => {
          window.singleJobs = [];
          window.Worker = class {
            postMessage({ type, id, payload }) {
              const send = result => queueMicrotask(() => this.onmessage({ data: { id, type: "result", result } }));
              if (type === "classify") return send({ selected: Object.fromEntries(payload.files.map(f => [f.path.split("/").pop().split(".")[0], f.path])), reasons: {}, bomParents: [] });
              if (type !== "single") throw new Error("unexpected fixture job " + type);
              window.singleJobs.push({ label: payload.bLabel, options: Object.keys(payload.options) });
              send({ ...single, meta: { ...single.meta, a: { label: payload.aLabel, sources: [] }, b: { label: payload.bLabel, sources: [] } },
                ctrlPull: { ...single.ctrlPull, label: payload.bLabel } });
            }
            terminate() {}
          };
        }, singleResult);
        const nav = name => go(page, name);
        await page.goto(origin + "/?workspace=comparison&module=comparison&comparisonTab=power");
        await importSession(page, mapped);
        for (const side of ["b", "a"]) {
          const version = side.toUpperCase() + "1";
          const schematic = revisions.artifacts.find(f => f.key === (side === "a" ? "schematic_a" : "schematic"));
          for (const [tab, heading] of [["Power Tree", "Power Tree"], ["I²C Map", "I²C Map"], ["I²C Map", "I²C map 陽春版"]]) {
            await nav(tab); await chooseChart(page, heading);
            await page.locator(".comparison-chart-source:visible").getByRole("button", { name: side.toUpperCase() + " · " + version }).click();
            const region = page.getByRole("region", { name: heading, exact: true });
            const direct = region.getByRole("link", { name: "開啟標註線路圖" });
            assert.equal(await direct.count(), 1, version + " " + heading + " annotated PDF button");
            const url = await direct.getAttribute("href");
            assert.equal(await page.evaluate(async address => {
              const bytes = new Uint8Array(await (await fetch(address)).arrayBuffer());
              return btoa(Array.from(bytes, x => String.fromCharCode(x)).join(""));
            }, url), schematic.base64);
            const open = async (target, destination) => {
              const pending = context.waitForEvent("page");
              if (phone) await target.tap(); else await target.click();
              const opened = await pending;
              try { await opened.waitForURL(destination, { waitUntil: "commit" }); } finally { await opened.close(); }
            };
            await open(direct, url);
            const ref = region.locator("svg [data-pdf-page]").filter({ hasText: /\bU1\b/ }).first();
            assert.equal(await ref.getAttribute("data-pdf-page"), String(revisions.pages[side]));
            await open(ref.locator("text,tspan").filter({ hasText: /^U1(?:\s|$)/ }).first(), url + "#page=" + revisions.pages[side]);
            if (side === "a" && heading === "Power Tree") {
              const pending = page.waitForEvent("download");
              await region.getByRole("button", { name: "下載 DRAWIO", exact: true }).click();
              const file = await pending;
              assert.equal(file.suggestedFilename(), revisions.artifacts.find(item => item.key === "power_drawio_a").name);
              const xml = await readFile(await file.path(), "utf8");
              const diagram = await page.evaluate(xml => {
                const report = new DOMParser().parseFromString(xml, "application/xml");
                return { nodes: report.querySelectorAll('object > mxCell[vertex="1"]').length,
                  description: report.querySelector('mxCell[id="hdr"]')?.getAttribute("value") };
              }, xml);
              assert.ok(diagram.nodes > 0);
              assert.match(diagram.description, /單板圖，沒有比對對象，本圖沒有變更顏色/);
              assert.doesNotMatch(diagram.description, /沒有算出來/);
              t.diagnostic(`${width}: downloaded A Power Tree has ${diagram.nodes} rail/converter nodes`);
            }
            if (heading !== "I²C Map") {
              await region.getByRole("button", { name: "編輯此圖" }).click();
              await page.getByRole("button", { name: "快速繪圖", exact: true }).click();
              await page.locator(".react-flow__node").first().waitFor();
              const title = page.getByLabel("圖稿名稱", { exact: true });
              assert.ok((await title.inputValue()).includes(version), await title.inputValue());
              const expected = createDiagramFromResult(mapped, heading === "Power Tree" ? "power" : "i2c", side).nodes.map(node => node.label).sort();
              const labels = await page.locator(".react-flow__node").evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")).sort());
              assert.deepEqual(labels, expected);
              t.diagnostic(version + " " + heading + " quick nodes " + labels.length);
            }
          }
        }
        await importSession(page, stored);
        assert.equal(await page.title(), "AutoCheck");
        const download = async (button, filename, contents) => {
          const pending = page.waitForEvent("download");
          await button.click();
          const file = await pending;
          assert.equal(file.suggestedFilename(), filename);
          assert.equal(await readFile(await file.path(), "utf8"), contents);
        };
        for (const [tab, heading, html, drawio, stem, svgHtml] of [
          ["Power Tree", "Power Tree", "ptree_html", "ptree_drawio", "power", "power"],
          ["I²C Map", "I²C Map", "i2c_html", "", "", "detail"],
          ["I²C Map", "I²C map 陽春版", "i2c_block_html", "i2c_block_drawio", "block", "block"],
        ]) {
          await nav(tab); await chooseChart(page, heading);
          const region = page.getByRole("region", { name: heading, exact: true });
          const btn = name => region.getByRole("button", { name, exact: true });
          const pct = region.locator('[aria-label="目前倍率"]');
          await region.locator(".comparison-diagram-subtitle").filter({ hasText: /紙板乙.*產生 test/ }).waitFor({ state: "attached" });
          assert.equal(await pct.textContent(), "100%");
          if (phone) {
            const heights = await region.locator(".comparison-diagram-tools :is(button,a), summary").evaluateAll(nodes => nodes.map(n => [n.matches("summary") ? n.textContent : n.title, n.getBoundingClientRect().height]));
            assert.ok(heights.length >= 7 && heights.every(([title, h]) => title && h >= 44), JSON.stringify(heights));
          }
          await btn("放大圖表").click();
          assert.equal(await pct.textContent(), "125%");
          await btn("縮小圖表").click();
          assert.equal(await pct.textContent(), "100%");
          const scroll = region.locator(".comparison-diagram-scroll");
          const original = Number(await scroll.locator("svg").getAttribute("width"));
          const ratio = await scroll.evaluate((node, w) => Math.max(.2, Math.min(1.5, (node.clientWidth - 8) / w)), original);
          await btn("符合寬度").click();
          assert.equal(await pct.textContent(), Math.round(100 * ratio) + "%");
          await scroll.scrollIntoViewIfNeeded();
          const fit = await scroll.evaluate(async n => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const svg = n.querySelector("svg");
            return { scroll: n.scrollWidth, client: n.clientWidth, svg: svg.getBoundingClientRect().width,
              attribute: svg.getAttribute("width"), computed: getComputedStyle(svg).width };
          });
          const expectedWidth = Math.round(original * ratio);
          assert.ok(fit.scroll <= fit.client + 1 && Math.abs(fit.svg - expectedWidth) <= 1, JSON.stringify({ fit, original, ratio, expectedWidth }));
          await btn("100%").click();
          await scroll.hover({ position: { x: 45, y: 70 } });
          await page.keyboard.down("Control"); await page.mouse.wheel(0, -80); await page.keyboard.up("Control");
          await region.getByText("110%", { exact: true }).waitFor();
          await page.keyboard.down("Control"); await page.mouse.wheel(80, 0); await page.keyboard.up("Control");
          await region.getByText("100%", { exact: true }).first().waitFor();
          await page.waitForFunction(n => n.textContent === "100%", await pct.elementHandle());
          await page.keyboard.down("Control"); await page.mouse.wheel(0, -80); await page.keyboard.up("Control");
          await region.getByText("110%", { exact: true }).waitFor();
          await page.reload();
          await chooseChart(page, heading); await region.getByText("110%", { exact: true }).waitFor();
          const guide = region.locator("details");
          assert.ok(await region.evaluate(n => {
            const elements = [n.querySelector("details"), n.querySelector("h2"), n.querySelector(".comparison-diagram-subtitle"), ...n.querySelectorAll(".comparison-notice"),
              n.querySelector(".comparison-diagram-tools"), n.querySelector(".comparison-diagram-scroll")];
            return elements.every((el, i) => !i || (elements[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
          }));
          assert.equal(await guide.evaluate(n => n.open), false);
          await guide.locator("summary").click();
          assert.equal(await guide.evaluate(n => n.open), true);




          const samples = heading === "Power Tree" ? ["added", "changed", "removed", "dnp", "orphan"] : heading.includes("陽春") ? ["sda", "scl", "junction", "i2c-dnp", "conflict"] : [];
          for (const sample of samples) assert.ok(await guide.locator(".comparison-legend-sample." + sample).isVisible(), sample);
          // The samples show the colours the engine's SVG draws, after the site palette pass (2026-12-04).
          const colours = heading === "Power Tree"
            ? { added: ["", "rgb(226, 239, 218)"], changed: ["", "rgb(255, 242, 204)"], removed: ["", "rgb(248, 203, 173)"], dnp: ["", "rgb(242, 242, 242)"], orphan: ["", "rgb(253, 233, 231)"] }
            : heading.includes("陽春") ? { sda: ["::before", "rgb(31, 78, 121)"], scl: ["::before", "rgb(197, 90, 17)"], junction: ["", "rgb(192, 0, 192)"], "i2c-dnp": ["", "rgb(242, 242, 242)"] } : {};
          for (const [sample, [pseudo, colour]] of Object.entries(colours)) {
            assert.equal(await guide.locator(".comparison-legend-sample." + sample).first().evaluate((n, p) => getComputedStyle(n, p || null).backgroundColor, pseudo), colour, sample);
          }
          if (heading === "Power Tree") {
            const removed = await guide.locator(".comparison-legend-sample.removed").first().evaluate(n => [getComputedStyle(n).borderTopStyle, getComputedStyle(n).borderTopColor]);
            assert.deepEqual(removed, ["dashed", "rgb(192, 0, 0)"]);
          } else if (heading.includes("陽春")) {
            const conflict = await guide.locator(".comparison-legend-sample.conflict").first().evaluate(n => [getComputedStyle(n).borderTopWidth, getComputedStyle(n).borderTopColor]);
            assert.deepEqual(conflict, ["2px", "rgb(192, 0, 0)"]);
            // The I²C map's DNP part frame is its own grey #8C8C8C, not the power tree's #808080.
            assert.deepEqual(await guide.locator(".comparison-legend-sample.i2c-dnp").first().evaluate(n => [getComputedStyle(n).borderTopStyle, getComputedStyle(n).borderTopColor]), ["dashed", "rgb(140, 140, 140)"]);
          }
          await guide.locator("summary").click();
          if (tab === "Power Tree") {
            const inside = btn("顯示 converter 內部 net（3）");
            await inside.click();
            await scroll.getByText("BIAS2", { exact: true }).waitFor();
            await inside.click();
            if (!phone) {
              const frame = scroll.locator("g.box rect").first();
              await frame.hover();
              assert.equal(await frame.evaluate(n => getComputedStyle(n).strokeWidth), "2.5px");
            }
            await scroll.locator(".intl").first().click();
            assert.equal(await inside.getAttribute("aria-pressed"), "true");
            assert.ok(await scroll.evaluate(n => n.contains(document.activeElement)));
            const located = scroll.locator("g[data-diagram-located]");
            const outline = located.locator("rect").first();
            assert.equal(await outline.evaluate(n => getComputedStyle(n).strokeWidth), "3px");
            assert.equal(await outline.evaluate(n => n.getAnimations().length), 0);
            assert.equal(await outline.evaluate(n => getComputedStyle(n).transitionDuration), "0s");
            await located.waitFor({ state: "detached", timeout: 3500 });
            await inside.click();
          }
          await download(btn("下載 HTML"), svgHtml + ".html", reports[html]);
          if (drawio) await download(btn("下載 DRAWIO"), stem + ".drawio", reports[drawio]);
          else assert.equal(await btn("下載 DRAWIO").count(), 0);
          const popup = context.waitForEvent("page");
          await region.getByRole("link", { name: "開啟標註線路圖" }).click();
          await (await popup).close();
          await btn("符合寬度").click();
          const panelHeading = region.locator(".comparison-diagram-subtitle").filter({ hasText: /紙板乙.*產生 test/ });
          if (phone) await panelHeading.evaluate(node => node.scrollIntoView({ block: "start", behavior: "instant" }));
          else await panelHeading.scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(evidence, width + "-" + svgHtml + ".png") });
          if (drawio) {
            await btn("編輯此圖").click();
            await page.locator('iframe[title="draw.io 完整圖形編輯器"]').waitFor();
            assert.equal(new URL(page.url()).searchParams.get("comparisonTab"), "diagram");
            await nav(tab); await chooseChart(page, heading); await panelHeading.waitFor({ state: "attached" });
          } else assert.equal(await btn("編輯此圖").count(), 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        for (const tab of ["I²C Map", "Power Tree"]) {
          await nav(tab);
          await page.getByRole("button", { name: "只畫單板圖" }).click();
          assert.equal(await page.getByText("電源域 CSV", { exact: true }).count(), 0);
          const picker = page.waitForEvent("filechooser");
          await page.getByRole("button", { name: "選擇資料夾" }).click();
          await (await picker).setFiles(folder);
          const label = page.getByLabel("單板版本名稱");
          await label.fill("");
          if (phone) await page.setViewportSize({ width, height: 500 });
          assert.equal(await label.getAttribute("placeholder"), "PaperBoard");
          await label.press("Tab");
          if (phone) await page.setViewportSize(size);
          await page.getByTestId("comparison-run").click();
          await page.getByRole("heading", { name: "完成總覽" }).waitFor();
          await nav(tab);
          const link = page.locator(".comparison-chart-source:visible").getByRole("button", { name: "控制訊號 PU／PD · 待確認 3 筆" });
          await link.waitFor();
          assert.equal(new URL(page.url()).searchParams.get("comparisonTab"), tab === "Power Tree" ? "power" : "i2c");
          assert.ok(await page.evaluate(() => window.singleJobs.at(-1).label === "PaperBoard" && !window.singleJobs.at(-1).options.includes("railDomain")));
          if (phone) assert.ok((await link.boundingBox()).height >= 44);
          await link.click();
          await page.getByRole("region", { name: "控制訊號 PU／PD 審查" }).waitFor();
          assert.equal(new URL(page.url()).searchParams.get("comparisonTab"), "control");
          await nav(tab);
          await link.waitFor();
        }
        assert.equal(await page.locator("vite-error-overlay").count(), 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Chart screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});

test("input checklist uses the chosen files, names and desktop rules on desktop and phone", { timeout: 180000 }, async t => {
  const assets = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-input-ui-"));
  const folder = path.join(evidence, "Paper");
  const netlists = ["pstxnet", "pstxprt", "pstchip"];
  for (const sub of ["Main", "Spare"]) {
    await mkdir(path.join(folder, sub), { recursive: true });
    for (const role of netlists) await writeFile(path.join(folder, sub, role + ".dat"), sub + "-" + role);
  }
  const schematicBytes = Buffer.from(reviewSession().result.artifacts[0].bytes);
  for (const file of ["sch.pdf", "plain.pdf"]) await writeFile(path.join(folder, file), schematicBytes);
  for (const file of ["i2c_map_declared_z.csv", "i2c_map_declared_a.csv"]) await writeFile(path.join(folder, file), file);
  const why = "6 顆零件；另有 Paper/Spare (3 顆)，請確認要的是哪一組";
  const report = { selected: { ...Object.fromEntries(netlists.map(r => [r, "Paper/Main/" + r + ".dat"])), pdf: "Paper/sch.pdf", i2c_declared: "Paper/i2c_map_declared_a.csv" },
    reasons: { ...Object.fromEntries(netlists.map(r => [r, why])), pdf: "2 個 PDF 分不出哪個是線路圖", pdf_ask: "Paper/sch.pdf\nPaper/plain.pdf" }, bomParents: [] };
  const result = reviewSession().result;
  delete result.ctrlPull;
  result.hasSchematicPdfB = false;
  result.artifacts = [];
  result.inputIssues = [["WARN", "紙板沒有提供 DSN。"]];
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const phone = width === 390;
      const size = { width, height: phone ? 844 : 900 };
      const context = await browser.newContext({ viewport: size, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
      await context.addInitScript(plainFolderInput);
      const unexpected = [], errors = [], posts = [];
      let manifests = 0;
      try {
        await context.route("**/*", async route => {
          const url = new URL(route.request().url());
          if (url.origin === origin && url.pathname.startsWith("/api/autocheck/")) {
            const data = await new Response(route.request().postDataBuffer(), { headers: { "content-type": route.request().headers()["content-type"] } }).formData();
            const req = JSON.parse(data.get("request"));
            posts.push({ job: url.pathname.split("/").at(-1), files: await Promise.all((req.files ?? []).map(async f => [f.path, f.size, (await data.get(f.part).arrayBuffer()).byteLength])) });
            return route.fulfill({ json: report });
          }
          if (url.origin === origin && assets.has(url.pathname)) {
            if (url.pathname === "/comparison/engine/manifest.json") manifests++;
            return route.fulfill(assets.get(url.pathname));
          }
          unexpected.push(url.href);
          return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        page.on("pageerror", error => errors.push(error.message));
        // Only the runtime transport is simulated. Resolve input jobs in the order chosen by the test.
        await page.addInitScript(({ report, result }) => {
          window.jobs = [];
          window.Worker = class {
            postMessage(msg) {
              const { type, id, payload } = msg;
              const ok = data => this.onmessage({ data: { id, type: "result", result: data } });
              const fail = () => this.onmessage({ data: { id, type: "error", message: "假板選檔測試中斷。" } });
              window.jobs.push({ type, payload, done: (data = report) => ok(data), fail });
              if (type === "library") ok({ entries: [], errors: [], warnings: [], yaml: "devices: []" });
              if (type === "run") ok({ ...result, meta: { ...result.meta, a: { label: payload.aLabel, sources: [] }, b: { label: payload.bLabel, sources: [] } } });
            }
            terminate() {}
          };
        }, { report, result });
        await page.goto(origin + "/?workspace=comparison");
        await tools(page);
        await page.getByText("引擎 0.6.0 · 2026-12-29", { exact: true }).waitFor();
        await closeTools(page);
        assert.equal(manifests, 1);
        assert.equal(await page.evaluate(() => window.jobs.length), 0);
        const panel = s => page.locator('.comparison-input-panel[data-side="' + s + '"]');
        const row = (s, role) => panel(s).locator('[data-slot="' + role + '"]');
        const choose = async (button, file) => {
          const [picker] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);
          await picker.setFiles(file);
        };
        const jobCount = n => page.waitForFunction(n => window.jobs.filter(j => j.type === "classify").length >= n, n);
        const finish = (index, ok = true) => page.evaluate(([i, ok]) => {
          const job = window.jobs.filter(j => j.type === "classify")[i];
          if (ok) job.done(); else job.fail();
        }, [index, ok]);
        const run = page.getByTestId("comparison-run");
        await page.getByLabel("A 版名稱", { exact: true }).fill("");
        const bName = page.getByLabel("B 版名稱", { exact: true });
        await bName.fill("");
        assert.equal(await bName.getAttribute("maxlength"), "80");
        if (phone) await page.setViewportSize({ width, height: 500 });
        await bName.fill("A");
        await bName.press("Tab");
        assert.equal(await page.locator("#comparison-project").getAttribute("placeholder"), "A → A");
        await bName.fill("");
        if (phone) await page.setViewportSize(size);
        assert.equal(await page.locator("#comparison-project").getAttribute("placeholder"), "A → B");
        assert.equal(await run.isDisabled(), true);
        const pickFolder = s => choose(panel(s).getByRole("button", { name: "選擇資料夾" }), folder);
        // A company policy can block Chrome's folder dialog. The button then opens the folder input instead.
        await page.evaluate(() => { window.showDirectoryPicker = () => Promise.reject(new DOMException("blocked", "SecurityError")); });
        await pickFolder("A");
        await page.evaluate(() => { delete window.showDirectoryPicker; });
        await jobCount(1);
        await panel("A").getByText("正在依桌面版規則選檔…", { exact: true }).waitFor();
        const manual = row("A", "pstxprt").getByRole("combobox");
        await manual.click();
        await page.getByRole("option", { name: "Paper/Spare/pstxprt.dat" }).click();
        await finish(0);
        await panel("A").getByText(/目前選取的 netlist 來自不同資料夾/).waitFor();
        assert.match(await manual.getAttribute("title"), /Spare/);
        assert.equal(await row("A", "pstxnet").locator(".comparison-file-reason").getAttribute("title"), why);
        const meta = row("A", "pstxnet").locator(".comparison-file-meta");
        assert.match(await meta.innerText(), /^\d{4}-\d\d-\d\d \d\d:\d\d · \d+\.\d KB$/);
        const fileRow = row("A", "pstxnet");
        await fileRow.scrollIntoViewIfNeeded();
        const boxes = await fileRow.evaluate(el => [".comparison-file-role", ".comparison-file-evidence", ".comparison-file-meta", ".comparison-slot-actions"].map(s => {
          const r = el.querySelector(s).getBoundingClientRect(); return { y: r.y, bottom: r.bottom, width: r.width };
        }));
        assert.ok(phone ? boxes[1].y < boxes[0].bottom && boxes[0].y < boxes[1].bottom && boxes[2].y >= boxes[1].bottom : boxes[1].y < boxes[3].bottom && boxes[3].y < boxes[1].bottom);
        assert.ok(boxes[2].width > 90);
        const sourcePath = fileRow.locator(".comparison-source-path");
        assert.equal(await sourcePath.innerText(), "Paper/Main/pstxnet.dat");
        assert.ok(await sourcePath.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await page.screenshot({ path: path.join(evidence, width + "-checklist.png") });
        await pickFolder("B");
        await jobCount(2);
        await finish(1);
        await panel("B").getByText(/目前取零件數最多的那組/).waitFor();
        const pdfWarning = panel("B").getByText(/2 份 PDF 都可能是線路圖.*Paper\/sch.pdf/);
        await pdfWarning.waitFor();
        await row("B", "pdf").getByRole("combobox").click();
        await page.getByRole("option", { name: "不使用", exact: true }).click();
        await pdfWarning.waitFor({ state: "hidden" });
        await choose(row("B", "pstchip").getByRole("button", { name: /更換/ }), { name: "paper_pstchip.dat", mimeType: "text/plain", buffer: Buffer.from("manual chip") });
        await jobCount(3);
        await page.evaluate(() => { const job = window.jobs.filter(j => j.type === "classify")[2]; job.done({ selected: Object.fromEntries(["pstxnet", "pstxprt", "pstchip"].map(role => [role, "Paper/Spare/" + role + ".dat"])), reasons: {}, bomParents: [] }); });
        await choose(page.getByTitle("I²C Block Diagram 對照 CSV", { exact: true }),
          { name: "specified.csv", mimeType: "text/csv", buffer: Buffer.from("manual declared") });
        await choose(page.getByTitle("自訂 Power 庫 YAML", { exact: true }),
          { name: "power.yaml", mimeType: "text/plain", buffer: Buffer.from("loads: []") });
        await bName.fill("A");
        assert.ok(await run.isDisabled());
        await page.getByText(/網站會用版本名稱分辨儲存的比對結果/).waitFor();
        await bName.fill("");
        await run.click();
        const confirmation = page.getByRole("dialog");
        assert.deepEqual(await confirmation.locator("li").allTextContents(), ["A · Paper/Main/pstxnet.dat", "A · Paper/Spare/pstxprt.dat", "A · Paper/Main/pstchip.dat"]);
        assert.equal(await page.evaluate(() => window.jobs.filter(j => j.type === "run").length), 0);
        await confirmation.getByRole("button", { name: "返回選檔" }).click();
        await run.click();
        await confirmation.getByRole("button", { name: "確認來源並開始" }).click();
        await page.getByText("B 資料夾沒有線路圖 PDF，這次沒有產生框選標註檔。把 OrCAD 匯出的 PDF 放進 B 資料夾再跑即可。").waitFor();
        assert.equal(await page.evaluate(() => new TextDecoder().decode(window.jobs.find(j => j.type === "run").payload.options.powerLibrary.bytes)), "loads: []");
        const sent = await page.evaluate(() => {
          const p = window.jobs.find(j => j.type === "run").payload;
          const source = (files, token) => new TextDecoder().decode(files.find(f => f.path.includes(token)).bytes);
          return [p.aLabel, p.bLabel, source(p.a, "pstxnet"), source(p.a, "pstxprt"), source(p.b, "pstchip"), new TextDecoder().decode(p.options.i2cDeclared.bytes), p.b.some(f => /\.pdf$|declared/.test(f.path))];
        });
        assert.deepEqual(sent, ["A", "B", "Main-pstxnet", "Spare-pstxprt", "manual chip", "manual declared", false]);
        assert.match(await page.locator(".ac-picker").innerText(), /A → B/);
        const issues = page.locator(".comparison-input-issues");
        assert.equal(await issues.getAttribute("open"), "");
        await issues.locator("summary").click();
        assert.equal(await issues.getAttribute("open"), null);
        await issues.locator("summary").click();
        await go(page, "審查追蹤");
        assert.equal(await page.getByRole("region", { name: "審查追蹤" }).getByText(/要看最新的結果/).count(), 0);
        const reviewing = page.getByRole("combobox", { name: "審查項目" });
        await reviewing.waitFor();
        const remembered = await reviewing.inputValue();
        await page.locator("#side-reply-note").fill("重新比對前留下的處置說明");
        await page.getByRole("button", { name: "儲存回覆", exact: true }).click();
        await page.getByText(/已儲存 1 格/).waitFor();
        await go(page, "比對檢查");
        await page.getByRole("button", { name: "更換來源" }).click();
        await run.click();
        await page.getByRole("button", { name: "確認來源並開始" }).click();
        await page.waitForFunction(() => window.jobs.filter(j => j.type === "run").length === 2 && !document.querySelector(".comparison-progress"));
        await page.getByRole("heading", { name: "完成總覽" }).waitFor();
        await go(page, "審查追蹤");
        assert.equal(await page.locator("#side-reply-note").inputValue(), "重新比對前留下的處置說明");
        const reopened = await context.newPage();
        await reopened.goto(page.url());
        await inList(reopened, phone, async () => {
          await reopened.locator(".ac-previous summary").click();
          await reopened.getByText(/這是 .* 的結果。要看最新的結果/).waitFor();
        });
        assert.equal(await reopened.getByRole("combobox", { name: "審查項目" }).inputValue(), remembered);
        assert.equal(await reopened.locator("#side-reply-note").inputValue(), "重新比對前留下的處置說明");
        await reopened.getByRole("button", { name: "批次填寫" }).click();
        await reopened.locator(".comparison-history summary").click();
        assert.equal(await reopened.locator(".comparison-history tbody tr").count(), 1);
        await reopened.close();
        await newRun(page);
        await page.locator(".comparison-datasheets-run summary").first().click();
        await page.getByRole("button", { name: "前往位址庫", exact: true }).click();
        await page.locator(".comparison-library-candidates").waitFor();
        await go(page, "比對檢查");

        // The first response arrives after the whole side has been replaced. The second job fails.
        await pickFolder("A");
        await jobCount(4);
        await panel("A").getByRole("button", { name: "清除 A 版已選的檔案" }).click();
        await choose(panel("A").getByRole("button", { name: "加入檔案" }), { name: "i2c_map_declared_only.csv", mimeType: "text/csv", buffer: Buffer.from("paper") });
        await jobCount(5);
        await finish(3);
        await finish(4, false);
        await panel("A").getByText(/自動選檔失敗.*假板選檔測試中斷/).waitFor();
        assert.ok(await run.isDisabled());
        assert.ok(await panel("A").getByRole("button", { name: "依桌面版規則自動選檔" }).isEnabled());
        assert.match(await row("A", "i2c_declared").innerText(), /i2c_map_declared_only.csv/);
        assert.doesNotMatch(await panel("A").innerText(), /份用不到|請確認要的是哪一組/);
        await row("A", "i2c_declared").getByRole("button", { name: /移除/ }).click();
        assert.equal(await panel("A").getAttribute("data-has-files"), "false", "removing the last loose file clears the inventory");

        await page.evaluate(() => localStorage.setItem("comparison.engine.v1", JSON.stringify({ mode: "server", url: location.origin, token: "" })));
        await page.reload();
        await newRun(page);
        await pickFolder("A");
        const classify = panel("A").getByRole("button", { name: "依桌面版規則自動選檔" });
        await classify.waitFor();
        assert.match(await classify.getAttribute("title"), /這一邊的候選檔.*設定的伺服器/);
        assert.deepEqual(posts, []);
        await classify.click();
        await panel("A").getByText(/目前取零件數最多的那組/).waitFor();
        assert.deepEqual(posts.map(p => p.job), ["classify"]);
        assert.ok(posts[0].files.every(([name, original, bytes]) => original > 0 && bytes === (name.endsWith("/pstxprt.dat") || name.endsWith(".pdf") ? original : 0)));
        await pickFolder("B");
        await page.getByLabel("A 版名稱", { exact: true }).fill("");
        await page.getByLabel("B 版名稱", { exact: true }).fill("");
        await page.getByRole("button", { name: "單板檢查", exact: true }).click();
        const reuse = side => page.getByRole("button", { name: new RegExp("^沿用 " + side) }).click();
        await reuse("A");
        const single = panel("B");
        const singleLabel = page.getByLabel("單板版本名稱", { exact: true });
        assert.equal(await singleLabel.inputValue(), "A");
        assert.equal(await page.locator("#comparison-project").getAttribute("placeholder"), "A");
        const reply = page.waitForResponse(response => response.url().endsWith("/api/autocheck/classify"));
        await single.getByRole("button", { name: "依桌面版規則自動選檔" }).click();
        await reply;
        await single.getByText("正在依桌面版規則選檔…", { exact: true }).waitFor({ state: "hidden" });
        assert.equal(posts.length, 2);
        await reuse("B");
        assert.equal(await singleLabel.inputValue(), "B");
        await reuse("A");
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await single.getByText("正在依桌面版規則選檔…", { exact: true }).waitFor({ state: "hidden" });
        assert.equal(posts.length, 2, "returning to the very same File objects still needs a new server click");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});

test("finding drilldown, old sessions, PDF positioning and durable per-key replies work on both layouts", { timeout: 180000 }, async t => {
  const assets = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-finding-ui-"));
  const paper = wordedFindingSession();
  paper.result.rows[0].wording.detail = "new super-net";
  const workbook = note => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["追蹤 Key", "備註"], ["pin-two", note]]), "追蹤表");
    return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
  };
  const original = workbook(""), answered = workbook("子項回覆");
  const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  paper.result.artifacts.push({ key: "xlsx", name: "AutoCheck_tracker_A1_vs_B1.xlsx", mime, bytes: Uint8Array.from(original).buffer });
  const other = findingSession();
  other.projectName = "第二張假板";
  other.id = JSON.stringify([other.projectName, "A1", "B1"]);
  other.result.meta.generated = "2026-12-02 08:02:01";
  other.result.findings = Array.from({ length: 51 }, (_, i) => ({ ...other.result.findings[0], id: "OTHER-" + (i + 1), title: "測試發現 " + (i + 1) }));
  // The two bridge runtimes test formula preservation separately. The UI transport checks the actual saved input.
  assets.set("/comparison/autocheck.worker.js", { contentType: "text/javascript", body: `
    self.onmessage = ({ data: { id, type, payload } }) => {
      const valid = type === "tracker" && payload.replies["pin-two"]?.note === "子項回覆"
        && payload.replies.root?.note === "保留原備註" && payload.template.byteLength === ${original.length};
      self.postMessage(valid ? { id, type: "result", result: { key: "xlsx", name: "AutoCheck_tracker_A1_vs_B1_回覆_20261203.xlsx",
        mime: ${JSON.stringify(mime)}, bytes: Uint8Array.from(${JSON.stringify([...answered])}).buffer } } : { id, type: "error", message: "測試追蹤表收到錯誤的回覆。" });
    };
  ` });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const phone = width === 390, height = phone ? 844 : 900;
      const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
      await context.addInitScript(plainFolderInput);
      const unexpected = [], errors = [];
      try {
        await context.route("**/*", route => {
          const url = new URL(route.request().url()), file = url.origin === origin && assets.get(url.pathname);
          if (file) return route.fulfill(file);
          unexpected.push(url.pathname);
          return route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
        const nav = name => go(page, name);
        const button = name => page.getByRole("button", { name, exact: true });
        const chips = page.locator(".comparison-filter-chips:visible");
        const picker = page.getByRole("combobox", { name: "審查項目" });
        const sessionPicker = page.locator(".ac-picker");
        const assertMenu = async () => {
          await sessionPicker.click();
          assert.deepEqual(await page.locator(".ac-run-list button span").allTextContents(), ["第二張假板 · A1 → B1 · 2026-12-02 08:02", "TEST · A1 → B1 · 2026-12-01 13:45"]);
          await page.locator(".ac-run-list button").filter({ hasText: "TEST" }).click();
        };
        await page.goto(origin + "/?workspace=comparison&module=comparison");
        await importSession(page, paper);
        await importSession(page, other);
        await page.getByText(/這份結果由舊版引擎產生/).waitFor();
        await button("下一頁結果").click();
        await page.getByText("測試發現 51", { exact: true }).waitFor();
        await button("上一頁結果").click();
        await page.getByText("測試發現 1", { exact: true }).waitFor();
        await assertMenu();
        const query = page.getByRole("textbox", { name: "搜尋比對結果" });
        const searchPage = await context.newPage();
        try {
          searchPage.setDefaultTimeout(10000);
          await searchPage.goto(origin + "/?workspace=comparison&module=comparison&comparisonTab=review&compareRun=" + runToken(paper.id));
          // These three result sets match the desktop review filters before parent expansion.
          const searchCases = [["new super-net", []], ["保留原備註", []], ["拆開兩條誤接的測試線", ["outside"]]];
          const searchBox = searchPage.getByRole("textbox", { name: "搜尋比對結果" });
          const sideKeys = searchPage.getByRole("combobox", { name: "審查項目" }).locator("option");
          const batchKeys = searchPage.locator(".comparison-batch-table tbody tr:has(input) td:last-child");
          for (const mode of ["並排瀏覽", "批次填寫"]) {
            await searchPage.getByRole("button", { name: mode, exact: true }).click();
            const hits = [];
            for (const [search, expected] of searchCases) {
              await inList(searchPage, phone && mode === "並排瀏覽", () => searchBox.fill(search));
              const keys = mode === "並排瀏覽" ? await sideKeys.evaluateAll(items => items.map(item => item.value)) : await batchKeys.allTextContents();
              assert.deepEqual(keys, expected, `${width} ${mode}: ${search}`);
              hits.push(keys.length);
            }
            t.diagnostic(`${width} ${mode} search hits: ${hits.join(", ")}`);
          }
        } finally { await searchPage.close(); }
        const results = page.getByRole("region", { name: "檢查結果" });
        const findingButtons = results.locator(".comparison-finding-title, .mobile-record-card__head--button");
        const ids = ["拆開兩條誤接的測試線", "確認假板接腳的接法"];
        assert.deepEqual(await findingButtons.evaluateAll(items => items.map(item => item.querySelector(".mobile-record-card__title")?.textContent ?? item.textContent)), ids);
        await page.getByText(/沒有可用的中文字型（內嵌字型與後備字型都無法使用），PDF 報告與標註索引的說明改用工具原文，其中的中文字會顯示成「\?」/).waitFor();
        await results.getByText("U1, U2, U3, U4, U5, U6, U7, U8 等 10 顆", { exact: true }).waitFor();
        if (phone) {
          await button("表格").click();
          assert.deepEqual(await results.locator("thead th").allTextContents(), ["標籤", "嚴重度", "狀態", "頁", "說明", "RefDes", "規則"]);
          await button("卡片").click();
        }
        await page.getByRole("combobox", { name: "類別", exact: true }).click();
        await page.getByRole("option", { name: "連線差異", exact: true }).click();
        await chips.getByRole("button", { name: "清除類別條件" }).click();
        await page.getByRole("combobox", { name: "線路圖頁碼", exact: true }).click();
        await page.getByRole("option", { name: "第 7 頁", exact: true }).click();
        await chips.getByRole("button", { name: "清除頁碼條件" }).click();
        await button("檢查規則").click();
        await page.getByLabel("接腳孤立 · PIN_ISOLATED", { exact: true }).check();
        await page.keyboard.press("Escape");
        await chips.getByRole("button", { name: "清除規則條件：接腳孤立" }).click();
        const errorPill = button("ERROR 錯誤 (1)"), warnPill = button("WARN 警告 (1)"), infoPill = button("INFO 提示 (1)");
        const newPill = button("新增 NEW (1)"), changePill = button("改版差異 CHANGE (1)"), oldPill = button("舊版就有 EXISTING (1)");
        assert.equal(await errorPill.getAttribute("aria-pressed"), "true");
        assert.equal(await infoPill.getAttribute("aria-pressed"), "false");
        await infoPill.click();
        await oldPill.click();
        await results.getByText("記錄假板既有元件", { exact: true }).waitFor();
        await oldPill.click();
        await infoPill.click();
        if (phone) {
          await query.focus();
          await page.setViewportSize({ width, height: 500 });
        }
        await query.fill("U10");
        assert.equal(await findingButtons.count(), 1);
        await chips.getByRole("button", { name: "清除搜尋條件" }).click();
        if (phone) await page.setViewportSize({ width, height });
        await newPill.click();
        await changePill.click();
        assert.equal(new URL(page.url()).searchParams.get("compareStatus"), "none");
        await page.reload();
        assert.equal(await findingButtons.count(), 0);
        await results.getByText("目前篩選條件沒有符合的比對結果", { exact: true }).waitFor();
        await results.getByText("目前的篩選沒有結果。全部共 3 筆：錯誤 1、警告 1、提示 1；新增 1、改版差異 1、舊版就有 1。請點上面的按鈕把它們加進來。", { exact: true }).waitFor();
        assert.equal(await results.locator("th").count(), 7);
        await chips.getByRole("button", { name: "清除狀態條件：未選取任何狀態" }).click();
        await errorPill.click();
        await warnPill.click();
        assert.equal(new URL(page.url()).searchParams.get("compareSeverity"), "none");
        await page.reload();
        await results.getByText("目前篩選條件沒有符合的比對結果", { exact: true }).waitFor();
        assert.equal(await findingButtons.count(), 0);
        await chips.getByRole("button", { name: "清除嚴重度條件：未選取任何嚴重度" }).click();
        await infoPill.click();
        await chips.getByRole("button", { name: "清除嚴重度條件：ERROR 錯誤" }).click();
        await findingButtons.first().click();
        const details = results.getByRole("region", { name: "檢查結果細節" });
        const groupButton = details.getByRole("button", { name: "審查", exact: true });
        await details.getByText("查閱假板接腳的實際用途。", { exact: true }).waitFor();
        await details.getByText("工具原文", { exact: true }).click();
        await details.getByText("ID F-1 · 規則 PIN_ISOLATED", { exact: true }).waitFor();
        await details.getByText("請核對測試板的接腳", { exact: true }).waitFor();
        await details.getByText("工具原文", { exact: true }).click();
        assert.ok((await groupButton.boundingBox()).height >= (phone ? 44 : 32));
        await page.locator(".comparison-multi-filter").waitFor({ state: "hidden" });
        await groupButton.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(evidence, width + "-findings.png") });
        await groupButton.click();
        const verify = async () => {
          await picker.waitFor();
          assert.deepEqual(await picker.locator("option").evaluateAll(items => items.map(i => i.value)), ["outside", "root", "pin-two", "cross"]);
          assert.equal(await picker.inputValue(), "pin-two");
          // The link carries a code of the saved result, never its name or version labels.
          assert.equal(new URL(page.url()).searchParams.get("compareRun"), runToken(paper.id));
          assert.ok(!page.url().includes(encodeURIComponent(paper.projectName)));
          await inList(page, phone, async () => assert.match(await chips.innerText(), /發現：F-1/));
          if (phone) await tools(page);
          const counts = page.locator(phone ? ".ac-tools .ac-counts" : ".ac-bar .ac-counts");
          assert.match(await counts.textContent(), /待審 2已填 1未填 1/);
          assert.match(await counts.getAttribute("title"), /不含同根因子項.*子項仍需個別填寫/);
          if (phone) await closeTools(page);
        };
        await verify();
        const inspector = page.getByRole("region", { name: "目前審查項目" });
        await inspector.getByRole("heading", { name: "【請確認】確認假板接腳的接法" }).waitFor();
        await inspector.getByText("工具原文", { exact: true }).click();
        await inspector.getByText("請核對測試板的接腳 pin-two", { exact: true }).waitFor();
        await inspector.getByText("工具原文", { exact: true }).click();
        await button("結果清單").click();
        const list = phone ? page.getByTestId("comparison-result-cards") : page.locator('[data-view="tracking"]');
        await list.getByText("工具原文", { exact: true }).first().click();
        await list.getByText("兩條測試線相連 outside", { exact: true }).waitFor();
        await list.getByText("工具原文", { exact: true }).first().click();
        await button("並排瀏覽").click();
        await page.goBack();
        await results.waitFor();
        await page.goForward();
        await verify();
        await page.reload();
        await verify();
        await inList(page, phone, async () => {
          await page.locator(".ac-previous summary").click();
          await page.getByText(/這是 2026-12-01 13:45 的結果/).waitFor();
          await page.locator(".ac-previous summary").click();
        });
        if (!phone) assert.equal(await page.locator(".comparison-review-settings").getByLabel("線路圖高度").inputValue(), "205");
        const sideA = page.locator(".comparison-pdf-pane[data-side=a]");
        if (phone) await button("A · A1").click();
        await sideA.getByText(/未定位到 PDF 頁面。.*這一側尚未定位到任何頁面。/).waitFor();
        assert.equal(await sideA.locator("canvas").count(), 0);
        await page.getByText("定位與追蹤資料", { exact: true }).click();
        assert.match(await page.locator(".comparison-review-info").innerText(), /#3 · 目前範圍 4 筆 · WARN · 接腳孤立 · U1 · 頁 A - · 頁 B 3 · 新增問題 · pin-two · A 版：未定位到 PDF 頁面。 · B 版：只定位到這一頁，圖上沒有框。/);
        await page.getByText("定位與追蹤資料", { exact: true }).click();
        await button("批次填寫").click();
        const history = page.locator(".comparison-history");
        await history.locator("summary").click();
        await history.getByText("還沒有修改紀錄", { exact: true }).waitFor();
        await history.locator("summary").click();
        await button("並排瀏覽").click();
        await button("查看根因 #2").click();
        await sideA.getByRole("img", { name: /第 2 頁（已顯示）/ }).waitFor();
        if (!phone) assert.ok(await sideA.locator(".comparison-pdf-scroll").evaluate(el => el.getBoundingClientRect().height >= 300));
        const kids = page.locator(".comparison-review-children");
        await kids.locator("summary").click();
        await kids.getByRole("button", { name: "看 #3" }).click();
        await sideA.getByText(/未定位到 PDF 頁面。.*保留上次顯示的圖面。/).waitFor();
        assert.equal(await sideA.getByRole("img", { name: /第 2 頁（已顯示）/ }).count(), 1);
        if (phone) await button("B · B1").click();
        const compose = page.locator(".comparison-review-compose");
        await compose.getByLabel("備註").fill("子項回覆");
        if (phone) await page.setViewportSize({ width, height: 500 });
        await compose.getByLabel("負責人").fill("覆核組");
        await compose.getByLabel("負責人").press("Tab");
        await page.evaluate(() => {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(record, ...args) {
            if (this.name === "sessions" && record.replies?.["pin-two"]?.note === "子項回覆") {
              IDBObjectStore.prototype.put = put;
              throw new Error("測試磁碟暫時無法寫入");
            }
            return put.call(this, record, ...args);
          };
        });
        await button("儲存並下一筆").click();
        await compose.getByText(/測試磁碟暫時無法寫入/).waitFor();
        assert.equal(await picker.inputValue(), "pin-two");
        await nav("比對檢查");
        await findingButtons.filter({ hasText: ids[1] }).click();
        await groupButton.click();
        assert.equal(await compose.getByLabel("備註").inputValue(), "子項回覆");
        await button("儲存並下一筆").click();
        await compose.getByText(/已儲存 2 格（\d\d:\d\d:\d\d）/).waitFor();
        assert.equal(await picker.inputValue(), "cross");
        await compose.getByLabel("預計版次").fill("B3");
        await button("儲存並下一筆").click();
        await compose.getByText(/已儲存 1 格/).waitFor();
        assert.equal(await picker.inputValue(), "cross");
        await button("儲存並下一筆").click();
        await compose.getByText(/填寫日期/).waitFor();
        if (phone) await page.setViewportSize({ width, height });
        await button("批次填寫").click();
        const batch = page.locator(".comparison-batch-table");
        assert.deepEqual(await batch.locator("th").allTextContents(), ["項次", "嚴重度", "規則", "父項", "頁", "RefDes", "說明（工具）", "看圖", "處置", "負責人", "預計版次", "備註", "填寫日期", "Net", "狀態", "細節（工具）", "追蹤 Key"]);
        const rawBatch = batch.getByText("工具原文", { exact: true }).first();
        await rawBatch.click();
        await batch.getByText("兩條測試線相連 outside", { exact: true }).waitFor();
        await rawBatch.click();
        await batch.getByText(/含 \d+ 筆摺起的子項/).first().waitFor();
        await page.getByLabel("摺疊同根因子項", { exact: true }).uncheck();
        await query.fill("保留原備註");
        assert.equal(await batch.getByLabel("#2 備註").count(), 0);
        await button("並排瀏覽").click();
        await inList(page, phone, async () => assert.equal(await query.inputValue(), ""));
        await button("批次填寫").click();
        assert.equal(await query.inputValue(), "保留原備註");
        await chips.getByRole("button", { name: "清除搜尋條件" }).click();
        const peer = await context.newPage();
        const peerUrl = new URL(page.url());
        peerUrl.searchParams.delete("compareGroup");
        peerUrl.searchParams.delete("compareReviewMode");
        peerUrl.searchParams.set("compareKey", "root");
        await peer.goto(peerUrl.href);
        const peerCompose = peer.locator(".comparison-review-compose");
        await peerCompose.getByLabel("預計版次").fill("B4");
        await batch.getByLabel("#2 處置", { exact: true }).selectOption("待討論");
        await history.locator("summary").click();
        await history.getByRole("cell", { name: "待討論", exact: true }).waitFor();
        await batch.getByLabel("#2 負責人").fill("設計組");
        await batch.getByLabel("#2 負責人").press("Tab");
        await history.getByRole("cell", { name: "設計組", exact: true }).waitFor();
        await peerCompose.getByRole("button", { name: "儲存回覆", exact: true }).click();
        const conflict = peer.getByRole("dialog", { name: "其他分頁改過這一筆" });
        await conflict.getByText("預計版次 B4").waitFor();
        await conflict.getByText("預計版次 B2").waitFor();
        await conflict.getByRole("button", { name: "用我打的覆蓋" }).click();
        await peerCompose.getByText(/已儲存 1 格/).waitFor();
        await peer.close();
        await history.getByRole("cell", { name: "設計組", exact: true }).waitFor();
        assert.equal(await batch.getByLabel("#2 備註").inputValue(), "保留原備註");
        assert.equal(await batch.getByLabel("#3 備註").inputValue(), "子項回覆");
        await batch.getByLabel("#3 備註", { exact: true }).locator("xpath=ancestor::tr").getByRole("button", { name: "看圖" }).click();
        assert.equal(await picker.inputValue(), "pin-two");
        await inList(page, phone, () => chips.getByRole("button", { name: "清除追蹤 Key條件" }).click());
        assert.equal(new URL(page.url()).searchParams.has("compareGroup"), false);
        await inList(page, phone, async () => {
          await page.getByRole("combobox", { name: "處置篩選" }).click();
          await page.getByRole("option", { name: "已填", exact: true }).click();
        });
        assert.equal(await picker.inputValue(), "root");
        await inList(page, phone, async () => {
          await chips.getByRole("button", { name: "清除處置條件" }).click();
          await page.getByRole("combobox", { name: "負責人", exact: true }).click();
          await page.getByRole("option", { name: "設計組", exact: true }).click();
        });
        assert.equal(await picker.inputValue(), "root");
        await inList(page, phone, async () => {
          await chips.getByRole("button", { name: "清除負責人條件" }).click();
          await query.fill("outside");
        });
        if (phone) await button("工具").click();
        assert.ok(await button("回上次審到").isDisabled());
        await inList(page, phone, () => chips.getByRole("button", { name: "全部清除" }).click());
        await button("回上次審到").click();
        assert.equal(await picker.inputValue(), "pin-two");
        await page.getByText("定位與追蹤資料", { exact: true }).click(); await page.locator(".comparison-review-info").scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(evidence, width + "-review.png") });
        await page.reload();
        await picker.waitFor();
        assert.equal(await picker.inputValue(), "pin-two");
        assert.equal(await compose.getByLabel("備註").inputValue(), "子項回覆");
        await assertMenu();
        await button("批次填寫").click();
        assert.ok(await batch.locator("..").evaluate(el => el.scrollWidth > el.clientWidth));
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const download = async (control, name, expected) => {
          const ready = page.waitForEvent("download");
          await control.click();
          const file = await ready;
          assert.equal(file.suggestedFilename(), name);
          const bytes = await readFile(await file.path());
          if (expected) assert.deepEqual(bytes, expected);
          return bytes;
        };
        await nav("比對檢查");
        await download(button("下載原始檔"), "AutoCheck_tracker_A1_vs_B1.xlsx", original);
        await download(button("下載含回覆"), "AutoCheck_tracker_A1_vs_B1_回覆_20261203.xlsx", answered);
        await nav("控制訊號");
        await download(button("下載 Excel 追蹤表"), "AutoCheck_tracker_A1_vs_B1_回覆_20261203.xlsx", answered);
        await button("匯出").click();
        const backup = await download(button("匯出備份"), "TEST_A1_vs_B1.autocheck.zip");
        const restored = await importBackup(new File([backup], "paper.autocheck.zip"));
        assert.deepEqual(Buffer.from(restored.result.artifacts.find(a => a.key === "xlsx").bytes), original);
        const changes = restored.history.map(c => [c.key, c.field, c.old, c.value]);
        assert.deepEqual(changes.slice(0, 4), [["pin-two", "owner", "", "覆核組"], ["pin-two", "note", "", "子項回覆"], ["cross", "target_rev", "", "B3"], ["root", "disp", "修改", "待討論"]]);
        assert.deepEqual(changes.slice(4).sort(), [["root", "owner", "測試組", "設計組"], ["root", "target_rev", "B2", "B4"]]);
        assert.deepEqual([restored.replies.root.owner, restored.replies.root.target_rev, restored.replies.root.disp], ["設計組", "B4", "待討論"]);
        assert.equal(restored.replies.root.note, "保留原備註");
        assert.equal(restored.replies["pin-two"].note, "子項回覆");
        assert.equal(restored.replies.outside, undefined);
        await page.evaluate(() => {
          const open = IDBFactory.prototype.open;
          IDBFactory.prototype.open = function() {
            IDBFactory.prototype.open = open;
            throw new Error("模擬本機儲存暫停讀取");
          };
        });
        await button("匯出").click();
        const memoryBackup = await download(button("匯出備份"), "TEST_A1_vs_B1.autocheck.zip");
        if (phone) await page.keyboard.press("Escape");
        await page.getByText(/已匯出目前畫面載入的比對結果/).waitFor();
        const openCopy = await importBackup(new File([memoryBackup], "open-copy.autocheck.zip"));
        assert.deepEqual(openCopy.replies, restored.replies);
        assert.deepEqual(openCopy.history, restored.history);
        assert.deepEqual(Buffer.from(openCopy.result.artifacts.find(a => a.key === "xlsx").bytes), original);
        const missingRun = new URL(page.url());
        missingRun.searchParams.set("comparisonTab", "review");
        missingRun.searchParams.set("compareGroup", "F-1");
        missingRun.searchParams.set("compareRun", "missing-paper-board");
        await page.goto(missingRun.href);
        await page.getByRole("alert").getByText(/找不到連結中的比對/).waitFor();
        assert.equal(await picker.count(), 0);
        assert.equal(await page.locator("vite-error-overlay").count(), 0);
        assert.deepEqual(errors, []);
        assert.deepEqual(unexpected, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Finding and review screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});

const SOURCE_PATH_REMINDER = "這份結果是舊版產生的，裡面記錄了當時的來源資料夾路徑，備份會原樣保留；要交給別人之前，請用同樣的檔案重新比對一次再匯出，新產生的結果不含資料夾路徑。";

test("匯出備份 reminds about recorded source folders of an older result and never blocks or changes the backup (2026-12-04)", { timeout: 120000 }, async t => {
  const assets = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-backup-paths-ui-"));
  // Made-up folders: an older result that recorded where its inputs were read from, and a new one that did not.
  const legacy = findingSession();
  legacy.projectName = "舊版假板";
  legacy.id = JSON.stringify([legacy.projectName, "A1", "B1"]);
  legacy.result.meta.a.sources = [{ role: "pstxnet", path: String.raw`X:\qa-run\Rev (B)\pstxnet.dat`, sha256: "0" }];
  legacy.result.warnings = [...legacy.result.warnings, "Check /QA_BLOCK/CARD_RST_03"];
  const fresh = findingSession();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const phone = width === 390, height = phone ? 844 : 900;
      const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: "block", acceptDownloads: true });
      await context.addInitScript(plainFolderInput);
      const errors = [];
      try {
        await context.route("**/*", route => {
          const url = new URL(route.request().url()), file = url.origin === origin && assets.get(url.pathname);
          return file ? route.fulfill(file) : route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(origin + "/?workspace=comparison&module=comparison");
        const notice = page.locator(".comparison-notice");
        const sheetNote = page.getByTestId("comparison-backup-paths-note");
        const inView = box => box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width + 0.5 && box.y + box.height <= height + 0.5;
        const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        const exportOnce = async (item, expectReminder) => {
          await importSession(page, item);
          const exportButton = page.getByRole("button", { name: "匯出備份", exact: true });
          await page.getByRole("button", { name: "匯出", exact: true }).click();
          if (phone) {
            assert.equal(await page.getByRole("button", { name: "匯入備份" }).count(), 0);
            await exportButton.waitFor();
            if (expectReminder) {
              await sheetNote.waitFor();
              assert.equal(await sheetNote.innerText(), SOURCE_PATH_REMINDER);
              await sheetNote.scrollIntoViewIfNeeded();
              const note = await sheetNote.boundingBox();
              assert.ok(inView(note), `the reminder fits the ${width} sheet`);
              for (const name of ["匯出備份"]) {
                const control = page.getByRole("button", { name, exact: true });
                assert.ok(!overlaps(note, await control.boundingBox()), `the reminder leaves ${name} uncovered`);
              }
              await page.screenshot({ path: path.join(evidence, `${width}-sheet.png`) });
            } else assert.equal(await sheetNote.count(), 0);
          }
          await exportButton.scrollIntoViewIfNeeded();
          const hit = await exportButton.evaluate(button => {
            const rect = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
          });
          assert.ok(hit, "nothing covers 匯出備份");
          const ready = page.waitForEvent("download");
          await exportButton.click();
          const file = await ready;
          const restored = await importBackup(new File([await readFile(await file.path())], "backup.autocheck.zip"));
          assert.deepEqual(restored.result.meta.a.sources, item.result.meta.a.sources, "the backup keeps the sources as stored");
          assert.deepEqual(restored.result.warnings, item.result.warnings);
          await exportButton.waitFor({ state: "hidden" });
          await notice.getByText(/備份已匯出/).waitFor();
          const text = await notice.innerText();
          if (expectReminder) {
            assert.ok(text.includes(SOURCE_PATH_REMINDER), text);
            await notice.scrollIntoViewIfNeeded();
            assert.ok(inView(await notice.boundingBox()), `the reminder is visible at ${width}`);
            await page.screenshot({ path: path.join(evidence, `${width}-notice.png`) });
          } else assert.ok(!text.includes("來源資料夾路徑"), text);
          return text;
        };
        const legacyText = await exportOnce(legacy, true);
        const freshText = await exportOnce(fresh, false);
        t.diagnostic(`${width}: older result → ${legacyText.length} characters with the reminder; new result → "${freshText}"`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Reminder screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});

const runLibraryFixture = promisify(execFile);
async function libraryJob(request) {
  const job = runLibraryFixture(process.env.AUTOCHECK_PYTHON || "python", ["tests/comparison/fixtures/library_datasheets.py"], {
    encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" },
  });
  job.child.stdin.end(JSON.stringify(request));
  const { stdout } = await job;
  return JSON.parse(stdout);
}

test("shared datasheets and manual signoff with the native bridge in offline Chrome", { timeout: 480000 }, async t => {
  const assets = await buildFixture();
  for (const name of ["revision-folders.svg", "netlist-files.svg"]) {
    assets.set("/comparison/guides/" + name, { contentType: "image/svg+xml", body: await readFile("public/comparison/guides/" + name) });
  }
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-library-ui-"));
  const sheets = await libraryJob("fixtures");
  const scopeFolder = path.join(evidence, "scope");
  await mkdir(path.join(scopeFolder, "nested"), { recursive: true });
  await writeFile(path.join(scopeFolder, "root.pdf"), Buffer.from(sheets["ZZ9000GF.pdf"], "base64"));
  await writeFile(path.join(scopeFolder, "nested", "ignored.pdf"), Buffer.from(sheets["tmp9999.PDF"], "base64"));
  const folder = path.join(evidence, "sheets");
  await mkdir(path.join(folder, "nested"), { recursive: true });
  await writeFile(path.join(folder, "nested", "AA1000.pdf"), Buffer.from(Object.values(sheets)[0], "base64"));
  for (const [name, bytes] of Object.entries(sheets)) {
    const file = path.join(folder, name);
    await writeFile(file, Buffer.from(bytes, "base64"));
    await utimes(file, new Date("2026-01-02T03:04:05Z"), new Date("2026-01-02T03:04:05Z"));
  }
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const [width, mode] of [[1440, "browser"], [390, "server"]]) await t.test(mode, async () => {
      const mobile = width === 390;
      const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 },
        isMobile: mobile, hasTouch: mobile, timezoneId: "Asia/Taipei", serviceWorkers: "block" });
      await context.addInitScript(plainFolderInput);
      const errors = [], unexpected = [], requests = [];
      let failNextLibraryRead = false;
      const invoke = (type, payload, parts = {}) => {
        requests.push({ type, payload });
        if (type === "library" && failNextLibraryRead) {
          failNextLibraryRead = false;
          return libraryJob({ type, payload: { yaml: "devices: [" }, parts });
        }
        return libraryJob({ type, payload, parts });
      };
      const host = "engine.test:8042";
      try {
        await context.route("**/*", async route => {
          const url = new URL(route.request().url());
          const asset = url.origin === origin && assets.get(url.pathname);
          if (asset) return route.fulfill(asset);
          if (mode === "server" && url.host === host && url.pathname.startsWith("/api/autocheck/")) {
            const request = route.request();
            const form = await new Response(request.postDataBuffer(), { headers: { "content-type": request.headers()["content-type"] } }).formData();
            const parts = {};
            for (const [key, file] of form) if (key !== "request") parts[key] = Buffer.from(await file.arrayBuffer()).toString("base64");
            return route.fulfill({ json: await invoke(url.pathname.split("/").at(-1), JSON.parse(form.get("request")), parts) });
          }
          unexpected.push(url.href); return route.abort();
        });
        await context.exposeBinding("localLibraryJob", (_, ...args) => invoke(...args));
        await context.addInitScript(({ mode, host }) => {
          localStorage.setItem("comparison.engine.v1", JSON.stringify({ mode, url: "https://" + host, token: "" }));
          if (mode !== "browser") return;
          const NativeWorker = window.Worker;
          window.Worker = class extends NativeWorker {
            constructor(url, ...args) {
              if (!String(url).includes("autocheck.worker.js")) return super(url, ...args);
              return {
                terminate() {},
                async postMessage({ id, type, payload }) {
                  const parts = {};
                  if (payload.file) {
                    parts.pdf = btoa(String.fromCharCode(...new Uint8Array(payload.file.bytes)));
                    payload = { ...payload, file: { path: payload.file.path, part: "pdf" } };
                  }
                  const result = await window.localLibraryJob(type, payload, parts);
                  this.onmessage({ data: { id, type: "result", result } });
                },
              };
            }
          };
        }, { mode, host });
        const page = await context.newPage();
        page.setDefaultTimeout(60000); // each library step starts its own Python process
        page.on("pageerror", e => errors.push(e.message));
        page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
        await page.goto(origin + "/?workspace=comparison");
        assert.equal(await page.title(), "AutoCheck");
        const nav = name => go(page, name);
        const processing = mode === "browser" ? "所選的 PDF 只在這台電腦的瀏覽器處理。" : "所選的 PDF 會送到設定的伺服器 " + host + " 處理。";
        const optionLabels = ["Net 電壓對照 CSV", "電源域 CSV", "I²C Block Diagram 對照 CSV", "自訂 Power 庫 YAML", "規則設定 YAML"];
        await page.locator(".comparison-optional").waitFor();
        assert.deepEqual(await page.locator(".comparison-optional-field input").evaluateAll(inputs => inputs.map(input => input.getAttribute("aria-label"))), optionLabels);
        for (const field of await page.locator(".comparison-optional-field").all()) {
          const label = await field.locator("input").getAttribute("aria-label");
          const [picker] = await Promise.all([page.waitForEvent("filechooser"), field.getByTitle(label, { exact: true }).click()]);
          const name = label.endsWith("YAML") ? "settings.yaml" : "list.csv";
          await picker.setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(label.endsWith("YAML") ? "{}" : "net,value") });
          assert.ok((await field.innerText()).includes(name));
          await field.getByRole("button", { name: "移除" + label }).click();
          assert.equal(await field.locator("input").inputValue(), "");
          assert.equal(await field.locator(".comparison-optional-file").count(), 0);
        }
        await page.getByRole("button", { name: "單板檢查", exact: true }).click();
        assert.deepEqual(await page.locator(".comparison-optional-field input").evaluateAll(inputs => inputs.map(input => input.getAttribute("aria-label"))), optionLabels.filter(label => label !== "電源域 CSV"));
        await page.getByRole("button", { name: "A／B 版本比對" }).click();
        await tools(page);
        await page.getByRole("button", { name: "使用說明" }).click();
        const guide = page.getByRole("dialog", { name: "AutoCheck 使用說明" });
        assert.ok((await guide.innerText()).includes(processing));
        await guide.locator(".comparison-guide-more > summary").click();
        await guide.getByText(/只讀取所選資料夾這一層的 PDF/).waitFor();
        assert.doesNotMatch(await guide.innerText(), /包含子資料夾/);
        await guide.getByRole("button", { name: "Close" }).click();
        await guide.waitFor({ state: "hidden" });
        await closeTools(page);
        await page.locator(".comparison-datasheets-run summary").first().click();
        const panel = page.locator(".comparison-library-candidates");
        const [scopeChooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "選擇 Datasheet 資料夾" }).click()]);
        await scopeChooser.setFiles(scopeFolder);
        assert.deepEqual(await page.locator(".comparison-datasheets-file small").filter({ hasText: "路徑：" }).allTextContents(), ["路徑：scope/root.pdf"]);
        await page.getByText(/已加入 1 份 PDF；略過子資料夾的 1 份檔案/).waitFor();
        await page.getByRole("button", { name: "前往位址庫", exact: true }).click();
        await panel.getByRole("button", { name: "批次產生候選規則" }).click();
        await panel.getByText("已選 1 份 · 待核對 1 份 · 已簽核 0 份 · 失敗 0 份", { exact: true }).waitFor();
        assert.deepEqual(requests.filter(request => request.type === "datasheet").map(request => request.payload.file.path), ["scope/root.pdf"]);
        const scopePick = panel.getByRole("combobox", { name: "要核對的 Datasheet" });
        await scopePick.click();
        assert.deepEqual(await page.getByRole("option").allTextContents(), ["scope/root.pdf · 待核對"]);
        await page.keyboard.press("Escape");
        await panel.getByRole("button", { name: "清空選取" }).click();
        await nav("比對檢查"); await page.locator(".comparison-datasheets-run summary").first().click();
        t.diagnostic(`${width}: 1 root PDF selected and 1 pending candidate, 1 nested PDF skipped`);
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "選擇 Datasheet 資料夾" }).click()]);
        await chooser.setFiles(folder);
        const names = ["tmp9999", "ZZ9000GF", "ZZ9100"];
        const checkFiles = async () => {
          const rows = page.locator(".comparison-datasheets-file");
          assert.deepEqual(await rows.locator("strong").allTextContents(), names);
          for (const row of await rows.all()) {
            const text = await row.textContent();
            assert.match(text, /修改時間：2026-01-02 11:04/);
            assert.match(text, /大小：[0-9.]+ (B|KiB)/);
            assert.match(text, /路徑：sheets\/.+\.pdf/i);
          }
        };
        await checkFiles();
        await page.getByRole("button", { name: "前往位址庫", exact: true }).click();
        const open = async () => {
          await page.getByRole("button", { name: "匯入規格書與簽核" }).click(); await panel.waitFor();
          assert.equal(await panel.getAttribute("open"), "");
          await panel.getByRole("button", { name: "批次產生候選規則" }).waitFor();
        };
        await open();
        const panelTitle = panel.locator(":scope > summary");
        await panelTitle.click();
        assert.equal(await panel.getAttribute("open"), null);
        await panelTitle.click();
        await open();
        assert.deepEqual(await page.locator(".comparison-library > :is(section, details)").evaluateAll(
          elements => elements.map(element => element.querySelector("h2,summary")?.textContent)),
        ["目前這份結果缺位址表的料", "整批匯入 Datasheet，建立位址規則", "I²C 位址庫", "使用者位址庫 YAML／匯入匯出"]);
        await panel.locator(".comparison-datasheets-selected > summary").click();
        await checkFiles();
        assert.ok((await panel.innerText()).includes(processing));
        const name = page.getByLabel("這份規則名稱"), mpn = page.getByLabel("適用 IC 料號規則");
        assert.equal(await name.inputValue(), "tmp9999");
        assert.equal(await mpn.inputValue(), "");
        const pick = page.getByRole("combobox", { name: "要核對的 Datasheet" });
        await pick.click();
        assert.deepEqual((await page.getByRole("option").allTextContents()).map(value => value.split(" · ")[0]), ["sheets/tmp9999.PDF", "sheets/ZZ9000GF.pdf", "sheets/ZZ9100.pdf"]);
        await page.keyboard.press("Escape");
        await mpn.fill("^TMP9999$");
        await panel.getByRole("button", { name: "產生這份候選規則" }).click();
        await panel.getByText(/抓不到位址腳名/).first().waitFor();
        assert.ok((await page.getByLabel("候選規則 YAML").inputValue()).includes("^TMP9999$"));
        const activeYaml = page.getByLabel("候選規則 YAML");
        const handEdited = (await activeYaml.inputValue()) + "\n# manual correction";
        await activeYaml.fill(handEdited);
        await name.fill("SYN-variant");
        await mpn.fill("^TMP9999X$");
        await panel.getByText("名稱或料號規則已改，按『產生這份候選規則』才會重新產生；現在的候選內容不會自動更新", { exact: true }).waitFor();
        assert.equal(await activeYaml.inputValue(), handEdited);
        await panel.getByRole("button", { name: "產生這份候選規則" }).click();
        await page.waitForFunction(() => document.querySelector("#compare-entry-yaml")?.value.includes("name: SYN-variant"));
        assert.ok((await activeYaml.inputValue()).includes("^TMP9999X$"));
        await panel.getByRole("button", { name: "批次產生候選規則" }).click();
        await panel.getByText(/抓不到位址腳名/).first().waitFor();
        assert.ok((await panel.innerText()).includes("可能是 8-bit"));
        const select = async stem => { await pick.click(); await page.getByRole("option", { name: new RegExp(stem, "i") }).click(); };
        await select("ZZ9100");
        await panel.getByText(/沒找到「狀態 \+ 位址」成對的列/).waitFor();
        await panel.getByRole("heading", { name: "PDF 原文（第 ? 頁，請逐列對照）" }).waitFor();
        await select("ZZ9000GF");
        await panel.getByText(/同一組狀態讀到不同位址/).waitFor();
        await panel.getByRole("heading", { name: "PDF 原文（第 3、7、12、15、20 頁，請逐列對照）" }).waitFor();
        assert.deepEqual(await panel.locator(".comparison-datasheet-text details[open] > summary").allTextContents(), ["第 3 頁"]);
        const firstPage = panel.locator(".comparison-datasheet-text details").first();
        await firstPage.locator("summary").click();
        assert.equal(await firstPage.getAttribute("open"), null);
        await firstPage.locator("summary").click();
        assert.ok(await firstPage.locator("pre").isVisible());
        const yaml = page.getByLabel("候選規則 YAML"), who = page.getByRole("textbox", { name: "位址規則簽核人" });
        const sign = panel.getByRole("button", { name: "簽核並儲存" });
        const original = await yaml.inputValue();
        assert.ok(original.includes("(?<![A-Z0-9])ZZ9000(?![0-9])"));
        await yaml.fill("name: [");
        await panel.getByText(/YAML 格式錯誤/).waitFor();
        assert.ok(await sign.isDisabled());
        await yaml.fill("name: ZZ9000GF"); await yaml.press("Tab");
        await panel.getByText("缺 mpn", { exact: true }).waitFor();
        await panel.getByText("缺 src", { exact: true }).waitFor();
        await nav("審查追蹤"); await nav("位址庫"); await open();
        assert.equal(await yaml.inputValue(), "name: ZZ9000GF");
        await yaml.fill(original);
        const bulk = page.getByRole("textbox", { name: "使用者位址庫 YAML" });
        const bulkSection = page.locator(".comparison-library > details").filter({ has: bulk });
        await page.getByRole("button", { name: "目前的庫" }).click();
        await page.getByText("使用者位址庫 YAML／匯入匯出", { exact: true }).click();
        const savedRules = ["SYN1001", "SYN1002"].map(name => ({ name, mpn: name, fixed: "0x48", src: name + ".pdf p.1" }));
        const uncommitted = JSON.stringify({ devices: savedRules.slice(0, 1) });
        await bulk.fill(JSON.stringify({ devices: savedRules }));
        await bulkSection.getByRole("button", { name: "驗證並儲存" }).click();
        await page.getByText("使用者位址庫已儲存。", { exact: true }).waitFor();
        await bulk.fill(uncommitted);
        await page.getByRole("button", { name: "匯入規格書與簽核" }).click();
        await who.fill(""); await panel.getByText(/請填寫簽核人/).waitFor();
        const confirm = panel.getByRole("checkbox", { name: /我已對照 PDF 核對/ });
        assert.ok(await sign.isDisabled());
        if (mobile) await page.setViewportSize({ width, height: 500 });
        await who.fill("研發組"); await who.press("Tab"); await confirm.click();
        await page.waitForFunction(() => !document.querySelector(".comparison-signoff button:last-of-type").disabled);
        assert.ok(!requests.some(r => r.type === "library" && r.payload.signedBy));
        if (mobile) {
          for (const locator of [pick, yaml, who, confirm, sign, panel.locator(":scope > summary")]) assert.ok((await locator.boundingBox()).height >= 44);
          const box = await sign.boundingBox();
          assert.ok(box.width > 0 && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        await sign.click();
        await page.getByText(/已簽核並儲存「ZZ9000GF」。簽核人為 研發組，日期為 \d{4}-\d{2}-\d{2}。回到「比對檢查」重新執行後生效。/).waitFor();
        await panel.getByText("編輯器有尚未儲存的修改，這次簽核沒有套用它。", { exact: true }).waitFor();

        assert.equal(requests.filter(r => r.type === "library" && r.payload.signedBy).length, 1);
        await page.getByRole("button", { name: "目前的庫" }).click();
        assert.equal(await bulk.inputValue(), uncommitted);
        const headers = page.locator(".comparison-library-main th");
        assert.deepEqual(await headers.allTextContents(), ["來源", "名稱", "料號規則", "位址", "已驗證", "簽核", "出處"]);
        assert.match(await page.locator(".comparison-library-main tbody tr").first().innerText(), /使用者簽核.*ZZ9000GF.*對照表 2 列/s);
        await open();
        await yaml.fill(original + "\n# 再次核對"); await yaml.press("Tab");
        await panel.getByText(/會覆蓋現有規則/).waitFor();
        if (mobile) await page.setViewportSize({ width, height: 844 });
        await yaml.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(evidence, mode + "-draft.png") });
        await panel.locator(".comparison-datasheets-selected > summary").click();
        await panel.getByRole("button", { name: "移除 sheets/ZZ9100.pdf" }).click();
        await nav("比對檢查");
        assert.deepEqual(await page.locator(".comparison-datasheets-file strong").allTextContents(), ["tmp9999", "ZZ9000GF"]);
        await nav("位址庫"); await open();
        assert.equal(await yaml.inputValue(), original + "\n# 再次核對");
        const [extra] = await Promise.all([page.waitForEvent("filechooser"), panel.getByRole("button", { name: "選擇 PDF 檔案" }).click()]);
        await extra.setFiles(path.join(folder, "ZZ9100.pdf"));
        await nav("比對檢查");
        assert.deepEqual(await page.locator(".comparison-datasheets-file strong").allTextContents(), names);
        await nav("位址庫");
        await page.reload(); await open();
        await panel.getByText("0 份 PDF", { exact: true }).waitFor();
        assert.equal(await yaml.count(), 0);
        await page.getByRole("button", { name: "目前的庫" }).click();
        await page.locator(".comparison-library-main tbody").getByText("ZZ9000GF", { exact: true }).waitFor({ timeout: 60000 }); // the bridge starts a Python process for each read
        for (const rule of savedRules) await page.locator(".comparison-library-main tbody strong").getByText(rule.name, { exact: true }).waitFor();
        const search = page.getByRole("textbox", { name: "搜尋位址庫" });
        failNextLibraryRead = true;
        await page.getByRole("button", { name: "重新整理", exact: true }).click();
        await page.locator(".comparison-library-main").getByText(/YAML 格式錯誤/).waitFor();
        await page.getByRole("button", { name: "重新載入", exact: true }).click();
        await page.locator(".comparison-library-main tbody").getByText("ZZ9000GF", { exact: true }).waitFor();
        await search.fill("ZZ9000GF");
        await page.getByRole("combobox", { name: "位址規則驗證狀態" }).click();
        await page.getByRole("option", { name: "待核對" }).click();
        await page.getByText("目前篩選條件沒有符合的位址規則", { exact: true }).waitFor();
        assert.equal(await headers.count(), 7);
        assert.equal(new URL(page.url()).searchParams.get("librarySigned"), "unsigned");
        await page.reload();
        await page.getByRole("button", { name: "清除位址庫驗證條件" }).click();
        await page.locator(".comparison-library-main tbody").getByText("ZZ9000GF", { exact: true }).waitFor();
        assert.equal(new URL(page.url()).searchParams.get("librarySearch"), "ZZ9000GF");
        await page.getByRole("button", { name: "清除位址庫搜尋條件" }).click();
        assert.equal(new URL(page.url()).searchParams.has("librarySearch"), false);
        await search.fill("ZZ9000GF");
        await page.getByRole("button", { name: "全部清除", exact: true }).click();
        const query = new URL(page.url()).searchParams;
        assert.ok(!query.has("librarySearch") && !query.has("librarySigned"));
        assert.equal(query.get("workspace"), "comparison");
        assert.equal(query.get("comparisonTab"), "library");
        await open();
        const [again] = await Promise.all([page.waitForEvent("filechooser"), panel.getByRole("button", { name: "選擇 PDF 檔案" }).click()]);
        await again.setFiles(path.join(folder, "ZZ9100.pdf"));
        await panel.getByRole("button", { name: "清空選取" }).click();
        await nav("比對檢查");
        await page.locator(".comparison-datasheets-run summary").first().click();
        await page.getByText("0 份 PDF", { exact: true }).waitFor();
        assert.equal(await page.locator("vite-error-overlay").count(), 0);
        assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Library screenshots under TEMP: " + path.basename(evidence));
  } finally { await browser.close(); }
});
