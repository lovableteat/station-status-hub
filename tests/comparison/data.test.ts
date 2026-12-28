import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import JSZip from "jszip";
import { addRevisionFiles, filePath, inspectRevision, readRevision, removeRevisionFile, revisionProgress, roleMismatch, sameRevisionSources, selectedRevisionFiles, validateRevision } from "../../src/components/comparison/files.ts";
import { exportBackup, importBackup, recordedSourcePaths } from "../../src/components/comparison/backup.ts";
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
  const oversized = [...revision().filter(file => file.name !== "schematic.pdf"), input("board/schematic.pdf", 5 * 1024 * MiB + 1)];
  assert.match(validateRevision(inspectRevision(oversized)).join(" "), /schematic\.pdf：單一檔案不可超過 5 GiB/);
  const heavy = [...revision().filter(file => !/bom\.csv|schematic\.pdf/.test(file.name)), ...["bom.csv", "schematic.pdf", "main.dsn", "i2c_map_declared.csv"].map(name => input("board/" + name, 5 * 1024 * MiB))];
  assert.match(validateRevision(inspectRevision(heavy)).join(" "), /合計不可超過 16 GiB/);
  for (const files of [oversized, heavy]) {
    for (const file of files) file.arrayBuffer = async () => { throw new Error("Preflight must not read file bytes"); };
    await assert.rejects(readRevision(inspectRevision(files), {}), /GiB/);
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

// Builds a backup ZIP without exportBackup, so an older export's archive can be imported as it was written.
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

const bytesOf = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)];

// Made-up engineering text and made-up source folders, one of each kind the 2026-12-04 acceptance check used.
const SIGNAL = "/QA_BLOCK/CARD_RST_03";
const WIN = String.raw`X:\qa-run\Rev (B)\核對, 版本`;
const UNC = String.raw`\\qa-host\qa-share\Rev (B)`;
const POSIX = "/qa-run/request-9/b";
const LOSSLESS_CASES = [
  "/A/B",
  "/A/B/C",
  "/TOP_1/U2.7/SIG_N.03",
  "同句含 /OE、/RESET_N=0、/NC、3/4、/1.8V、/D+/D-",
  `接腳 ${SIGNAL}，見 U1.2`,
  "測點 C:/DOUT_N 與 I2C:/SDA/SCL",
  "https://example.invalid/qa-run/request-9/b/spec.pdf#page=3 then /A/B",
  "https://example.invalid/docs//qa-run/request-9/b/x.pdf",
  String.raw`${WIN}\sensor data (終).pdf`,
  String.raw`${UNC}\test.pdf`,
  "file://qa-host/qa-share/test.pdf",
  "file:///X:/qa-run/sensor%20rev.pdf#page=2",
  `${POSIX}/pstxnet.dat`,
  String.raw`${WIN}\sensor.pdf ; /A/B is low`,
  String.raw`來源為${WIN}\sensor.pdf；請核對 U1.2`,
  String.raw`樣品 "${WIN}\sensor.pdf then /A/B is low" OK`,
  `Read '${POSIX}/pstxnet.dat' then ${SIGNAL}`,
  `Read ${POSIX.toUpperCase()} during EMC; 訊號 ${POSIX.toUpperCase()}/RESET_N`,
  `Source: ${POSIX}/pstxnet.dat ; U7.3`,
  JSON.stringify({ source: String.raw`${WIN}\sensor.pdf`, unc: String.raw`${UNC}\test.pdf`, net: "/A/B", pin: "U1.2" }),
];

