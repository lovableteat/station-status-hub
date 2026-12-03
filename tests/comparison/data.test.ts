import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import JSZip from "jszip";
import { addRevisionFiles, filePath, inspectRevision, readRevision, removeRevisionFile, revisionProgress, roleMismatch, sameRevisionSources, selectedRevisionFiles, validateRevision } from "../../src/components/comparison/files.ts";
import { exportBackup, importBackup } from "../../src/components/comparison/backup.ts";
import { listSessions, parseSessionSnapshot, readLibrary, saveLibrary, saveSession } from "../../src/components/comparison/storage.ts";
import type { ComparisonSession } from "../../src/components/comparison/types.ts";

const MiB = 1024 * 1024;

test("new backups keep both original findings when their tool IDs coincide", async () => {
  const snapshot = session();
  const { result } = snapshot;
  result.wordingMode = "zh";
  result.pdfWording = "no-cjk";
  result.source = { a: "Paper/Before", b: "Paper/After", generated: result.meta.generated };
  result.findings = [{ id: "DRC-123ABC", title: "first original" }, { id: "DRC-123ABC", title: "second original" }];
  result.findingWording = [
    { index: 1, tag: "請修改", title: "移除測試短路", detail: "測試線分開。" },
    { index: 0, tag: "請確認", title: "確認測試接腳", detail: "核對接腳用途。" },
  ];
  const backup = await exportBackup(snapshot);
  assert.deepEqual(await importBackup(new File([backup], "paper.autocheck.zip")), snapshot);
  assert.throws(() => parseSessionSnapshot({ ...snapshot, result: {
    ...result, findingWording: [result.findingWording![0], result.findingWording![0]],
  } }), /顯示文字/);
});

function input(path: string, size = 4): File {
  return { name: path.split("/").at(-1), webkitRelativePath: path, size, arrayBuffer: async () => new ArrayBuffer(size) } as File;
}

function revision(): File[] {
  return ["pstxnet.dat", "pstxprt.dat", "pstchip.dat", "bom.csv", "schematic.pdf"].map(name => input(`board/${name}`));
}

function session(): ComparisonSession {
  return {
    version: 1, projectName: "PDB", id: JSON.stringify(["PDB", "A", "B"]), savedAt: "2026-10-12T01:00:00.000Z",
    result: {
      meta: { tool_version: "1", generated: "2026-10-12 09:00:00", a: { label: "A", sources: [] }, b: { label: "B", sources: [] } },
      findings: [], rows: [{ key: "RULE|U1", gid: "DRC-1", category: "DRC", rule: "RULE", severity: "WARN", status: "OPEN", page: 1, page_title: "Power", refdes: ["U1"], pins: ["U1.1"], nets: ["VCC"], title: "Check", detail: "detail", related: [], dest: "RULE_U1" }],
      overview: [], capRows: [], railTodo: [], railDomain: [], powerTree: {}, powerTreeA: {}, i2cMap: {}, i2cMapA: {}, inputIssues: [], warnings: [], library: [],
      artifacts: [{ key: "report", name: "報告.pdf", mime: "application/pdf", bytes: new TextEncoder().encode("%PDF-1.7\n").buffer }],
    },
    replies: { "RULE|U1": { disp: "確認", owner: "RD", target_rev: "C", note: "check", filled: "2026-10-12" } },
    history: [{ key: "RULE|U1", field: "owner", old: "", value: "RD", at: "2026-10-12T01:00:00.000Z" }],
  };
}

test("recognizes original loader roles and excludes generated PDFs and declared I2C BOM candidates", () => {
  const files = [...revision().filter(file => !/\.(csv|pdf)$/.test(file.name)), input("board/ERP.xlsx"), input("board/main.dsn"), input("board/main.pdf"), input("board/AutoCheck.pdf"), input("board/i2c_map_declared.csv")];
  const inventory = inspectRevision(files);
  assert.equal(inventory.roles.pstxnet.length, 1);
  assert.equal(inventory.roles.bom[0].name, "ERP.xlsx");
  assert.equal(inventory.roles.pdf[0].name, "main.pdf");
  assert.equal(inventory.ignored, 1);
  assert.equal(inventory.roles.i2c_declared[0].name, "i2c_map_declared.csv");
  assert.deepEqual(validateRevision(inventory, {}), []);
});

test("blocks missing netlists and requires choosing among role candidates", async () => {
  assert.match(validateRevision(inspectRevision([input("pstxnet.dat")]), {}).join(" "), /pstxprt/);
  const inventory = inspectRevision([...revision(), input("other/pstxnet.dat")]);
  assert.match(validateRevision(inventory, {}).join(" "), /pstxnet/);
  const chosen = { pstxnet: "other/pstxnet.dat" };
  assert.deepEqual(validateRevision(inventory, chosen), []);
  const read = await readRevision(inventory, chosen);
  assert.equal(read.length, 5);
  assert.equal(read[0].path, "other/pstxnet.dat");
  assert.equal(read[0].bytes.byteLength, 4);
  assert.match(validateRevision(inventory, { pstxnet: "missing.dat" }).join(" "), /不存在/);
});

