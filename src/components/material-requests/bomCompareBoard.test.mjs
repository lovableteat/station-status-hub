import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BOM_COMPARE_FILE_LIMIT, applyBomCompareMarkPatches, bomCompareFileHash, bomCompareFilePath, bomCompareIndexPath, bomCompareMarksPath,
  bomCompareRunLabel, bomCompareRunRecord, bomCompareRunTime, bomCompareStamp, createBomCompareStore, findBomCompareFile, findBomCompareRun,
  normalizeBomCompareRuns, sameBomCompareCounts, sameBomCompareLayout, sayBomCompareStoreFailure, withBomCompareRun,
} from "./bomCompareBoard.ts";

// 2026-12-05: each board keeps its own comparisons and one set of ticks and notes in the file store.
const BOARD = "demo-board";
const SERIES = "series:11111111-2222-3333-4444-555555555555";
const LAYOUT = { sheet: 0, mapping: { headerRow: 4, partNumber: 3, mpn: 7, manufacturer: 6, description: 4, qty: 9, refs: 11 } };
const stored = (side, name, hash) => ({ name, path: `bom-compare/${BOARD}/s-${hash}-${side}.txt`, size: 10, hash });
const makeRun = (overrides = {}) => ({
  id: "r1", createdAt: "2026-12-05T06:20:00.000Z", by: "Operator 7",
  own: stored("own", "demo_board.BOM", "own-hash-1"), nv: stored("nv", "nv_demo_plm.xlsx", "nv-hash-1"),
  layout: LAYOUT, counts: { toLook: 12, same: 30, ownRefs: 80, nvRefs: 82 },
  ...overrides,
});

test("normalizeBomCompareRuns: a list or { runs }, oldest first, one per id, junk left out", () => {
  const one = makeRun({ id: "b", createdAt: "2026-12-05T06:20:00.000Z" });
  const two = makeRun({ id: "a", createdAt: "2026-12-05T06:20:00.000Z" });
  const old = makeRun({ id: "z", createdAt: "2026-12-01T00:00:00.000Z" });
  assert.deepEqual(normalizeBomCompareRuns([one, two, old]).map(entry => entry.id), ["z", "a", "b"], "oldest first, ties by id");
  assert.deepEqual(normalizeBomCompareRuns({ version: 1, runs: [one, old] }).map(entry => entry.id), ["z", "b"]);

  const later = makeRun({ id: "b", by: "Operator 9" });
  const runs = normalizeBomCompareRuns([one, later]);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].by, "Operator 9", "the later one in the input wins");

  const dropped = [
    makeRun({ id: "" }), { ...makeRun(), id: undefined },
    makeRun({ own: undefined }), makeRun({ nv: null }),
    makeRun({ own: { name: "demo_board.BOM", path: "p", size: 1 } }), makeRun({ nv: { name: "", path: "p", hash: "h" } }),
    makeRun({ createdAt: "not a date" }), makeRun({ createdAt: undefined }),
  ];
  assert.deepEqual(normalizeBomCompareRuns(dropped), []);

  const zoned = normalizeBomCompareRuns([makeRun({ createdAt: "2026-12-05T14:20:00+08:00" })]);
  assert.equal(zoned[0].createdAt, "2026-12-05T06:20:00.000Z", "dates are stored as UTC ISO");

  const noRefs = normalizeBomCompareRuns([makeRun({ layout: { sheet: 1, mapping: { headerRow: 2, partNumber: 1 } } })]);
  assert.equal(noRefs[0].layout, null, "a layout without a refs column is no layout");
  assert.deepEqual(normalizeBomCompareRuns([makeRun()])[0], makeRun(), "a complete run reads back as it was");

  for (const junk of [null, undefined, 3, "x", {}, { runs: "x" }, { runs: [null, 3, "x", [1], { id: {} }] }, [[[]], { own: { own: {} } }]]) {
    assert.deepEqual(normalizeBomCompareRuns(junk), [], `junk: ${JSON.stringify(junk)}`);
  }
});

