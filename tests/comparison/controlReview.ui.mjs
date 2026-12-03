// Run from the repository root with node --test tests/comparison/controlReview.ui.mjs.
// The real workspace reads its backups from IndexedDB. All HTTP requests are fulfilled in memory.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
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

test("input checklist uses the chosen files, names and desktop rules on desktop and phone", { timeout: 180000 }, async t => {
  const assets = await buildFixture();
  const evidence = await mkdtemp(path.join(os.tmpdir(), "comparison-input-ui-"));
  const folder = path.join(evidence, "Paper");
  const netlists = ["pstxnet", "pstxprt", "pstchip"];
  for (const sub of ["Main", "Spare"]) {
    await mkdir(path.join(folder, sub), { recursive: true });
    for (const role of netlists) await writeFile(path.join(folder, sub, role + ".dat"), sub + "-" + role);
  }
  for (const file of ["sch.pdf", "plain.pdf", "i2c_map_declared_z.csv", "i2c_map_declared_a.csv"]) await writeFile(path.join(folder, file), file);
  const why = "6 顆零件；另有 Paper/Spare (3 顆)，請確認要的是哪一組";
  const report = { selected: { ...Object.fromEntries(netlists.map(r => [r, "Paper/Main/" + r + ".dat"])), pdf: "Paper/sch.pdf", i2c_declared: "Paper/i2c_map_declared_a.csv" },
    reasons: { ...Object.fromEntries(netlists.map(r => [r, why])), pdf: "2 個 PDF，排除圖面/疊構後取檔名含 sch、離 netlist 最近的" }, bomParents: [] };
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
        await page.getByText("引擎 0.2.0 · 2026-12-02", { exact: true }).waitFor();
        assert.equal(manifests, 1);
        assert.equal(await page.evaluate(() => window.jobs.length), 0);
        const panel = s => page.locator('.comparison-input-panel[data-side="' + s + '"]');
        const row = (s, role) => panel(s).locator('[data-slot="' + role + '"]');
        const choose = async (button, file) => {
          const next = page.waitForEvent("filechooser");
          await button.click();
          await (await next).setFiles(file);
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
        await pickFolder("A");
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
        assert.ok(phone ? boxes[1].y >= boxes[0].bottom : boxes[1].y < boxes[3].bottom && boxes[3].y < boxes[1].bottom);
        assert.ok(boxes[2].width > 90);
        await page.screenshot({ path: path.join(evidence, width + "-checklist.png") });
        await pickFolder("B");
        await jobCount(2);
        await finish(1);
        await panel("B").getByText(/目前取零件數最多的那組/).waitFor();
        await row("B", "pdf").getByRole("combobox").click();
        await page.getByRole("option", { name: "不使用", exact: true }).click();
        await choose(row("B", "pstchip").getByRole("button", { name: /更換/ }), { name: "paper_pstchip.dat", mimeType: "text/plain", buffer: Buffer.from("manual chip") });
        await jobCount(3);
        await finish(2);
        await choose(page.locator("#comparison-option-i2cDeclared").locator("..").getByRole("button", { name: "選擇檔案" }),
          { name: "specified.csv", mimeType: "text/csv", buffer: Buffer.from("manual declared") });
        await bName.fill("A");
        assert.ok(await run.isDisabled());
        await page.getByText(/網站會用版本名稱分辨儲存的比對結果/).waitFor();
        await bName.fill("");
        await run.click();
        await page.getByText("B 資料夾沒有線路圖 PDF，這次沒有產生框選標註檔。把 OrCAD 匯出的 PDF 放進 B 資料夾再跑即可。").waitFor();
        const sent = await page.evaluate(() => {
          const p = window.jobs.find(j => j.type === "run").payload;
          const source = (files, token) => new TextDecoder().decode(files.find(f => f.path.includes(token)).bytes);
          return [p.aLabel, p.bLabel, source(p.a, "pstxnet"), source(p.a, "pstxprt"), source(p.b, "pstchip"), new TextDecoder().decode(p.options.i2cDeclared.bytes), p.b.some(f => /\.pdf$|declared/.test(f.path))];
        });
        assert.deepEqual(sent, ["A", "B", "Main-pstxnet", "Spare-pstxprt", "manual chip", "manual declared", false]);
        assert.match(await page.locator(".comparison-session-picker").innerText(), /A → B/);
        const issues = page.locator(".comparison-input-issues");
        assert.equal(await issues.getAttribute("open"), "");
        await issues.locator("summary").click();
        assert.equal(await issues.getAttribute("open"), null);
        await issues.locator("summary").click();
        await page.getByRole("button", { name: "新比對", exact: true }).click();
        await page.getByRole("button", { name: "前往位址庫", exact: true }).click();
        await page.getByRole("navigation").getByRole("button", { name: "位址庫", exact: true, current: "page" }).waitFor();
        await page.getByRole("navigation").getByRole("button", { name: "比對檢查", exact: true }).click();

        // The first response arrives after the whole side has been replaced. The second job fails.
        await pickFolder("A");
        await jobCount(4);
        await panel("A").getByRole("button", { name: "清除 A 版已選的檔案" }).click();
        await choose(panel("A").getByRole("button", { name: "加入檔案" }), { name: "i2c_map_declared_only.csv", mimeType: "text/csv", buffer: Buffer.from("paper") });
        await jobCount(5);
        await finish(3);
        await finish(4, false);
        await panel("A").getByText(/已改用檔名選檔.*假板選檔測試中斷/).waitFor();
        assert.match(await row("A", "i2c_declared").innerText(), /i2c_map_declared_only.csv/);
        assert.doesNotMatch(await panel("A").innerText(), /份用不到|請確認要的是哪一組/);
        await row("A", "i2c_declared").getByRole("button", { name: /移除/ }).click();
        assert.equal(await panel("A").getAttribute("data-has-files"), "false", "removing the last loose file clears the inventory");

        await page.evaluate(() => localStorage.setItem("comparison.engine.v1", JSON.stringify({ mode: "server", url: location.origin, token: "" })));
        await page.reload();
        await page.getByRole("button", { name: "新比對", exact: true }).click();
        await pickFolder("A");
        const classify = panel("A").getByRole("button", { name: "依桌面版規則自動選檔" });
        await classify.waitFor();
        assert.match(await classify.getAttribute("title"), /這一邊的候選檔.*設定的伺服器/);
        assert.deepEqual(posts, []);
        await classify.click();
        await panel("A").getByText(/目前取零件數最多的那組/).waitFor();
        assert.deepEqual(posts.map(p => p.job), ["classify"]);
        assert.ok(posts[0].files.every(([name, original, bytes]) => original > 0 && bytes === (name.endsWith("/pstxprt.dat") ? original : 0)));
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
    t.diagnostic("Screenshots: " + evidence);
  } finally { await browser.close(); }
});