test("requires precisely the three netlists and allows omitting each optional file", async () => {
  const complete = revision();
  for (const name of ["pstxnet.dat", "pstxprt.dat", "pstchip.dat"]) {
    const missing = inspectRevision(complete.filter(file => file.name !== name));
    assert.match(validateRevision(missing).join(" "), /缺少/);
    await assert.rejects(() => readRevision(missing), /缺少/);
  }
  const inventory = inspectRevision([...complete, input("board/main.dsn"), input("board/readme.md")]);
  const read = await readRevision(inventory, { dsn: "" });
  assert.equal(read.length, 5);
  assert.ok(read.some(file => file.path === "board/bom.csv"));
  assert.ok(read.some(file => file.path === "board/schematic.pdf"));
  assert.ok(!read.some(file => file.path.endsWith(".dsn") || file.path.endsWith(".md")));
  for (const role of ["bom", "pdf"] as const) {
    assert.deepEqual(validateRevision(inventory, { [role]: "" }), []);
    assert.equal((await readRevision(inventory, { [role]: "" })).length, 5);
  }
  assert.equal(filePath({ name: "pstchip.dat" } as File), "pstchip.dat");
});

test("ambiguous optional BOMs and PDFs can be omitted or explicitly selected and cannot fill DAT slots", async () => {
  const inventory = inspectRevision([...revision(), input("board/other.csv"), input("board/other.pdf"), input("board/bom.dat"), input("board/pdf.dat")]);
  assert.equal(inventory.roles.bom.length, 2);
  assert.equal(inventory.roles.pdf.length, 2);
  assert.deepEqual(validateRevision(inventory), []);
  assert.deepEqual((await readRevision(inventory)).map(f => f.path), ["board/pstxnet.dat", "board/pstxprt.dat", "board/pstchip.dat"]);
  const selected = { bom: "board/other.csv", pdf: "board/other.pdf" };
  assert.deepEqual(validateRevision(inventory, selected), []);
  const read = await readRevision(inventory, selected);
  assert.equal(read.length, 5);
  assert.ok(read.some(file => file.path === selected.bom));
  assert.ok(read.some(file => file.path === selected.pdf));
});

test("rejects unsafe and case-insensitive duplicate input paths", async () => {
  for (const path of ["../pstxnet.dat", "/pstxnet.dat", "C:/pstxnet.dat", "a/../pstxnet.dat", "a\\pstxnet.dat", "a//pstxnet.dat", "./pstxnet.dat"]) {
    const inventory = inspectRevision([...revision(), input(path)]);
    assert.ok(validateRevision(inventory, {}).length, path);
    await assert.rejects(readRevision(inventory, {}), /路徑/);
  }
  const duplicate = inspectRevision([...revision(), input("BOARD/PSTXNET.DAT")]);
  assert.match(validateRevision(duplicate, { pstxnet: "board/pstxnet.dat" }).join(" "), /重複/);
});

test("worker preflight counts only selected sources without reading file buffers", () => {
  let reads = 0;
  const files = [...revision(), input("board/other.csv"), input("board/main.dsn"), input("board/notes.txt")];
  for (const file of files) file.arrayBuffer = async () => { reads++; throw new Error("Preflight must not read file bytes"); };
  const selected = selectedRevisionFiles(inspectRevision(files), { bom: "board/other.csv", dsn: "" });
  assert.equal(selected.length, 5);
  assert.ok(selected.some(file => filePath(file) === "board/other.csv"));
  assert.ok(!selected.some(file => /bom\.csv|main\.dsn|notes\.txt/.test(filePath(file))));
  assert.equal(reads, 0);
});

test("unrelated and unselected files in a picked folder never block the run and are never read", async () => {
  // A real version folder also holds board files, archives and datasheets: none of them is sent to the engine.
  const extras = [
    [input("board/layout.brd", 64 * MiB + 1)],
    [1, 2, 3].map(n => input(`board/gerber${n}.zip`, 48 * MiB)),
    Array.from({ length: 1000 }, (_, n) => input(`board/log/${n}.log`)),
    [input("board/datasheets/big.pdf", 64 * MiB + 1)],
  ];
  for (const extra of extras) {
    for (const file of extra) file.arrayBuffer = async () => { throw new Error("A file that is not selected must not be read"); };
    const inventory = inspectRevision([...revision(), ...extra]);
    const selected = extra.some(file => file.name.endsWith(".pdf")) ? { pdf: "board/schematic.pdf" } : {};
    assert.deepEqual(validateRevision(inventory, selected), []);
    assert.equal((await readRevision(inventory, selected)).length, 5);
  }
});

test("bounds every file that is actually selected before reading it", async () => {
  const oversized = [...revision().filter(file => file.name !== "schematic.pdf"), input("board/schematic.pdf", 64 * MiB + 1)];
  assert.match(validateRevision(inspectRevision(oversized)).join(" "), /schematic\.pdf：單一檔案不可超過 64 MiB/);
  const heavy = [...revision().filter(file => !/bom\.csv|schematic\.pdf/.test(file.name)), input("board/bom.csv", 60 * MiB), input("board/schematic.pdf", 60 * MiB), input("board/main.dsn", 60 * MiB)];
  assert.match(validateRevision(inspectRevision(heavy)).join(" "), /合計不可超過 128 MiB/);
  for (const files of [oversized, heavy]) {
    for (const file of files) file.arrayBuffer = async () => { throw new Error("Preflight must not read file bytes"); };
    await assert.rejects(readRevision(inspectRevision(files), {}), /MiB/);
  }
});