function legacySession(): ComparisonSession {
  const old = session();
  const lines = LOSSLESS_CASES;
  old.result.meta.a.sources = [{ role: "pstxnet", path: String.raw`${WIN}\pstxnet.dat`, sha256: "0" }, { role: "bom", path: "board/BOM (rev A).csv", sha256: "1" }];
  old.result.meta.b.sources = [{ role: "pstxnet", path: `${POSIX}/pstxnet.dat`, sha256: "2" }];
  old.result.i2cMap = { declared_file: String.raw`${UNC}\i2c_map_declared.csv` };
  old.result.warnings = [...lines];
  old.result.findings = lines.map((line, index) => ({ id: "CTRL_PULL_NONE", title: `${SIGNAL}: case ${index}`, detail: line, net: SIGNAL, nets: [SIGNAL] }));
  old.result.findingWording = lines.map((line, index) => ({ index, tag: "請確認", title: `${SIGNAL} 第 ${index} 筆`, detail: `說明：${line}` }));
  old.result.rows[0] = { ...old.result.rows[0], title: lines[3], detail: lines.join("\n"), nets: [SIGNAL, "/A/B"], wording: { tag: "請確認", title: lines[4], detail: lines[15] } };
  const text = lines.join("\r\n");
  const reports: [string, string, string, string][] = [
    ["source", "source.json", "application/json", JSON.stringify({ a: WIN, b: POSIX, generated: "2026-12-03 10:00:00" }, null, 1)],
    ["json", "findings_A_vs_B.json", "application/json", JSON.stringify({ source: `${POSIX}/pstxnet.dat`, lines, findings: old.result.findings }, null, 1)],
    ["circuit_b", "circuit_B.txt", "text/plain", `\uFEFF${text}\r\n`],
    ["caps", "caps.csv", "text/csv", `Source,Note\r\n${lines.map(line => `"${line.replaceAll('"', '""')}",${SIGNAL}`).join("\r\n")}\r\n`],
    ["i2c_html", "i2c.html", "text/html", `<p>${lines.join("</p><p>")}</p><a href="file:///X:/qa-run/Rev%20(B)/schematic.pdf#page=2">PDF</a><a href="${lines[6]}">spec</a>`],
    ["power_drawio_b", "power_B.drawio", "application/vnd.jgraph.mxfile", `<mxfile><diagram><mxGraphModel><root><object id="a" label="${SIGNAL}" link="${String.raw`${UNC}\test.pdf`}" /></root></mxGraphModel></diagram></mxfile>`],
  ];
  for (const [key, name, mime, content] of reports) old.result.artifacts.push({ key, name, mime, bytes: new TextEncoder().encode(content).buffer });
  return old;
}

test("a backup is a lossless copy: export and import change no field and no report byte (2026-12-04)", async t => {
  const old = legacySession();
  const original = structuredClone(old);
  const exported = await exportBackup(old);
  assert.deepEqual(old, original, "export leaves the stored snapshot intact");
  const archive = await JSZip.loadAsync(await exported.arrayBuffer());
  const metadataText = await archive.file("session.json")!.async("string");
  const metadata = JSON.parse(metadataText) as ComparisonSession & { result: { artifacts: { key: string; name: string; mime: string; path: string }[] } };
  // Every field of session.json is the stored value; only the report bytes moved to their own files.
  assert.deepEqual({ ...metadata, result: { ...metadata.result, artifacts: [] } }, { ...original, result: { ...original.result, artifacts: [] } });
  assert.deepEqual(metadata.result.artifacts.map(({ key, name, mime }) => ({ key, name, mime })), original.result.artifacts.map(({ key, name, mime }) => ({ key, name, mime })));
  let compared = 0;
  for (const [index, entry] of metadata.result.artifacts.entries()) {
    assert.deepEqual(bytesOf(await archive.file(entry.path)!.async("uint8array")), bytesOf(original.result.artifacts[index].bytes), entry.name);
    compared++;
  }
  for (const line of LOSSLESS_CASES) assert.ok(metadataText.includes(JSON.stringify(line).slice(1, -1)), line);

  const restored = await importBackup(new File([exported], "restored.zip"));
  assert.deepEqual(restored, original);
  for (const [index, artifact] of restored.result.artifacts.entries()) assert.deepEqual(bytesOf(artifact.bytes), bytesOf(original.result.artifacts[index].bytes), artifact.name);

  // A second round trip writes the same session.json and the same report bytes again.
  const again = await JSZip.loadAsync(await (await exportBackup(restored)).arrayBuffer());
  assert.equal(await again.file("session.json")!.async("string"), metadataText);
  for (const entry of metadata.result.artifacts) {
    assert.deepEqual(bytesOf(await again.file(entry.path)!.async("uint8array")), bytesOf(await archive.file(entry.path)!.async("uint8array")), entry.name);
  }

  // An archive written by an older export imports exactly as written, too.
  const { file } = await legacyBackup(original);
  assert.deepEqual(await importBackup(file), original);
  t.diagnostic(`${LOSSLESS_CASES.length} kinds of text in ${original.result.warnings.length} warnings, ${original.result.findings.length} findings and ${compared} reports: unchanged through export, import and re-export`);
});

test("only an older result that recorded an absolute source path is detected for the export reminder (2026-12-04)", async () => {
  assert.equal(recordedSourcePaths(legacySession()), true);
  // A new result: relative sources and folders, hierarchical nets, links and the engine's own slashes.
  const fresh = session();
  fresh.result.meta.a.sources = [{ role: "pstxnet", path: "board/Netlist/pstxnet.dat", sha256: "0" }];
  fresh.result.meta.b.sources = [{ role: "pstxnet", path: "pstxnet.dat", sha256: "1" }];
  fresh.result.source = { a: "board/Netlist", b: ".", generated: "2026-12-04 10:00:00" };
  fresh.result.i2cMap = { declared_file: "i2c_map_declared.csv" };
  fresh.result.warnings = LOSSLESS_CASES.slice(0, 8).filter(line => !line.includes("C:/"));
  fresh.result.rows[0].detail = `把 datasheet PDF 放進 datasheets；${SIGNAL}`;
  fresh.result.artifacts.push({ key: "circuit_b", name: "circuit_B.txt", mime: "text/plain", bytes: new TextEncoder().encode(`U7.3 -> ${SIGNAL}\r\nhttps://example.invalid/a/b\r\n`).buffer });
  assert.equal(recordedSourcePaths(fresh), false);
  const variants: [string, (value: ComparisonSession) => void][] = [
    ["POSIX source only in the metadata", value => { value.result.meta.b.sources = [{ path: `${POSIX}/pstxnet.dat` }]; }],
    ["Windows drive in a warning", value => { value.result.warnings = [String.raw`來源為${WIN}\sensor.pdf；請核對 U1.2`]; }],
    ["UNC declared file", value => { value.result.i2cMap = { declared_file: String.raw`${UNC}\i2c.csv` }; }],
    ["file:// link in a finding", value => { value.result.findings = [{ id: "X", detail: "file://qa-host/qa-share/test.pdf" }]; }],
    ["absolute folder in source.json", value => { value.result.artifacts.push({ key: "source", name: "source.json", mime: "application/json", bytes: new TextEncoder().encode(JSON.stringify({ a: POSIX, b: ".", generated: "" })).buffer }); }],
    ["Windows drive only in a text report", value => { value.result.artifacts.push({ key: "caps", name: "caps.csv", mime: "text/csv", bytes: new TextEncoder().encode(String.raw`"${WIN}\Parts.csv",NET_X`).buffer }); }],
  ];
  for (const [name, change] of variants) {
    const value = structuredClone(fresh);
    change(value);
    assert.equal(recordedSourcePaths(value), true, name);
    // Detection never blocks or alters the export.
    const restored = await importBackup(new File([await exportBackup(value)], "backup.zip"));
    assert.deepEqual(restored, value, name);
  }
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