test("withBomCompareRun adds a new run and replaces one with the same id", () => {
  const first = makeRun({ id: "r1" });
  const added = withBomCompareRun([first], makeRun({ id: "r2", createdAt: "2026-12-05T07:00:00.000Z" }));
  assert.deepEqual(added.map(entry => entry.id), ["r1", "r2"]);
  const changed = { ...LAYOUT, mapping: { ...LAYOUT.mapping, refs: 12 } };
  const replaced = withBomCompareRun(added, makeRun({ id: "r1", layout: changed }));
  assert.deepEqual(replaced.map(entry => entry.id), ["r1", "r2"], "no duplicate");
  assert.equal(replaced[0].layout.mapping.refs, 12);
});

test("sameBomCompareLayout and sameBomCompareCounts", () => {
  assert.equal(sameBomCompareLayout(null, null), true);
  assert.equal(sameBomCompareLayout(LAYOUT, null), false);
  assert.equal(sameBomCompareLayout(null, LAYOUT), false);
  assert.equal(sameBomCompareLayout(LAYOUT, structuredClone(LAYOUT)), true);
  assert.equal(sameBomCompareLayout(LAYOUT, { ...LAYOUT, sheet: 1 }), false);
  assert.equal(sameBomCompareLayout(LAYOUT, { ...LAYOUT, mapping: { ...LAYOUT.mapping, headerRow: 5 } }), false);
  for (const field of ["partNumber", "mpn", "manufacturer", "description", "qty", "refs"]) {
    assert.equal(sameBomCompareLayout(LAYOUT, { ...LAYOUT, mapping: { ...LAYOUT.mapping, [field]: 20 } }), false, field);
  }
  const counts = { toLook: 1, same: 2, ownRefs: 3, nvRefs: 4 };
  assert.equal(sameBomCompareCounts(counts, { ...counts }), true);
  for (const field of Object.keys(counts)) assert.equal(sameBomCompareCounts(counts, { ...counts, [field]: 9 }), false, field);
});

test("findBomCompareRun gives the newest run of a pair, findBomCompareFile the stored file of a side", () => {
  const runs = normalizeBomCompareRuns([
    makeRun({ id: "r1", createdAt: "2026-12-01T00:00:00.000Z" }),
    makeRun({ id: "r2", createdAt: "2026-12-03T00:00:00.000Z", nv: stored("nv", "nv_demo_plm_v2.xlsx", "nv-hash-2") }),
    makeRun({ id: "r3", createdAt: "2026-12-04T00:00:00.000Z" }),
  ]);
  assert.equal(findBomCompareRun(runs, "own-hash-1", "nv-hash-1")?.id, "r3");
  assert.equal(findBomCompareRun(runs, "own-hash-1", "nv-hash-2")?.id, "r2");
  assert.equal(findBomCompareRun(runs, "own-hash-1", "nv-hash-9"), undefined);
  assert.equal(findBomCompareRun([], "own-hash-1", "nv-hash-1"), undefined);
  assert.deepEqual(findBomCompareFile(runs, "own", "own-hash-1"), runs[2].own);
  assert.equal(findBomCompareFile(runs, "nv", "nv-hash-2")?.name, "nv_demo_plm_v2.xlsx");
  assert.equal(findBomCompareFile(runs, "nv", "own-hash-1"), undefined, "a hash of the other side is not this side's file");
  assert.equal(findBomCompareFile(runs, "own", "unknown"), undefined);
});