test("files picked one batch at a time add up instead of replacing each other", () => {
  let value = { files: [] as File[], selected: {} };
  value = addRevisionFiles(value, ["pstxnet.dat", "pstxprt.dat", "pstchip.dat"].map(name => input(name)));
  assert.deepEqual(revisionProgress(value), { ready: 3, total: 3 });
  value = addRevisionFiles(value, [input("bom.csv")]);
  value = addRevisionFiles(value, [input("schematic.pdf")]);
  assert.deepEqual(revisionProgress(value), { ready: 3, total: 3 });
  assert.deepEqual(validateRevision(inspectRevision(value.files), value.selected), []);
  // A new file for a filled slot takes the slot and lets go of the old file, so no second candidate is left to choose from.
  value = addRevisionFiles(value, [input("revB/schematic.pdf")]);
  assert.equal(value.selected.pdf, "revB/schematic.pdf");
  assert.deepEqual(inspectRevision(value.files).roles.pdf.map(filePath), ["revB/schematic.pdf"]);
  assert.deepEqual(validateRevision(inspectRevision(value.files), value.selected), []);
  // The same path replaces the old copy.
  const again = input("bom.csv", 9);
  value = addRevisionFiles(value, [again]);
  assert.equal(value.files.filter(file => file.name === "bom.csv").length, 1);
  assert.equal(value.files.find(file => file.name === "bom.csv"), again);
});

test("adding to a folder keeps its other candidates and several new files for one slot ask for a choice", () => {
  const folder = { files: [...revision(), input("board/datasheets/u1.pdf")], selected: { pdf: "board/schematic.pdf" } };
  const replaced = addRevisionFiles(folder, [input("new.pdf")]);
  assert.equal(replaced.selected.pdf, "new.pdf");
  assert.deepEqual(inspectRevision(replaced.files).roles.pdf.map(filePath).sort(), ["board/datasheets/u1.pdf", "new.pdf"]);
  const ambiguous = addRevisionFiles({ files: revision(), selected: {} }, [input("x.pdf"), input("y.pdf")]);
  assert.equal(ambiguous.selected.pdf, undefined);
  assert.deepEqual(validateRevision(inspectRevision(ambiguous.files), ambiguous.selected), []);
  assert.equal(selectedRevisionFiles(inspectRevision(ambiguous.files), ambiguous.selected).some(file => file.name.endsWith(".pdf")), false);
  assert.deepEqual(revisionProgress(ambiguous), { ready: 3, total: 3 });
});

test("slot checks, removal and the same-folder warning describe what the panel shows", () => {
  assert.equal(roleMismatch("pstxnet", input("pstxnet.dat")), "");
  assert.match(roleMismatch("pstxnet", input("schematic.pdf")), /不能放在Netlist 連線資料.*pstxnet/);
  assert.match(roleMismatch("pdf", input("AutoCheck_EVT_vs_DVT.pdf")), /不以 AutoCheck 開頭/);
  assert.match(roleMismatch("bom", input("layout.brd")), /BOM 用料表/);
  const withDsn = { files: [...revision(), input("board/main.dsn")], selected: { dsn: "board/main.dsn" } };
  const removed = removeRevisionFile(withDsn, "board/main.dsn");
  assert.equal(removed.files.length, 5);
  assert.equal(removed.selected.dsn, undefined);
  assert.deepEqual(revisionProgress(removed), { ready: 3, total: 3 });
  const stamp = (files: File[], time: number) => files.map(file => Object.assign(file, { lastModified: time }));
  const a = { files: stamp(revision(), 1000), selected: {} };
  assert.equal(sameRevisionSources(a, { files: stamp(revision(), 1000), selected: {} }), true);
  assert.equal(sameRevisionSources(a, { files: stamp(revision(), 2000), selected: {} }), false);
  assert.equal(sameRevisionSources(a, { files: [], selected: {} }), false);
});

test("long automatic names and the optional B schematic source flag survive a backup round trip", async () => {
  const saved = session();
  const a = "a".repeat(80), b = "b".repeat(80);
  saved.result.meta.a.label = a;
  saved.result.meta.b.label = b;
  saved.projectName = a + " → " + b;
  saved.id = JSON.stringify([saved.projectName, a, b]);
  for (const flag of [undefined, true, false]) {
    if (flag === undefined) delete saved.result.hasSchematicPdfB;
    else saved.result.hasSchematicPdfB = flag;
    const restored = await importBackup(await exportBackup(saved));
    assert.equal(restored.projectName, saved.projectName);
    assert.equal(restored.result.hasSchematicPdfB, flag);
  }
  assert.throws(() => parseSessionSnapshot({ ...saved, result: { ...saved.result, hasSchematicPdfB: "false" } }), /資料無效/);
});

