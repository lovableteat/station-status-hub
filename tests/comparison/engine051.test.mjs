import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import JSZip from "jszip";
import { decodeResult, RemoteRuntime } from "../../src/components/comparison/runtime.ts";
import { parseSessionSnapshot } from "../../src/components/comparison/storage.ts";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
import * as bom from "../../src/components/comparison/bomLookup.ts";
import * as group from "../../src/components/comparison/refdesGroups.ts";
import * as scope from "../../src/components/comparison/reviewScope.ts";
import { defaultOptions, liveHidden, liveJudge, liveMark } from "../../src/components/comparison/rulePool.ts";

const python = process.env.AUTOCHECK_PYTHON;
const native = { skip: !python && "Set AUTOCHECK_PYTHON for desktop fixtures" };
let source;
function fixture() {
  return source ??= JSON.parse(execFileSync(python, ["-B", fileURLToPath(new URL("fixtures/data_051.py", import.meta.url))],
    { maxBuffer: 48 * 1024 * 1024, encoding: "utf8", env: { ...process.env, PYTHONUTF8: "1" } }));
}
test("desktop lookup, Chinese labels, all raw rows, values, conflicts, DNP and searches", native, () => {
  const { result, bom: expected } = fixture(), data = result.bomLookup;
  const v = bom.view(data, scope.allRows(result));
  for (const [k, value] of Object.entries(expected.constants)) assert.deepEqual(bom[k], value, k);
  assert.deepEqual(bom.stats(data), expected.stats);
  assert.deepEqual({ items: { ...v.items }, dup: { ...v.dup }, odd: [...v.odd].sort(), no_bom: [...v.no_bom].sort() }, expected.view);
  const nb = bom.noBomRows(data.parts, data.sides, v.odd);
  assert.ok(nb.length);
  assert.deepEqual(nb, expected.nb);
  assert.deepEqual(bom.noBomCounts(nb), expected.counts);
  const labels = { A: data.sides.A.label, B: data.sides.B.label };
  data.parts.forEach((p, i) => assert.deepEqual([bom.conflictText(p, labels), ...["A", "B"].map(s =>
    [bom.mpns(p, s), bom.rawRows(data, p, s), ["value", "size", "rating"].map(k => bom.specOf(p, s, k))])], expected.details[i]));
  for (const [q, want] of Object.entries(expected.searches)) {
    const [parts, hint] = bom.search(data, q);
    assert.deepEqual([parts.map(p => p.refdes), hint], want, q);
  }
  const { sides: markSides, parts: markParts, marks: markWant } = expected.marks;
  markParts.forEach((p, i) => assert.deepEqual(markSides.map(side => bom.marks(p, "A", side)), markWant[i], JSON.stringify(p.side.A.dsn)));
});
test("desktop RefDes grouping, selection, root causes and batch overwrite rules", native, () => {
  const e = fixture().group, rows = e.rows, grp = group.groups(rows);
  const visible = new Set(rows.slice(1).map(r => r.key)), checked = new Set(["k1", "k2", "k3"]);
  assert.deepEqual(grp, e.grp);
  assert.deepEqual(group.layout(rows.slice(1).reverse(), grp, new Set(["R2"])), e.layout);
  assert.deepEqual(group.parentInfo("R2", grp, Object.fromEntries(rows.map(r => [r.key, r])), visible), e.parent);
  assert.equal(group.tri(grp.R2, checked), e.tri);
  assert.deepEqual([...group.toggleGroup(grp.R2, checked)].sort(), e.toggle);
  assert.deepEqual([...group.prune(checked, visible)].sort(), e.prune);
  assert.deepEqual(rows.map(group.sourceZh), e.source);
  assert.deepEqual(group.summary(rows), e.summary);
  assert.deepEqual([false, true].map(overwrite => group.plan(rows, e.fields, overwrite)), e.plan);
});
test("desktop live rules and downgrade decisions per row, including pre-snapshot rows", native, () => {
  const f = fixture();
  assert.deepEqual(defaultOptions, f.defaults);
  for (const [reason, tool, mark] of f.marks_live) assert.equal(liveMark(reason, tool), mark, reason + " " + tool);
  for (const c of f.cases) {
    const judge = liveJudge(c.snapshot ?? undefined, c.switches);
    // Since 0.5.4 whether Power parts are hidden depends on the stored snapshot: a run without its Power block hides them as before.
    const info = { ...f.result.engine051, downgradeSnapshot: c.snapshot ?? undefined };
    f.rows.forEach((r, i) => {
      // docs/autocheck-0540-integration.md: the website also hides wiring rows of older runs under
      // the built-in set with Power off. The upstream desktop shows this row only for the built-in set.
      if (!c.snapshot && !c.profile && r.rule === "PIN_MOVED" && r.refdes.length === 1 && r.refdes[0] === "PU1") {
        assert.deepEqual([liveHidden(r, c.profile, info), judge(r)], ["power", ["WARN", ""]]);
        assert.deepEqual(judge(r), c.results[i][1]);
      } else assert.deepEqual([liveHidden(r, c.profile, info), judge(r)], c.results[i], r.key ?? r.rule);
    });
  }
});
test("desktop review database preview, input identity and RefDes overlap", native, () => {
  const { scope: e, result: { engine051: { refdes, manifest } } } = fixture();
  const empty = { a: { files: {} }, b: { files: {} } };
  assert.deepEqual(scope.classifyReplies(e.previous, e.current), e.preview);
  assert.deepEqual([scope.sameInput(manifest, manifest), scope.sameInput(manifest, empty), scope.sameInput(empty, empty)], e.same);
  assert.deepEqual([scope.jaccard(refdes.a, refdes.b), scope.jaccard([], [])], e.overlap);
});
test("real bridge result survives strict session and backup checks, including clean PDF fallback", native, async t => {
  const result = decodeResult("run", fixture().result);
  const session = { result, projectName: "測試", version: 1, id: JSON.stringify(["測試", "EVT", "DVT"]), savedAt: new Date().toISOString(), replies: {}, history: [] };
  parseSessionSnapshot(session);
  const roundTrip = async () => importBackup(new File([await exportBackup(session)], "test.autocheck.zip"));
  assert.deepEqual(await roundTrip(), session);
  const bad = patch => parseSessionSnapshot({ ...session, result: { ...result, ...patch } });
  assert.throws(() => bad({ bomLookup: { ...result.bomLookup, run_id: "other" } }), /BOM/);
  assert.throws(() => bad({ engine051: { ...result.engine051, runId: "broken" } }), /輸入摘要/);
  assert.throws(() => bad({ heldRows: [result.rows[0]] }), /重複/);
  assert.throws(() => bad({ rows: [{ ...result.rows[0], fingerprint: "bad" }] }), /指紋/);
  const generate = JSZip.prototype.generateAsync;
  let calls = 0;
  t.mock.method(JSZip.prototype, "generateAsync", async function (...args) {
    return ++calls === 1 ? { byteLength: 129 * 1024 * 1024 } : generate.apply(this, args);
  });
  const reduced = await roundTrip();
  assert.equal(calls, 2);
  assert.equal(result.artifacts.length - reduced.result.artifacts.length, 2);
  assert.deepEqual(reduced, { ...session, result: { ...result, artifacts: result.artifacts.filter(a => !a.key.startsWith("schematic_clean_")) } });
});
test("account-scoped IndexedDB retains desktop profile, draft and directory handle on reload", {
  skip: !python || !process.env.AUDIT_QA_DIR,
}, async () => {
  const { chromium } = createRequire(path.resolve(process.env.AUDIT_QA_DIR, "package.json"))("playwright");
  const { profile } = fixture();
  const module = stripTypeScriptTypes(readFileSync(new URL("../../src/components/comparison/profileStore.ts", import.meta.url), "utf8"));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => route.fulfill(route.request().url().endsWith(".js") ?
      { contentType: "text/javascript", body: module } : { contentType: "text/html", body: "<title>IndexedDB</title>" }));
    await page.goto("https://comparison.test/");
    const other = await page.evaluate(async p => {
      const api = await import("/store.js");
      await api.saveProfile("a", p, true);
      await api.saveDraft("a", { ...p, name: "修改中" });
      const dir = await navigator.storage.getDirectory();
      for (let i = 0; i < 31; i++) await api.saveComparisonRecord("a", { id: String(i), mode: "compare", aLabel: "A", bLabel: "B",
        savedAt: new Date(1000 * i).toISOString(), aHandle: dir });
      return api.readProfiles("b");
    }, profile);
    assert.deepEqual(other, { profiles: [], activeId: null, draft: null, confirmations: {}, records: [] });
    await page.reload();
    const state = await page.evaluate(async id => {
      const api = await import("/store.js");
      const { profiles, activeId, draft, records } = await api.readProfiles("a");
      const handle = await records[0].aHandle.isSameEntry(await navigator.storage.getDirectory());
      await api.deleteComparisonRecord("a", "30");
      const remaining = (await api.clearComparisonRecords("a")).records;
      return { profiles, activeId, draft, handle, count: records.length, first: records[0].id, remaining, deleted: await api.deleteProfile("a", id) };
    }, profile.profile_id);
    assert.deepEqual(state, { profiles: [profile], activeId: profile.profile_id, draft: { ...profile, name: "修改中" },
      handle: true, count: 30, first: "30", remaining: [], deleted: other });
    const switched = await page.evaluate(async profile => {
      const api = await import("/store.js");
      const draft = { ...profile, name: "未儲存" };
      await api.saveProfile("a", profile, true);
      const first = await api.saveDraft("a", draft);
      const second = await api.applyProfileEdit("a", first, { activeId: null, draft: null });
      const undo = { ...second.previous, undo: true };
      const back = await api.applyProfileEdit("a", second, undo);
      const saved = await api.applyProfileEdit("a", back, { activeId: null, draft: null, save: { ...draft, revision: 2 } });
      const stale = await api.applyProfileEdit("a", second, undo).then(() => false, () => true);
      const again = await api.applyProfileEdit("a", saved, { ...saved.previous, undo: true });
      return [back.draft?.name, stale, again.activeId, again.draft, again.profiles[0].revision, !!again.previous];
    }, profile);
    assert.deepEqual(switched, ["未儲存", true, profile.profile_id, null, 2, false]);
  } finally { await browser.close(); }
});
test("server progress frames may split across UTF-8 bytes", async t => {
  const detail = { step: 2, percent: 20, message: "報告", sides: [] };
  const bytes = new TextEncoder().encode(JSON.stringify({ progress: detail }) + '\n{"result":{"artifacts":[]}}\n');
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); },
  }), { headers: { "content-type": "application/x-ndjson" } }));
  const messages = [];
  const data = await new RemoteRuntime({ url: "http://localhost" }).request("run", { a: [], b: [], structuredProgress: true },
    (text, event) => { if (event) messages.push([text, event]); });
  assert.deepEqual(messages, [["報告", detail]]);
  assert.deepEqual(data, { artifacts: [] });
});