test("run time, label and record are in Taipei time", () => {
  assert.equal(bomCompareRunTime("2026-12-05T06:20:00.000Z"), "12/05 14:20");
  assert.equal(bomCompareRunTime("2026-12-05T17:30:00.000Z"), "12/06 01:30", "past midnight in Taipei");
  assert.equal(bomCompareRunTime("2026-12-31T16:05:00.000Z"), "01/01 00:05");

  // 2026-12-07: a new own BOM looked like nothing had happened, because the line named only the NV file. The line says
  // which file the comparison brought in, against the one before it.
  const label = bomCompareRunLabel(makeRun(), 1);
  assert.equal(label, ["第 1 次", "12/05 14:20", "第一次比對", "12 組要看", "Operator 7"].join("　"));
  assert.equal(bomCompareRunLabel(makeRun({ by: "" }), 1), ["第 1 次", "12/05 14:20", "第一次比對", "12 組要看"].join("　"));
  const before = makeRun({ id: "r0", createdAt: "2026-12-04T06:20:00.000Z" });
  const newOwn = makeRun({ own: stored("own", "demo_board_v2.BOM", "own-hash-2") });
  assert.equal(bomCompareRunLabel(newOwn, 2, before), ["第 2 次", "12/05 14:20", "換了我的 BOM：demo_board_v2.BOM", "12 組要看", "Operator 7"].join("　"));
  const newNv = makeRun({ nv: stored("nv", "nv_demo_plm_v2.xlsx", "nv-hash-2") });
  assert.equal(bomCompareRunLabel(newNv, 2, before), ["第 2 次", "12/05 14:20", "換了 NV 的 BOM：nv_demo_plm_v2.xlsx", "12 組要看", "Operator 7"].join("　"));
  const both = makeRun({ own: stored("own", "demo_board_v2.BOM", "own-hash-2"), nv: stored("nv", "nv_demo_plm_v2.xlsx", "nv-hash-2") });
  assert.equal(bomCompareRunLabel(both, 2, before), ["第 2 次", "12/05 14:20", "兩份檔案都換了", "12 組要看", "Operator 7"].join("　"));
  // A file renamed but holding the same content is the same file.
  const renamed = makeRun({ own: stored("own", "renamed.BOM", "own-hash-1") });
  assert.equal(bomCompareRunLabel(renamed, 2, before), ["第 2 次", "12/05 14:20", "同樣兩份檔案", "12 組要看", "Operator 7"].join("　"));

  assert.equal(bomCompareRunRecord(makeRun(), 3), "第 3 次，2026-12-05 14:20，Operator 7 上傳");
  const anonymous = bomCompareRunRecord(makeRun({ by: "" }), 3);
  assert.equal(anonymous, "第 3 次，2026-12-05 14:20");
  assert.ok(!anonymous.includes("上傳"));
});

test("applyBomCompareMarkPatches applies in order, stamps each, removes empty marks, never changes the input", () => {
  const marks = { keep: { ok: true, note: "", at: "2026-12-01T00:00:00.000Z", by: "Operator 9" }, gone: { ok: true, note: "", at: "2026-12-01T00:00:00.000Z" } };
  const before = structuredClone(marks);
  const next = applyBomCompareMarkPatches(marks, [
    { key: "k1", patch: { ok: true }, at: "2026-12-05T01:00:00.000Z", by: "Operator 7" },
    { key: "k1", patch: { note: "已確認" }, at: "2026-12-05T02:00:00.000Z", by: "Operator 9" },
    { key: "k2", patch: { note: "等回覆" }, at: "2026-12-05T03:00:00.000Z", by: "Operator 7" },
    { key: "gone", patch: { ok: false }, at: "2026-12-05T04:00:00.000Z", by: "Operator 7" },
  ]);
  assert.deepEqual(next, {
    keep: marks.keep,
    k1: { ok: true, note: "已確認", at: "2026-12-05T02:00:00.000Z", by: "Operator 9" },
    k2: { ok: false, note: "等回覆", at: "2026-12-05T03:00:00.000Z", by: "Operator 7" },
  });
  assert.deepEqual(marks, before, "the input is not mutated");
});