test("validates complete snapshots and preserves replies for keys removed by a rerun", () => {
  const valid = session();
  valid.replies["OLD|U2"] = { disp: "", owner: "old", target_rev: "", note: "", filled: "" };
  assert.equal(parseSessionSnapshot(valid).replies["OLD|U2"].owner, "old");
});

test("rejects malformed or conflicting snapshot metadata, rows, replies, history and artifacts", () => {
  const changes: ((value: ComparisonSession) => void)[] = [
    value => { value.version = 2 as 1; },
    value => { value.id = "A_vs_B"; },
    value => { value.projectName = ""; },
    value => { value.savedAt = "not a date"; },
    value => { value.result.meta.b.label = ""; },
    value => { value.result.rows[0].page = -1; },
    value => { value.result.rows[0].category = ""; },
    value => { value.result.rows[0].category = "__proto__"; },
    value => { value.result.rows[0].status = "constructor"; },
    value => { value.result.rows.push(value.result.rows[0]); },
    value => { value.result.rows = Array(100001).fill(value.result.rows[0]); },
    value => { value.result.rows[0].pins = [3] as unknown as string[]; },
    value => { value.replies["RULE|U1"].owner = 4 as unknown as string; },
    value => { value.history[0].field = "script" as "owner"; },
    value => { value.result.artifacts[0].name = "../report.pdf"; },
    value => { value.result.artifacts[0].name = "report.js"; },
    value => { value.result.artifacts[0].mime = "text/html"; },
    value => { value.result.artifacts[0] = { key: "schematic", name: "payload.html", mime: "text/html", bytes: new TextEncoder().encode("<script>alert(1)</script>").buffer }; },
    value => { value.result.artifacts[0].bytes = {} as ArrayBuffer; },
    value => { delete (value.result as unknown as Record<string, unknown>).powerTreeA; },
  ];
  for (const change of changes) {
    const invalid = structuredClone(session());
    change(invalid);
    assert.throws(() => parseSessionSnapshot(invalid), /工作階段/);
  }
  assert.throws(() => parseSessionSnapshot(JSON.parse('{"__proto__": {"polluted": true}}')), /工作階段/);
});

test("only actual PDF artifacts can be used as the schematic navigation target", async () => {
  const valid = session();
  valid.result.artifacts[0].key = "schematic";
  valid.result.artifacts[0].bytes = new TextEncoder().encode("%PDF-1.7\n").buffer;
  assert.equal(parseSessionSnapshot(valid).result.artifacts[0].mime, "application/pdf");
  valid.result.artifacts[0].bytes = new TextEncoder().encode("<script>alert(1)</script>").buffer;
  assert.throws(() => parseSessionSnapshot(valid), /PDF/);
});

test("backup round trip retains reports, replies, history and project identity", async () => {
  const valid = session();
  valid.libraryYaml = "parts: []";
  const blob = await exportBackup(valid);
  const restored = await importBackup(new File([blob], "backup.zip"));
  assert.deepEqual(restored, valid);
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.ok(zip.file("session.json"));
  assert.ok(Object.keys(zip.files).some(path => path.startsWith("reports/") && path.endsWith(".pdf")));
});