test("a page of 0.5.1 gets Power rows back at their tool severity and no Power block, and still stores the result", () => {
  const source = readFileSync(new URL("../../public/comparison/autocheck.worker.js", import.meta.url), "utf8");
  const row = (key, gid, severity, toolSeverity, dgReason) => ({ key, gid, severity, toolSeverity, dgReason });
  const result = {
    meta: {}, engine051: { runId: "r", downgradeSnapshot: { downgrade_version: 1, tp: {}, power: { regex: "", part_rules: [] } } },
    findings: [{ id: "G1", severity: "INFO", tool_severity: "ERROR", power_part: true }, { id: "G2", severity: "INFO", tool_severity: "WARN" },
      { id: "G3", severity: "WARN" }],
    rows: [row("a", "G1", "INFO", "ERROR", "Power"), row("b", "G2", "INFO", "WARN", "Power"), row("c", "G2", "INFO", "WARN", "TP"),
      row("d", "G3", "WARN", "WARN", "")],
    heldRows: [row("e", "G3", "INFO", "WARN", "Power")],
  };
  const worker = query => {
    const context = vm.createContext({ self: { location: { href: "https://site.test/comparison/autocheck.worker.js" + query } }, URL, result });
    vm.runInContext(source, context);
    return { before: vm.runInContext("before054", context), older: vm.runInContext("olderPage", context),
      out: JSON.parse(vm.runInContext("JSON.stringify(withoutPower(result))", context)) };
  };
  const { before, older, out } = worker("?revision=2026-12-17.2&inputs=3");
  assert.equal(before, true);
  assert.equal(older, false);
  assert.deepEqual(out.engine051, { runId: "r", downgradeSnapshot: { downgrade_version: 1, tp: {} } });
  assert.deepEqual(out.rows.map(r => [r.key, r.severity, r.dgReason]), [["a", "ERROR", ""], ["b", "WARN", ""], ["c", "INFO", "TP"], ["d", "WARN", ""]]);
  assert.deepEqual(out.heldRows.map(r => [r.key, r.severity, r.dgReason]), [["e", "WARN", ""]]);
  // A finding whose rows went down for Power only gets its tool severity back; one that also has a TP row keeps its level.
  assert.deepEqual(out.findings, [{ id: "G1", severity: "ERROR" }, { id: "G2", severity: "INFO", tool_severity: "WARN" }, { id: "G3", severity: "WARN" }]);
  assert.deepEqual(result.rows[0].severity, "INFO", "the result itself is not changed");
  const runtime = readFileSync(new URL("../../src/components/comparison/runtime.ts", import.meta.url), "utf8");
  assert.equal(worker(/autocheck\.worker\.js(\?revision=[^`"&]+)/.exec(runtime)[1]).before, false, "this page receives the full result");
  assert.equal(worker("").before, false);
  assert.equal(worker("?revision=2026-12-03").before, true);
});

test("a page opened before 0.5.1 gets a result without the fields it would refuse to store", () => {
  const source = readFileSync(new URL("../../public/comparison/autocheck.worker.js", import.meta.url), "utf8");
  const result = { meta: { tool_version: "0.5.1", input_gate: { apply_verdict: true } }, findings: [{ id: "f" }], engine051: {}, heldRows: [], bomLookup: {},
    rows: [{ key: "a", title: "t", refdesAll: [], fingerprint: "v1:0", dgReason: "", toolSeverity: "WARN", verdict: "", verdict_reasons: [] }],
    artifacts: ["xlsx", "schematic", "viewer", "schematic_clean_a", "schematic_clean_b", "bom_compare"].map(key => ({ key })) };
  const worker = query => {
    const context = vm.createContext({ self: { location: { href: "https://site.test/comparison/autocheck.worker.js" + query } }, URL, result });
    vm.runInContext(source, context);
    return { older: vm.runInContext("olderPage", context), out: JSON.parse(vm.runInContext("JSON.stringify(forOlderPage(result))", context)) };
  };
  const { older, out } = worker("?revision=2026-12-03&inputs=3");
  assert.equal(older, true);
  assert.deepEqual(out, { meta: { tool_version: "0.5.1" }, findings: [{ id: "f" }], rows: [{ key: "a", title: "t" }], artifacts: [{ key: "xlsx" }, { key: "schematic" }] });
  const runtime = readFileSync(new URL("../../src/components/comparison/runtime.ts", import.meta.url), "utf8");
  const current = /autocheck\.worker\.js(\?revision=[^`"&]+)/.exec(runtime)[1];
  assert.equal(worker(current).older, false, "this page receives the full result");
  assert.equal(worker("").older, false);
});
