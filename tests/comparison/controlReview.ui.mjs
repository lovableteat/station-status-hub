// Run from the repository root with node --test tests/comparison/controlReview.ui.mjs.
// The real workspace reads its backups from IndexedDB. All HTTP requests are fulfilled in memory.
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { build } from "vite";
import { exportBackup } from "../../src/components/comparison/backup.ts";
import { reviewSession, shortKey } from "./fixtures/controlReview.mjs";

const qa = createRequire(path.resolve(process.env.AUDIT_QA_DIR || "../qa-tools", "package.json"));
const { chromium } = qa("playwright");
const origin = "https://comparison.test";

async function buildFixture() {
  const mock = path.resolve("tests/support/comparisonFailureMock.ts");
  const bundle = await build({
    configFile: false, publicDir: false, logLevel: "error",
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
  files.set("/comparison/autocheck.worker.js", { contentType: "text/javascript", body: `
    self.onmessage = ({data: {id, type}}) => self.postMessage(type === "library"
      ? { id, type: "result", result: { entries: [], errors: [], warnings: [], yaml: "devices: []" } }
      : { id, type: "error", message: "Unexpected job " + type });
  ` });
  files.set("/", { contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="zh-Hant" class="dark"><head><title>AutoCheck</title><meta name="viewport" content="width=device-width, initial-scale=1">' + styles +
    '</head><body><div id="root"></div><script type="module" src="/' + entry + '"></script></body></html>' });
  return files;
}

async function importSession(page, session) {
  const blob = await exportBackup(session);
  await page.getByLabel("匯入 AutoCheck 備份").setInputFiles({ name: "test.autocheck.zip", mimeType: "application/zip", buffer: Buffer.from(await blob.arrayBuffer()) });
  await page.locator(".comparison-session-picker").waitFor();
  await page.waitForFunction(() => !document.querySelector(".comparison-progress"));
}

test("offline workspace review and single-board controls on desktop and phone", { timeout: 150000 }, async t => {
  const files = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-control-ui-"));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const width of [1440, 390]) await t.test(String(width), async () => {
      const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390, serviceWorkers: "block" });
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
        const nav = name => page.getByRole("navigation", { name: "比對系統頁面" }).getByRole("button", { name, exact: true }).click();
        await page.goto(origin + "/?workspace=comparison&module=comparison&comparisonTab=control");
        await page.getByRole("heading", { name: "控制訊號 PU／PD 審查" }).waitFor();
        assert.equal(await page.title(), "AutoCheck");
        assert.equal(await page.getByText("先建立一份比對", { exact: true }).count(), 0);
        await page.getByRole("button", { name: "開始單板檢查" }).click();
        assert.equal(await page.getByRole("button", { name: "單板檢查", exact: true }).getAttribute("aria-pressed"), "true");
        assert.equal(await page.locator(".comparison-source-settings").getAttribute("open"), "");

        await nav("控制訊號");
        await importSession(page, reviewSession());
        const review = page.getByRole("button", { name: "審查 CARD_RST", exact: true });
        await review.waitFor();
        const cardOrRow = width === 390 ? "article" : "tr";
        const how = page.locator(".comparison-control").locator(cardOrRow).filter({ hasText: "FAN_EN" });
        assert.match(await how.innerText(), /只列在表裡：已由其他規則報告/);
        assert.equal(await how.getByRole("button", { name: /審查/ }).count(), 0);
        for (const [net, n, note] of [["CARD_RST", 2, /net 名已框/], ["CARD_RST_N", 3, /圖上沒有框/]]) {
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
        assert.ok(await page.locator(".comparison-control-table thead th").count() >= 8);
        await search.press("Tab");
        await page.getByRole("button", { name: "清除搜尋條件" }).click();
        if (width === 390) await page.setViewportSize({ width, height: 844 });
        await review.click();
        const picker = page.getByRole("combobox", { name: "審查項目" });
        const verifyExact = async () => {
          await picker.waitFor();
          assert.equal(new URL(page.url()).searchParams.get("compareKey"), shortKey);
          assert.equal(await picker.inputValue(), shortKey);
          assert.deepEqual(await picker.locator("option").allTextContents(), ["#1 · WARN · U1, J1 · 控制訊號沒有上下拉"]);
          assert.ok((await page.getByRole("button", { name: "清除追蹤 Key條件" }).innerText()).includes("追蹤 Key：" + shortKey));
        };
        await verifyExact();
        await page.reload();
        await verifyExact();
        await page.getByRole("button", { name: "清除追蹤 Key條件" }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(evidence, width + "-review.png") });
        await page.getByRole("button", { name: "清除追蹤 Key條件" }).click();
        assert.equal(await picker.locator("option").count(), 2);
        assert.equal(new URL(page.url()).searchParams.has("compareKey"), false);
        await nav("控制訊號");
        await review.click();
        await page.locator(".comparison-filter-chips").getByRole("button", { name: "全部清除" }).click();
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
        assert.equal(await page.locator(".comparison-source-settings").getAttribute("open"), "");
        await nav("控制訊號");
        const old = reviewSession();
        delete old.result.ctrlPull;
        delete old.result.i2cMissing;
        await importSession(page, old);
        await page.getByText(/這份結果是舊版引擎產生的。重新執行一次就會算出來/).waitFor();
        await page.getByRole("button", { name: "回比對檢查重新比對" }).click();
        assert.equal(await page.getByRole("button", { name: "A／B 版本比對", exact: true }).getAttribute("aria-pressed"), "true");
        assert.equal(await page.locator(".comparison-source-settings").getAttribute("open"), "");
        assert.equal(await page.locator("vite-error-overlay").count(), 0);
        assert.deepEqual(unexpected, []);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
    t.diagnostic("Screenshots: " + evidence);
  } finally { await browser.close(); }
});