test("bomCompareFileHash: 32 hex chars, the same bytes give the same hash whatever the name", async () => {
  const one = await bomCompareFileHash(new File(["Part Number\tQuantity\r\nOWN-C-0001\t1"], "demo_board.BOM", { type: "text/plain" }));
  const two = await bomCompareFileHash(new File(["Part Number\tQuantity\r\nOWN-C-0001\t1"], "renamed.txt", { type: "application/octet-stream" }));
  const three = await bomCompareFileHash(new Blob(["Part Number\tQuantity\r\nOWN-C-0001\t2"]));
  assert.match(one, /^[0-9a-f]{32}$/);
  assert.equal(one, two);
  assert.equal(await bomCompareFileHash(new Blob(["Part Number\tQuantity\r\nOWN-C-0001\t1"])), one);
  assert.notEqual(one, three);
});

test("bomCompareStamp: always different, sorts by time", () => {
  const many = Array.from({ length: 500 }, () => bomCompareStamp());
  assert.equal(new Set(many).size, many.length);
  for (const stamp of many) assert.match(stamp, /^[0-9a-z]{9}-[0-9a-z]{6,}$/);
  const realNow = Date.now;
  try {
    Date.now = () => 1_000;
    const early = bomCompareStamp();
    Date.now = () => 1_800_000_000_000;
    const late = bomCompareStamp();
    assert.ok(early < late, `${early} sorts before ${late}`);
    Date.now = () => 1_800_000_000_001;
    assert.ok(late < bomCompareStamp());
  } finally { Date.now = realNow; }
});

test("paths: three segments under bom-compare/, neutral names, one folder per board", () => {
  assert.ok(bomCompareFilePath(BOARD, "own", "demo_board.BOM", "s1").endsWith("/s1-own.txt"));
  assert.equal(bomCompareFilePath(BOARD, "own", "demo_board.BOM", "s1"), "bom-compare/demo-board/s1-own.txt", "a plain board id is the folder");
  for (const [name, ending] of [["nv_demo_plm.xlsx", "xlsx"], ["nv_demo_plm.XLS", "xls"], ["nv_demo.Csv", "csv"], ["nv_demo.TSV", "tsv"], ["nv_demo_plm.xlsm", "txt"], ["nv_demo_plm", "txt"], ["nv.demo.bom", "txt"]]) {
    assert.ok(bomCompareFilePath(BOARD, "nv", name, "s2").endsWith(`/s2-nv.${ending}`), name);
  }
  assert.ok(bomCompareFilePath(BOARD, "own", "demo.xlsx", "s3").endsWith("/s3-own.txt"), "the own side is always text");

  const ids = [BOARD, SERIES, "板子一", "板子二", "..", "a/b", "../..", "/", ""];
  for (const id of ids) {
    const paths = [bomCompareFilePath(id, "own", "demo_board.BOM", "s1"), bomCompareFilePath(id, "nv", "nv_demo_plm.xlsx", "s1"), bomCompareIndexPath(id), bomCompareMarksPath(id)];
    for (const path of paths) {
      const parts = path.split("/");
      assert.equal(parts.length, 3, `${id}: ${path}`);
      assert.equal(parts[0], "bom-compare");
      assert.ok(parts.every(part => part && part !== "." && part !== ".."), `${id}: ${path}`);
      assert.ok(!path.includes("demo_board") && !path.includes("nv_demo_plm"), "the user's file name is not in the path");
    }
  }
  const folderOf = id => bomCompareIndexPath(id).split("/")[1];
  const folders = [SERIES, "板子一", "板子二"].map(folderOf);
  for (const name of folders) assert.match(name, /^[A-Za-z0-9_-]+$/);
  assert.equal(new Set(folders).size, 3);
  assert.deepEqual([SERIES, "板子一", "板子二"].map(folderOf), folders, "stable across calls");
  assert.equal(folderOf(BOARD), BOARD);
  for (const id of ["..", "a/b"]) assert.match(folderOf(id), /^[A-Za-z0-9_-]+$/);
});

