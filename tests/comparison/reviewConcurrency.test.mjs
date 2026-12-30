import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { reviewSession, shortKey, longKey } from "./fixtures/controlReview.mjs";

// The release gate sets AUDIT_QA_DIR without installing a browser there. reviewBoard.test.mjs covers the version check itself.
function browserTools() {
  try { return process.env.AUDIT_QA_DIR ? createRequire(path.resolve(process.env.AUDIT_QA_DIR, "package.json"))("playwright") : null; }
  catch (error) { if (error.code === "MODULE_NOT_FOUND") return null; throw error; }
}
const tools = browserTools();

test("two Chrome tabs use one atomic version check for single and checked writes, including continuation decisions", {
  skip: !tools && "Set AUDIT_QA_DIR to a folder with playwright", timeout: 90000,
}, async () => {
  const { chromium } = tools;
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext();
    const modules = new Map(["storage", "reviewBoard", "reviewScope", "controlSignals", "files", "inputBytes", "reviewTools", "reviewRuleFile", "reviewDevice", "liveVariants", "circuitAudit"].map(name =>
      ["/" + name + ".ts", stripTypeScriptTypes(readFileSync(new URL("../../src/components/comparison/" + name + ".ts", import.meta.url), "utf8"))]));
    await context.route("**/*", route => {
      const file = new URL(route.request().url()).pathname;
      if (file === "/") return route.fulfill({ contentType: "text/html", body: "<title>審查追蹤</title>" });
      return modules.has(file) ? route.fulfill({ contentType: "text/javascript", body: modules.get(file) }) : route.abort();
    });
    const tabs = await Promise.all([context.newPage(), context.newPage()]);
    const sample = reviewSession();
    sample.result.artifacts = [];
    sample.result.rows[0].links = ["", [longKey]];
    sample.result.rows[0].fingerprint = "rf1:" + "a".repeat(64);
    sample.reviewState = {
      baseName: sample.projectName, pending: false,
      changed: { [shortKey]: { disp: "待討論", owner: "", target_rev: "", note: "先前回覆", filled: "" } },
      previous: { [shortKey]: { severity: "INFO", record: { state: "無法判定", digest: [{ value: 3 }] } } },
    };
    for (const [index, tab] of tabs.entries()) {
      await tab.goto("https://review.test/");
      await tab.evaluate(async ({ sample, index }) => {
        const { readSession, saveSession } = await import("/storage.ts");
        const { reviewVersions, checkedReview, resolveReview } = await import("/reviewBoard.ts");
        if (!index) await saveSession("local", sample);
        location.hash = String(index);
        const initial = await readSession("local", sample.id);
        window.attempt = async (patch, keys) => {
          const expected = reviewVersions(initial, keys);
          try {
            await saveSession("local", initial, latest => checkedReview(latest, initial, patch, expected));
            return "saved";
          } catch (e) { return String(e); }
        };
        window.get = () => readSession("local", sample.id);
        const pending = { ...sample, projectName: "pending", id: JSON.stringify(["pending", sample.result.meta.a.label, sample.result.meta.b.label]), reviewState: { baseName: sample.projectName, pending: true, changed: {} } };
        if (!index) await saveSession("local", pending);
        window.decide = async attach => {
          try {
            await saveSession("local", pending, (target, source) =>
              resolveReview(target, pending, attach ? initial : undefined, source), attach ? sample.id : undefined);
            return "saved";
          } catch (e) { return String(e); }
        };
      }, { sample, index });
    }
    const writes = await Promise.all(tabs.map((page, i) => page.evaluate(key =>
      window.attempt({ [key]: { note: document.title + location.hash } }, [key]), shortKey).then(status => ({ status, i }))));
    assert.equal(writes.filter(w => w.status === "saved").length, 1);
    assert.match(writes.find(w => w.status !== "saved").status, /其他分頁/);
    const stale = await tabs[1].evaluate(([a, b]) => window.attempt({ [b]: { disp: "修改" } }, [a, b]), [shortKey, longKey]);
    assert.match(stale, /一筆都沒有寫入/);
    const saved = await tabs[0].evaluate(() => window.get());
    assert.deepEqual(saved.result.rows[0].links, sample.result.rows[0].links);
    assert.deepEqual(saved.reviewState.previous, sample.reviewState.previous);
    assert.equal(saved.history.length, 1);
    assert.equal(saved.replies[longKey], undefined);
    assert.match(await tabs[0].evaluate(() => window.decide(true)), /原審查已有更新/);
    assert.equal(await tabs[1].evaluate(() => window.decide(false)), "saved");
    assert.match(await tabs[0].evaluate(() => window.decide(true)), /已處理/);
  } finally { await browser.close(); }
});