test("re-exporting a legacy backup shortens recorded source paths in the metadata and text reports", async t => {
  const old = session();
  const marker = "synthetic-backup-source";
  const aPath = ["Q:", marker, "Design Folder", "pstxnet.dat"].join("\\");
  const bPath = ["", "", "fixture-host", marker, "rev-b", "schematic.pdf"].join("\\");
  const workA = ["", marker, "work", "a", "pstxnet.dat"].join("/");
  const folder = ["", marker, "work", "datasheets"].join("/");
  const declared = ["", marker, "work", "options", "declared.csv"].join("/");
  const attachmentOnly = ["", marker, "work", "reports", "notes.txt"].join("/");
  // Not recorded anywhere and not a Windows path: a hierarchical net name stays as written.
  const signal = "/QA_BLOCK/NET_A";
  const remote = "https://example.invalid/reports/notes.txt";
  const relative = "board/Netlist/pstxnet.dat";
  old.result.meta.a.sources = [{ path: aPath }, { path: relative }, { path: workA }];
  old.result.meta.b.sources = [{ path: bPath }];
  old.result.i2cMap.declared_file = declared;
  old.result.warnings = [`Read ${folder} for suggestions`, `Check ${signal}`];
  old.result.rows[0].detail = `Read "${aPath}"`;
  old.lastReviewKey = old.result.rows[0].key;

  const binary = Uint8Array.from(await readFile(new URL("fixtures/B/schematic.pdf", import.meta.url))).buffer;
  old.result.artifacts[0].bytes = binary;
  const textReports = [
    ["json", "application/json", JSON.stringify({ path: aPath, other: bPath, folder, remote, relative }),
      JSON.stringify({ path: "pstxnet.dat", other: "schematic.pdf", folder: "datasheets", remote, relative })],
    ["txt", "text/plain", `Source: ${attachmentOnly}\n${relative}\n${signal}\n`, `Source: reports/notes.txt\n${relative}\n${signal}\n`],
    ["csv", "text/csv", `\uFEFFSource,Link\r\n"${aPath}",${remote}\r\n`, `\uFEFFSource,Link\r\n"pstxnet.dat",${remote}\r\n`],
    ["html", "text/html", `<p>From ${folder}</p><a href="${bPath}#page=2">PDF</a><a href="${remote}">External</a>`,
      `<p>From datasheets</p><a href="schematic.pdf#page=2">PDF</a><a href="${remote}">External</a>`],
    ["drawio", "application/vnd.jgraph.mxfile", `<mxfile><diagram><mxGraphModel><root><object id="a" link="${declared}" /></root></mxGraphModel></diagram></mxfile>`,
      '<mxfile><diagram><mxGraphModel><root><object id="a" link="declared.csv" /></root></mxGraphModel></diagram></mxfile>'],
  ] as const;
  for (const [extension, mime, text] of textReports) {
    old.result.artifacts.push({ key: extension, name: `test.${extension}`, mime, bytes: new TextEncoder().encode(text).buffer });
  }

  // Build the old ZIP directly so the export function under test cannot sanitize the fixture.
  const legacy = new JSZip();
  const artifacts = old.result.artifacts.map(({ bytes, ...entry }, index) => {
    const path = `reports/${index}${entry.name.slice(entry.name.lastIndexOf("."))}`;
    legacy.file(path, bytes, { createFolders: false });
    return { ...entry, path };
  });
  legacy.file("session.json", JSON.stringify({ ...old, result: { ...old.result, artifacts } }));
  const imported = await importBackup(new File([await legacy.generateAsync({ type: "arraybuffer" })], "legacy.zip"));
  assert.deepEqual(imported, old);

  const exported = await exportBackup(imported);
  assert.deepEqual(imported, old, "export leaves the loaded snapshot intact");
  const archive = await JSZip.loadAsync(await exported.arrayBuffer());
  assert.ok(!(await archive.file("session.json")!.async("string")).includes(marker));
  const restored = await importBackup(new File([exported], "restored.zip"));
  assert.deepEqual(restored.result.meta.a.sources, [{ path: "pstxnet.dat" }, { path: relative }, { path: "pstxnet.dat" }]);
  assert.deepEqual(restored.result.meta.b.sources, [{ path: "schematic.pdf" }]);
  assert.equal(restored.result.i2cMap.declared_file, "declared.csv");
  assert.deepEqual(restored.result.warnings, ["Read datasheets for suggestions", `Check ${signal}`]);
  assert.equal(restored.result.rows[0].detail, 'Read "pstxnet.dat"');
  assert.deepEqual(restored.result.rows.map(row => row.key), imported.result.rows.map(row => row.key));
  assert.equal(restored.lastReviewKey, imported.lastReviewKey);
  assert.deepEqual(restored.replies, imported.replies);
  assert.deepEqual(restored.history, imported.history);
  assert.deepEqual(restored.result.artifacts.map(entry => entry.name), imported.result.artifacts.map(entry => entry.name));
  assert.deepEqual(restored.result.artifacts[0].bytes, binary);
  for (const [extension, , , expected] of textReports) {
    const { path } = artifacts.find(entry => entry.key === extension)!;
    const content = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await archive.file(path)!.async("uint8array"));
    assert.equal(content, expected, extension);
    assert.ok(!content.includes(marker));
  }
  t.diagnostic(`${restored.result.rows.length} tracking key, ${Object.keys(restored.replies).length} reply, ${restored.result.artifacts.length} reports through both imports`);
});

// Builds a backup ZIP without exportBackup, so the export under test cannot clean the fixture first.
async function legacyBackup(old: ComparisonSession) {
  const zip = new JSZip();
  const artifacts = old.result.artifacts.map(({ bytes, ...entry }, index) => {
    const path = `reports/${index}${entry.name.slice(entry.name.lastIndexOf("."))}`;
    zip.file(path, bytes, { createFolders: false });
    return { ...entry, path };
  });
  zip.file("session.json", JSON.stringify({ ...old, result: { ...old.result, artifacts } }));
  return { file: new File([await zip.generateAsync({ type: "arraybuffer" })], "legacy.zip"), artifacts };
}