test("paths pass the file store's insert policy", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261029030230_material_spec_multi_file_formats.sql", import.meta.url), "utf8");
  const policy = sql.split('alter policy "material-spec-documents-insert"')[1].split(");")[0];
  const shape = new RegExp(/name ~ '([^']+)'/.exec(policy)[1]);
  const ending = new RegExp(/name ~\* '([^']+)'/.exec(policy)[1], "i");
  for (const id of [BOARD, SERIES, "板子一"]) {
    const paths = [
      bomCompareIndexPath(id), bomCompareMarksPath(id), bomCompareFilePath(id, "own", "demo_board.BOM", "s1"),
      ...["nv_demo_plm.xlsx", "nv_demo_plm.xls", "nv_demo_plm.csv", "nv_demo_plm.xlsm"].map(name => bomCompareFilePath(id, "nv", name, "s1")),
    ];
    for (const path of paths) {
      assert.match(path, shape, path);
      assert.match(path, ending, path);
    }
  }
});

/** A file store that lives in memory, with a log of every call and hooks to make it fail or race. */
function memoryBucket() {
  const objects = new Map(), log = [];
  const hooks = { failUpload: null, failDownload: null, afterUpload: null };
  const bucket = {
    async upload(path, body, options) {
      log.push({ op: "upload", path, options });
      const failure = hooks.failUpload?.(path);
      if (failure) return { error: failure };
      if (objects.has(path) && !options.upsert) return { error: { message: "The resource already exists", statusCode: "409" } };
      objects.set(path, new Uint8Array(await body.arrayBuffer()));
      hooks.afterUpload?.(path);
      return { error: null };
    },
    async download(path, fresh) {
      log.push({ op: "download", path, fresh });
      const failure = hooks.failDownload?.(path);
      if (failure) return { data: null, error: failure };
      if (!objects.has(path)) return { data: null, error: { message: "Object not found", status: 400, statusCode: "404" } };
      return { data: new Blob([objects.get(path)]), error: null };
    },
  };
  const put = (path, value) => objects.set(path, new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)));
  const read = path => JSON.parse(new TextDecoder().decode(objects.get(path)));
  let count = 0;
  const store = createBomCompareStore(() => bucket, () => `stamp${++count}`);
  return { store, objects, log, hooks, put, read, uploads: path => log.filter(entry => entry.op === "upload" && entry.path === path) };
}

const INDEX = bomCompareIndexPath(BOARD), MARKS = bomCompareMarksPath(BOARD);

test("store load: nothing saved gives an empty board, both lists read fresh", async () => {
  const memory = memoryBucket();
  assert.deepEqual(await memory.store.load(BOARD), { runs: [], marks: {} });
  const reads = memory.log.filter(entry => entry.op === "download");
  assert.deepEqual(reads.map(entry => entry.path).sort(), [INDEX, MARKS].sort());
  assert.ok(reads.every(entry => entry.fresh === true));
});

test("store load: unreadable lists are empty, a real download error rejects", async () => {
  const memory = memoryBucket();
  memory.put(INDEX, "{half a fi");
  memory.put(MARKS, "not json at all");
  assert.deepEqual(await memory.store.load(BOARD), { runs: [], marks: {} });
  memory.hooks.failDownload = () => ({ message: "Failed to fetch" });
  await assert.rejects(memory.store.load(BOARD), /Failed to fetch/);
});

test("store putFile: one upload that never overwrites, the user's name kept, a neutral path", async () => {
  const memory = memoryBucket();
  const file = new File(["Part Number\tQuantity"], "demo_board.BOM", { type: "text/plain" });
  const saved = await memory.store.putFile(BOARD, "own", file, "own-hash-1");
  assert.deepEqual(saved, { name: "demo_board.BOM", path: "bom-compare/demo-board/stamp1-own.txt", size: file.size, hash: "own-hash-1" });
  const uploads = memory.log.filter(entry => entry.op === "upload");
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].options.upsert, false);
  assert.equal(new TextDecoder().decode(memory.objects.get(saved.path)), "Part Number\tQuantity");

  const big = { name: "nv_demo_plm.xlsx", size: BOM_COMPARE_FILE_LIMIT + 1, type: "application/vnd.ms-excel" };
  await assert.rejects(memory.store.putFile(BOARD, "nv", big, "nv-hash-1"));
  assert.equal(memory.log.filter(entry => entry.op === "upload").length, 1, "nothing uploaded for a file over the limit");

  memory.hooks.failUpload = () => ({ message: "new row violates row-level security policy" });
  await assert.rejects(memory.store.putFile(BOARD, "nv", new File(["x"], "nv_demo_plm.xlsx"), "nv-hash-1"), /row-level security/);
});

test("store saveRun: decides from the list as stored now and keeps a colleague's run", async () => {
  const memory = memoryBucket();
  const colleague = makeRun({ id: "theirs", createdAt: "2026-12-04T00:00:00.000Z", by: "Operator 9" });
  memory.put(INDEX, { version: 1, runs: [colleague] });
  const ours = makeRun({ id: "ours" });
  let seen;
  const result = await memory.store.saveRun(BOARD, latest => { seen = latest; return ours; });
  assert.deepEqual(seen.map(entry => entry.id), ["theirs"]);
  assert.deepEqual(result.runs.map(entry => entry.id), ["theirs", "ours"]);
  assert.deepEqual(result.run, ours);
  assert.deepEqual(normalizeBomCompareRuns(memory.read(INDEX)), result.runs, "what came back is what is stored");
  const write = memory.uploads(INDEX)[0];
  assert.equal(write.options.upsert, true);
  assert.equal(write.options.cacheControl, "0");

  const changed = makeRun({ id: "ours", layout: { ...LAYOUT, mapping: { ...LAYOUT.mapping, refs: 12 } } });
  const again = await memory.store.saveRun(BOARD, () => changed);
  assert.deepEqual(again.runs.map(entry => entry.id), ["theirs", "ours"]);
  assert.equal(normalizeBomCompareRuns(memory.read(INDEX))[1].layout.mapping.refs, 12);
});

test("store saveRun: a stale write landing right after ours is repaired", async () => {
  const memory = memoryBucket();
  const colleague = makeRun({ id: "theirs", createdAt: "2026-12-04T00:00:00.000Z", by: "Operator 9" });
  let once = true;
  memory.hooks.afterUpload = path => { if (path === INDEX && once) { once = false; memory.put(INDEX, { version: 1, runs: [colleague] }); } };
  const result = await memory.store.saveRun(BOARD, () => makeRun({ id: "ours" }));
  assert.deepEqual(result.runs.map(entry => entry.id), ["theirs", "ours"]);
  assert.deepEqual(normalizeBomCompareRuns(memory.read(INDEX)).map(entry => entry.id), ["theirs", "ours"]);
  assert.equal(memory.uploads(INDEX).length, 2);
});

test("store saveRun: a write that is always lost rejects after a few rounds", async () => {
  const memory = memoryBucket();
  const colleague = makeRun({ id: "theirs", by: "Operator 9" });
  memory.hooks.afterUpload = path => { if (path === INDEX) memory.put(INDEX, { version: 1, runs: [colleague] }); };
  await assert.rejects(memory.store.saveRun(BOARD, () => makeRun({ id: "ours" })));
  const rounds = memory.uploads(INDEX).length;
  assert.ok(rounds >= 1 && rounds <= 3, `${rounds} writes`);
});