const textOf = (bytes: ArrayBuffer | Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
const hits = (text: string, needle: string) => text.split(needle).length - 1;

test("backup export keeps hierarchical signal names word for word and still removes the recorded source folders (2026-12-04)", async t => {
  const old = session();
  const signal = "/QA_BLOCK/CARD_RST_03";
  const other = "/QA_BLOCK/SUB_7/CARD_EN";
  const workB = ["", "qa-run", "request-9", "b"].join("/");
  const driveA = ["Q:", "qa-src", "A board"].join("\\");
  old.result.meta.a.sources = [{ role: "pstxnet", path: `${driveA}\\pstxnet.dat`, sha256: "0" }];
  old.result.meta.b.sources = [{ role: "pstxnet", path: `${workB}/pstxnet.dat`, sha256: "1" }];
  old.result.warnings = [`Read ${workB}/pstxnet.dat for ${signal}`, `${signal} has no pull`];
  old.result.findings = [
    { id: "CTRL_PULL_NONE", title: `${signal}: no PU / PD`, detail: `net ${signal} leaves U7.3\nsee ${other}`, net: signal, nets: [signal] },
    { id: "CTRL_PULL_NONE", title: `${other}: no PU / PD`, detail: `net ${other} joins ${signal}`, net: other },
  ];
  old.result.findingWording = [
    { index: 0, tag: "請確認", title: `${signal} 沒有上拉或下拉`, detail: `線 ${signal} 從 U7.3 出板` },
    { index: 1, tag: "請確認", title: `${other} 沒有上拉或下拉`, detail: `線 ${other} 接到 ${signal}` },
  ];
  old.result.rows[0] = { ...old.result.rows[0], key: `CTRL_PULL_NONE|${signal}`, nets: [signal], title: `${signal}: no PU / PD`,
    detail: `net ${signal} leaves U7.3`, wording: { tag: "請確認", title: `${signal} 沒有上拉或下拉`, detail: `線 ${signal} 從 U7.3 出板` } };
  old.replies = { [old.result.rows[0].key]: old.replies["RULE|U1"] };
  old.history = [{ ...old.history[0], key: old.result.rows[0].key }];
  old.lastReviewKey = old.result.rows[0].key;
  const findingsJson = JSON.stringify({ source: `${workB}/pstxnet.dat`, findings: old.result.findings, wording: old.result.findingWording }, null, 1);
  const circuit = `Source: ${driveA}\\pstxnet.dat\r\nSource: ${workB}/pstxnet.dat\r\nU7.3 -> ${signal} (control)\r\n`;
  old.result.artifacts.push(
    { key: "json", name: "findings_A_vs_B.json", mime: "application/json", bytes: new TextEncoder().encode(findingsJson).buffer },
    { key: "circuit_b", name: "circuit_B.txt", mime: "text/plain", bytes: new TextEncoder().encode(circuit).buffer },
  );
  const before = { json: hits(findingsJson, signal), txt: hits(circuit, signal) };
  assert.deepEqual(before, { json: 8, txt: 1 });

  const { file, artifacts } = await legacyBackup(old);
  const imported = await importBackup(file);
  const exported = await exportBackup(imported);
  assert.deepEqual(imported, old, "export leaves the loaded snapshot intact");
  const archive = await JSZip.loadAsync(await exported.arrayBuffer());
  const report = async (key: string) => textOf(await archive.file(artifacts.find(entry => entry.key === key)!.path)!.async("uint8array"));
  const after = { json: hits(await report("json"), signal), txt: hits(await report("circuit_b"), signal) };
  t.diagnostic(`full signal name in findings JSON ${before.json} -> ${after.json}, in circuit TXT ${before.txt} -> ${after.txt}`);
  assert.deepEqual(after, before);

  const restored = await importBackup(new File([exported], "restored.zip"));
  assert.deepEqual(restored.result.findings, old.result.findings);
  assert.deepEqual(restored.result.findingWording, old.result.findingWording);
  assert.deepEqual(restored.result.rows, old.result.rows);
  assert.deepEqual(restored.result.warnings, [`Read pstxnet.dat for ${signal}`, `${signal} has no pull`]);
  assert.deepEqual(restored.result.meta.a.sources, [{ role: "pstxnet", path: "pstxnet.dat", sha256: "0" }]);
  assert.deepEqual(restored.result.meta.b.sources, [{ role: "pstxnet", path: "pstxnet.dat", sha256: "1" }]);
  assert.equal(await report("circuit_b"), `Source: pstxnet.dat\r\nSource: pstxnet.dat\r\nU7.3 -> ${signal} (control)\r\n`);
  assert.equal(JSON.parse(await report("json")).source, "pstxnet.dat");
  const metadata = await archive.file("session.json")!.async("string");
  for (const folder of ["qa-run", "qa-src", "A board"]) assert.equal(hits(metadata, folder), 0, folder);
  assert.deepEqual(restored.replies, old.replies);
  assert.deepEqual(restored.history, old.history);
});

test("a legacy source folder with spaces and brackets leaves none of its folder names in any attachment (2026-12-04)", async t => {
  const old = session();
  const marker = "QA_INNER_FOLDER_ONLY";
  const folderB = ["R:", "QA Share", "Rev (B)", marker].join("\\");
  const workA = ["", "qa-work", "request-4", "a"].join("/");
  old.result.meta.a.sources = [{ role: "pstxnet", path: `${workA}/pstxnet.dat`, sha256: "0" }];
  old.result.meta.b.sources = [{ role: "pstxnet", path: `${folderB}\\pstxnet.dat`, sha256: "1" }, { role: "bom", path: `${folderB}\\Parts (rev B).csv`, sha256: "2" }];
  old.result.warnings = [`B：這個標籤上次用的是另一個資料夾 (${folderB})，這次是 ${folderB}\\new；舊的圖已被這次覆蓋。`];
  old.result.rows[0].detail = `Read ${folderB}\\pstxnet.dat -> NET_X (pin 3)`;
  old.result.i2cMap = { declared_file: `${folderB}\\i2c_map_declared.csv` };
  const binary = Uint8Array.from(await readFile(new URL("fixtures/B/schematic.pdf", import.meta.url))).buffer;
  old.result.artifacts[0].bytes = binary;
  const texts: [string, string, string][] = [
    ["source", "application/json", JSON.stringify({ a: workA, b: folderB, generated: "2026-12-03 10:00:00" }, null, 1)],
    ["circuit_b", "text/plain", `Folder: ${folderB} (pstxnet.dat)\r\n${folderB}\\pstxprt.dat;NET_X\r\nescaped ${folderB.replaceAll("\\", "\\\\")}\\\\pstchip.dat\r\nU7.3 -> NET_X\r\n`],
    ["caps", "text/csv", `Source,Net\r\n"${folderB}\\Parts (rev B).csv",NET_X\r\n${workA}/pstxnet.dat,NET_Y\r\n`],
    ["i2c_html", "text/html", `<p>From ${folderB}\\i2c_map_declared.csv: NET_X</p><a href="${folderB.replaceAll("\\", "/")}/schematic.pdf#page=2">PDF</a>`],
  ];
  for (const [key, mime, text] of texts) {
    old.result.artifacts.push({ key, name: `${key}.${{ "application/json": "json", "text/plain": "txt", "text/csv": "csv", "text/html": "html" }[mime]}`, mime, bytes: new TextEncoder().encode(text).buffer });
  }
  const { file, artifacts } = await legacyBackup(old);
  const imported = await importBackup(file);
  const exported = await exportBackup(imported);
  assert.deepEqual(imported, old, "export leaves the loaded snapshot intact");
  const archive = await JSZip.loadAsync(await exported.arrayBuffer());
  const contents = new Map<string, string>();
  for (const entry of artifacts.slice(1)) contents.set(entry.key, textOf(await archive.file(entry.path)!.async("uint8array")));
  const metadata = await archive.file("session.json")!.async("string");
  let total = hits(metadata, marker);
  for (const text of contents.values()) total += hits(text, marker);
  t.diagnostic(`${marker} in session.json and ${contents.size} text attachments: ${total}`);
  for (const [name, text] of [["session.json", metadata], ...contents] as const) {
    for (const folder of [marker, "Rev (B)", "QA Share", "qa-work", "request-4"]) assert.equal(hits(text, folder), 0, `${name}: ${folder}`);
  }
  assert.equal(contents.get("circuit_b"), "Folder: . (pstxnet.dat)\r\npstxprt.dat;NET_X\r\nescaped pstchip.dat\r\nU7.3 -> NET_X\r\n");
  assert.equal(contents.get("caps"), 'Source,Net\r\n"Parts (rev B).csv",NET_X\r\npstxnet.dat,NET_Y\r\n');
  assert.equal(contents.get("i2c_html"), '<p>From i2c_map_declared.csv: NET_X</p><a href="schematic.pdf#page=2">PDF</a>');
  assert.deepEqual(JSON.parse(contents.get("source")!), { a: ".", b: ".", generated: "2026-12-03 10:00:00" });
  const restored = await importBackup(new File([exported], "restored.zip"));
  assert.equal(restored.result.rows[0].detail, "Read pstxnet.dat -> NET_X (pin 3)");
  assert.deepEqual(restored.result.warnings, ["B：這個標籤上次用的是另一個資料夾 (.)，這次是 new；舊的圖已被這次覆蓋。"]);
  assert.deepEqual(restored.result.meta.b.sources.map(source => source.path), ["pstxnet.dat", "Parts (rev B).csv"]);
  assert.equal(restored.result.i2cMap.declared_file, "i2c_map_declared.csv");
  assert.deepEqual(restored.result.rows.map(row => row.key), old.result.rows.map(row => row.key));
  assert.deepEqual(restored.replies, old.replies);
  assert.deepEqual(restored.history, old.history);
  assert.deepEqual(restored.result.artifacts[0].bytes, binary);
});

test("backup preserves all native DRAWIO comparison pages byte-for-byte alongside legacy reports and rejects altered MIME metadata", async () => {
  const valid = session();
  const legacy = structuredClone(valid.result.artifacts[0]);
  for (const [kind, revision] of [["power", "a"], ["power", "b"], ["i2c", "a"], ["i2c", "b"]] as const) {
    const key = `${kind}_drawio_${revision}`;
    const model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="U1" value="${kind} ${revision} · 電源 &amp; I²C" vertex="1" parent="1"><mxGeometry x="40" y="80" width="160" height="60" as="geometry"/></mxCell></root></mxGraphModel>`;
    const compressed = deflateRawSync(encodeURIComponent(model)).toString("base64");
    const xml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="AutoCheck" custom="${key}">\n<diagram id="compressed-page" name="壓縮電路頁">${compressed}</diagram>\n<diagram id="editable-page" name="另一頁">${model}</diagram>\n</mxfile>\n`;
    valid.result.artifacts.push({ key, name: `${key}.drawio`, mime: "application/vnd.jgraph.mxfile", bytes: new TextEncoder().encode(xml).buffer });
  }
  const blob = await exportBackup(valid);
  const restored = await importBackup(new File([blob], "native-drawio.autocheck.zip"));
  assert.deepEqual(restored, valid);
  assert.deepEqual(restored.result.artifacts[0], legacy, "existing PDF report remains unchanged");
  assert.deepEqual(restored.result.artifacts.slice(1).map(artifact => artifact.key), ["power_drawio_a", "power_drawio_b", "i2c_drawio_a", "i2c_drawio_b"]);
  for (const original of valid.result.artifacts.slice(1)) {
    const artifact = restored.result.artifacts.find(item => item.key === original.key)!;
    assert.equal(artifact.mime, "application/vnd.jgraph.mxfile");
    assert.deepEqual(new Uint8Array(artifact.bytes), new Uint8Array(original.bytes), `${original.key}: BOM, compressed pages and UTF-8 labels survive unchanged`);
  }
  const archive = await JSZip.loadAsync(await blob.arrayBuffer());
  assert.equal(Object.keys(archive.files).filter(path => path.endsWith(".drawio")).length, 4);
  const metadata = JSON.parse(await archive.file("session.json")!.async("string"));
  for (const original of valid.result.artifacts.slice(1)) {
    const altered = structuredClone(metadata);
    altered.result.artifacts.find((artifact: { key: string }) => artifact.key === original.key).mime = "text/xml";
    const zip = archive.clone().file("session.json", JSON.stringify(altered));
    await assert.rejects(importBackup(new File([await zip.generateAsync({ type: "uint8array" })], "wrong-drawio-mime.zip")), /MIME 與檔名不一致/);
  }
});

test("backup import rejects missing/unreferenced reports and sanitized traversal entries", async () => {
  const base = await JSZip.loadAsync(await (await exportBackup(session())).arrayBuffer());
  const reportPath = Object.keys(base.files).find(path => path.startsWith("reports/") && !base.files[path].dir)!;
  const missing = base.clone().remove(reportPath);
  await assert.rejects(importBackup(new File([await missing.generateAsync({ type: "uint8array" })], "missing.zip")), /報表/);
  const unknown = base.clone().file("reports/unknown.txt", "extra");
  await assert.rejects(importBackup(new File([await unknown.generateAsync({ type: "uint8array" })], "unknown.zip")), /報表/);
  const traversal = base.clone().file("../hidden.txt", "secret");
  await assert.rejects(importBackup(new File([await traversal.generateAsync({ type: "uint8array" })], "unsafe.zip")), /路徑/);
});

test("backup rejects archive size declarations, duplicate paths and unsupported payloads", async () => {
  const blob = await exportBackup(session());
  const oversized = { size: 128 * MiB + 1, arrayBuffer: async () => { throw new Error("must not read"); } } as File;
  await assert.rejects(importBackup(oversized), /128/);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let central = -1;
  for (let n = 0; n < bytes.length - 46; n++) if (view.getUint32(n, true) === 0x02014b50) { central = n; break; }
  assert.ok(central >= 0);
  view.setUint32(central + 24, 256 * MiB + 1, true);
  await assert.rejects(importBackup(new File([bytes], "bomb.zip")), /256/);
  const duplicates = new JSZip().file("reports/A.txt", "a").file("reports/a.txt", "b");
  await assert.rejects(importBackup(new File([await duplicates.generateAsync({ type: "uint8array" })], "duplicates.zip")), /重複/);
  await assert.rejects(importBackup(new File(["not zip"], "invalid.zip")), /備份/);
});

test("backup stops inflated entries at their declared size instead of accumulating undeclared bytes", async () => {
  const bytes = new Uint8Array(await (await exportBackup(session())).arrayBuffer());
  const view = new DataView(bytes.buffer);
  for (let n = 0; n < bytes.length - 46; n++) {
    if (view.getUint32(n, true) === 0x02014b50 && view.getUint32(n + 24, true) > 0) {
      view.setUint32(n + 24, 1, true);
      break;
    }
  }
  await assert.rejects(importBackup(new File([bytes], "hidden-size.zip")), /目錄宣告的大小/);
});

test("storage exposes browser failures and validates before attempting persistence", async () => {
  await assert.rejects(listSessions(""), /帳號/);
  await assert.rejects(listSessions("user-a"), /儲存/);
  await assert.rejects(saveSession("user-a", { ...session(), id: "wrong" }), /工作階段/);
  await assert.rejects(saveSession("user-a", session()), /儲存/);
});

test("independent I2C library persistence is account-scoped and bounded before browser writes", async () => {
  await assert.rejects(readLibrary(""), /帳號/);
  await assert.rejects(saveLibrary("user-a", "x".repeat(2 * MiB + 1)), /2 MiB/);
  await assert.rejects(saveLibrary("user-a", "字".repeat(MiB)), /2 MiB/);
  await assert.rejects(readLibrary("user-a"), /儲存/);
  await assert.rejects(saveLibrary("user-a", "parts: []"), /儲存/);
});