test("store saveMarks: applied on the freshest marks, stale overwrites repaired, later changes by others accepted", async () => {
  const memory = memoryBucket();
  const theirs = { ok: true, note: "", at: "2026-12-05T00:00:00.000Z", by: "Operator 9" };
  memory.put(MARKS, { version: 1, marks: { other: theirs } });
  const saved = await memory.store.saveMarks(BOARD, [{ key: "k1", patch: { ok: true, note: "看過" }, at: "2026-12-05T01:00:00.000Z", by: "Operator 7" }]);
  const ours = { ok: true, note: "看過", at: "2026-12-05T01:00:00.000Z", by: "Operator 7" };
  assert.deepEqual(saved, { other: theirs, k1: ours });
  assert.deepEqual(memory.read(MARKS).marks, saved);
  assert.equal(memory.uploads(MARKS)[0].options.upsert, true);

  // A stale write right after ours.
  let once = true;
  memory.hooks.afterUpload = path => { if (path === MARKS && once) { once = false; memory.put(MARKS, { version: 1, marks: { other: theirs, k1: ours } }); } };
  const repaired = await memory.store.saveMarks(BOARD, [{ key: "k2", patch: { note: "等回覆" }, at: "2026-12-05T02:00:00.000Z", by: "Operator 7" }]);
  assert.deepEqual(Object.keys(repaired).sort(), ["k1", "k2", "other"]);
  assert.deepEqual(Object.keys(memory.read(MARKS).marks).sort(), ["k1", "k2", "other"]);

  // Someone else changed the same key later than our patch.
  const newer = { ok: false, note: "NV 改了", at: "2026-12-05T09:00:00.000Z", by: "Operator 9" };
  memory.hooks.afterUpload = path => {
    if (path === MARKS) { const now = memory.read(MARKS).marks; memory.put(MARKS, { version: 1, marks: { ...now, k1: newer } }); }
  };
  const accepted = await memory.store.saveMarks(BOARD, [{ key: "k1", patch: { note: "改留言" }, at: "2026-12-05T03:00:00.000Z", by: "Operator 7" }]);
  assert.deepEqual(accepted.k1, newer);
  assert.deepEqual(memory.read(MARKS).marks.k1, newer, "their later change is not overwritten");

  // Untick with no note removes the key.
  memory.hooks.afterUpload = null;
  const removed = await memory.store.saveMarks(BOARD, [{ key: "other", patch: { ok: false }, at: "2026-12-05T10:00:00.000Z", by: "Operator 7" }]);
  assert.ok(!("other" in removed));
  assert.ok(!("other" in memory.read(MARKS).marks));
});

test("store getFile: the stored bytes, a plain message when the file is gone", async () => {
  const memory = memoryBucket();
  const saved = await memory.store.putFile(BOARD, "nv", new File(["a,b,c"], "nv_demo_plm.csv", { type: "text/csv" }), "nv-hash-1");
  assert.equal(await (await memory.store.getFile(saved)).text(), "a,b,c");
  await assert.rejects(memory.store.getFile({ ...saved, path: "bom-compare/demo-board/missing-nv.csv" }), error => {
    assert.ok(error.message.includes("nv_demo_plm.csv") && error.message.includes("已經不在系統裡"), error.message);
    return true;
  });
  memory.hooks.failDownload = () => ({ message: "Internal server error", statusCode: "500" });
  await assert.rejects(memory.store.getFile(saved), /Internal server error/);
});

test("sayBomCompareStoreFailure says what happened in plain words", () => {
  const doing = "把這次比對存進這個板子";
  const say = error => sayBomCompareStoreFailure(error, doing);
  const cases = [
    [new Error("new row violates row-level security policy"), "編輯權限"],
    [{ message: "403 Forbidden" }, "編輯權限"],
    [new Error("payload too large"), "50 MB"],
    [new Error("連線逾時"), "等太久"],
    [new Error("Failed to fetch"), "連不上"],
    [{ message: "JWT expired" }, "登入已經過期"],
    [new Error("「demo_board.BOM」已經不在系統裡"), "再放進來"],
    [new Error("something odd"), "（something odd）"],
  ];
  for (const [error, words] of cases) {
    const said = say(error);
    assert.ok(said.startsWith(doing), said);
    assert.ok(said.includes(words), `${error.message}: ${said}`);
  }
  assert.ok(say(new Error("something odd")).includes("請再試一次"));
  for (const nothing of [null, undefined, {}]) {
    const said = say(nothing);
    assert.ok(said.startsWith(doing) && said.includes("請再試一次"), said);
  }
});
