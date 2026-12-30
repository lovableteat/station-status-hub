import assert from "node:assert/strict";
import test from "node:test";
import * as inputs from "../../src/components/comparison/files.ts";
import { encodeRequest } from "../../src/components/comparison/runtime.ts";
import type { RevisionSelection, Classification } from "../../src/components/comparison/files.ts";

const fake = (path: string, content = "紙板") => {
  const file = new File([content], path.split("/").at(-1)!, { lastModified: new Date(2025, 2, 4, 5, 6, 59).getTime() });
  return Object.defineProperty(file, "webkitRelativePath", { value: path });
};
const paths = (folder: string) => ["pstxnet", "pstxprt", "pstchip"].map(role => `${folder}/${role}.dat`);
const kit = [...paths("Kit/One"), ...paths("Kit/Two"), "Kit/paper.csv", "Kit/sch.pdf", "Kit/plain.pdf", "Kit/paper.dsn", "Kit/i2c_map_declared_z.csv", "Kit/i2c_map_declared_a.csv"];
const pickReason = "4 顆零件；另有 Kit/Two (2 顆)，請確認要的是哪一組";
const report: Classification = {
  selected: { pstxnet: kit[0], pstxprt: kit[1], pstchip: kit[2], pdf: kit[7], dsn: kit[9], i2c_declared: kit[11] },
  reasons: { pstxnet: pickReason, bom: "1 個表格/報表檔都不是已知 BOM 格式 (ERP / Agile / NVIDIA / OrCAD)" },
  bomParents: [],
};
const side = (): RevisionSelection => ({ files: kit.map(p => fake(p, p)), selected: {}, classification: report });
const ready = (s: RevisionSelection) => inputs.readRevision(inputs.inspectRevision(s.files), inputs.revisionChoices(s));

test("classification fills every slot, skips rejected singletons and keeps manual picks and omissions", async () => {
  let board = side();
  assert.deepEqual((await ready(board)).map(f => f.path), [kit[0], kit[1], kit[2], kit[9], kit[7], kit[11]]);
  board = inputs.selectRevisionRole(board, "pdf", kit[8]);
  board = inputs.selectRevisionRole(board, "dsn", "");
  board = inputs.selectRevisionRole(board, "pstxprt", kit[4]);
  assert.match(inputs.revisionHints(board).mixed, /不同資料夾/);
  assert.equal(inputs.roleReason(board, "pdf").includes("手動"), true);
  const read = await ready(board);
  assert.equal(new TextDecoder().decode(read.find(f => f.path.endsWith("pstxprt.dat"))!.bytes), kit[4]);
  assert.deepEqual(read.filter(f => f.path.endsWith(".pdf") || f.path.endsWith(".dsn")).map(f => f.path), [kit[8]]);
  board = inputs.addRevisionFiles(board, [fake("Kit/new.pdf")]);
  board = { ...board, classification: report };
  assert.equal(inputs.revisionChoices(board).pdf, kit[8]);
  assert.equal(inputs.revisionChoices(board).dsn, "");
  assert.match(inputs.roleReason(board, "i2c_declared"), /排序.*第一份/);
  const fallback = { files: [fake(kit[10]), fake(kit[11])], selected: {} };
  assert.equal(inputs.revisionProgress(fallback).ready, 0);
  assert.deepEqual(inputs.selectedRevisionFiles(inputs.inspectRevision(fallback.files), {}, []).map(inputs.filePath), [kit[11]]);
});

test("BOM and multiple-netlist messages match the desktop wording and stay inside the supplied folder", () => {
  const board = side();
  const parent = "這個資料夾沒有 BOM。上一層 Kit 有完整的 netlist + BOM，是不是要填上一層？ 沒有 BOM 時 DNP 判斷會失效，所有零件都被當成有上件。";
  const ni = "沒有找到 BOM：上件改用 DSN 的零件屬性判斷（Optional、POP? 等通用欄位與 SKU 欄），BOM 相關檢查會略過。";
  const noBom = "沒有找到 BOM：DNP 判斷會失效 (所有零件都被當成有上件)，BOM 相關檢查會略過。";
  assert.equal(inputs.revisionHints(board).pick, "這個資料夾底下有不只一組 netlist，目前取零件數最多的那組：" + pickReason + "。要比另一組就把路徑填到那一版的資料夾。");
  assert.equal(inputs.revisionHints(board).bom, ni);
  const accepted = { ...board, classification: { ...report, selected: { ...report.selected, bom: kit[6] }, bomParents: ["Kit"] } };
  assert.equal(inputs.revisionHints(accepted).bom, "");
  assert.equal(inputs.revisionHints({ ...board, classification: { ...report, bomParents: ["Kit"] } }).bom, parent);
  const declined = inputs.selectRevisionRole(accepted, "bom", "");
  assert.equal(inputs.revisionHints(declined).bom, "這一版已選擇不使用 BOM。上件改用 DSN 的零件屬性判斷（Optional、POP? 等通用欄位與 SKU 欄），BOM 相關檢查會略過。");
  assert.equal(inputs.revisionHints(inputs.selectRevisionRole(declined, "dsn", "")).bom, "這一版已選擇不使用 BOM。所有零件都會視為有上件，BOM 相關檢查會略過。");
  assert.equal(inputs.revisionHints(inputs.selectRevisionRole(board, "dsn", "")).bom, noBom);
  assert.equal(inputs.revisionHints({ files: paths("Kit").map(p => fake(p)), selected: {} }).bom, noBom);
  assert.equal(inputs.revisionHints({ files: [], selected: {} }).bom, "");
  const loose = paths("Kit").map(path => new File(["paper"], path.split("/").at(-1)!));
  // Files added one by one carry no folder path; that normal way of picking is not warned about (reviewer decision, 2026-12-03).
  assert.equal(inputs.revisionHints({ files: loose, selected: {} }).mixed, "");
  assert.deepEqual(inputs.validateRevision(inputs.inspectRevision(loose)), []);
});

test("classify reads only the inputs examined by loader, keeps path-only files empty and counts their original sizes", async () => {
  const read: string[] = [];
  const names = [...kit, "Kit/sch_a/page7.csv", "Kit/rail_map_todo.csv", "Kit/readme.log", "Kit/report.txt", "Kit/extra.xlsx", "Kit/Partial/pstxprt.dat"];
  const files = names.map(p => {
    const file = fake(p);
    const original = file.arrayBuffer.bind(file);
    file.arrayBuffer = () => { read.push(p); return original(); };
    return file;
  });
  const candidates = await inputs.readClassificationFiles(files);
  assert.deepEqual(read.sort(), [kit[1], kit[4], kit[6], kit[7], kit[8], "Kit/report.txt", "Kit/extra.xlsx"].sort());
  assert.ok(!candidates.some(f => /readme\.log|page7\.csv|rail_map_todo\.csv/.test(f.path)));
  assert.equal(candidates.find(f => f.path === "Kit/Partial/pstxprt.dat")?.bytes.byteLength, 0);
  const encoded = encodeRequest("classify", { files: candidates });
  assert.equal(encoded.bytes, read.length * files[0].size);
  const { files: wire } = JSON.parse(String(encoded.form.get("request")));
  for (const item of wire) {
    assert.equal(item.size, files[0].size);
    assert.equal((encoded.form.get(item.part) as Blob).size, read.includes(item.path) ? item.size : 0);
  }
  assert.equal(inputs.fileMetadata(files[0]), "2025-03-04 05:06 · 0.0 KB");
  assert.equal(inputs.fileMetadata(fake("paper.pdf", "x".repeat(1550))), "2025-03-04 05:06 · 1.5 KB");
  const large = Object.defineProperty(fake("Kit/big.pdf"), "size", { value: 5 * 1024 ** 3 + 1 });
  read.length = 0;
  for (const extra of [[large], [fake("../bad.pdf")], [fake(kit[0].toUpperCase())], Array.from({ length: 1001 }, (_, i) => fake(i + ".pdf"))]) {
    await assert.rejects(inputs.readClassificationFiles([...files, ...extra]), /不可超過 5 GiB|限制|路徑/);
  }
  assert.deepEqual(read, []);
  const raw = encodeRequest("classify", { files: ["paper.pdf", "paper.dsn", "i2c_map_declared.csv", "pstxnet.dat"].map(path => ({ path, bytes: new ArrayBuffer(9) })) });
  assert.equal(raw.bytes, 0);
  for (const entry of JSON.parse(String(raw.form.get("request"))).files) {
    assert.equal(entry.size, 9);
    assert.equal((raw.form.get(entry.part) as Blob).size, 0);
  }
  for (const size of [5 * 1024 ** 3 + 1, -1]) {
    assert.throws(() => encodeRequest("classify", { files: [{ path: "big.pdf", bytes: new ArrayBuffer(0), size }] }), /限制|大小/);
  }
});

test("only competing schematic candidates with a complete netlist need PDF content", async () => {
  const trio = paths("Board").map(path => fake(path));
  const pdf = (name: string) => fake("Board/" + name + ".pdf", "%PDF-1.7");
  const data = async (files: File[]) => {
    const candidates = await inputs.readClassificationFiles(files);
    const { form } = encodeRequest("classify", { files: candidates });
    const entries = JSON.parse(String(form.get("request"))).files as { path: string; part: string }[];
    return entries.filter(f => f.path.endsWith(".pdf") && (form.get(f.part) as Blob).size > 0).map(f => f.path);
  };
  assert.deepEqual(await data([...trio, pdf("A"), pdf("B"), pdf("fab"), pdf("stackup")]), ["Board/A.pdf", "Board/B.pdf"]);
  assert.deepEqual(await data([...trio, pdf("A"), pdf("assembly")]), []);
  assert.deepEqual(await data([pdf("A"), pdf("B")]), []);
  assert.deepEqual(await data([...trio, pdf("drawing1"), pdf("drawing2")]), ["Board/drawing1.pdf", "Board/drawing2.pdf"]);
  const board = { ...side(), classification: { ...report, reasons: { pdf_ask: [kit[7], kit[8]].join("\n") } } };
  assert.match(inputs.revisionHints(board).pdf, /2 份 PDF.*Kit\/sch.pdf/);
  assert.equal(inputs.revisionHints(inputs.selectRevisionRole(board, "pdf", kit[8])).pdf, "");
});

test("5 GiB engineering files use file handles for A/B and single-board jobs, without buffering or uploading a lone PDF for classification", async () => {
  const size = 5 * 1024 ** 3;
  const pdf = Object.defineProperty(fake("Kit/big.pdf", "%PDF-1.7"), "size", { value: size });
  pdf.arrayBuffer = async () => { throw new Error("must not buffer the entire PDF"); };
  const files = [...paths("Kit").map(path => fake(path)), pdf];
  const candidates = await inputs.readClassificationFiles(files);
  assert.equal(encodeRequest("classify", { files: candidates }).bytes, files[1].size);
  const competing = await inputs.readClassificationFiles([...files, fake("Kit/other.pdf")]);
  assert.equal(competing.find(f => f.path === "Kit/big.pdf")?.bytes, pdf);
  const tooMany = Array.from({ length: 3 }, (_, i) => Object.defineProperty(fake(`Kit/large${i}.pdf`), "size", { value: size }));
  const fallback = await inputs.readClassificationFiles([...files, ...tooMany]);
  assert.equal(encodeRequest("classify", { files: fallback }).bytes, files[1].size);
  const side = await inputs.readRevision(inputs.inspectRevision(files));
  await inputs.checkSchematicPdf(side, "B");
  assert.equal(side.at(-1)?.bytes, pdf);
  const { checkRunFiles } = await import("../../src/components/comparison/inputBytes.ts");
  checkRunFiles([...files, ...files]);
  assert.throws(() => checkRunFiles([pdf, pdf, pdf, pdf]), /16 GiB/);
  for (const kind of ["single", "run"]) {
    const sent = encodeRequest(kind, { a: side, b: side, options: {} });
    assert.equal(sent.bytes, (size + files[0].size * 3) * (kind === "single" ? 1 : 2));
  }
});

test("blank labels, explicit names, duplicates and 80-character boundaries use the same name in the preview and result", () => {
  assert.deepEqual(inputs.comparisonNames("compare", " ", "", "", ""), { a: "A", b: "B", suggested: "A → B", name: "A → B", error: "" });
  assert.equal(inputs.comparisonNames("compare", " 紙 ", "布", "", " 自訂 ").name, "自訂");
  assert.match(inputs.comparisonNames("compare", "B", "", "", "").error, /儲存.*結果|結果.*儲存/);
  assert.equal(inputs.comparisonNames("single", "", "", " 紙板 ", "").name, "紙板");
  const long = "紙".repeat(80);
  assert.equal(inputs.comparisonNames("compare", long, "布", "", "").error, "");
  assert.match(inputs.comparisonNames("compare", long + "紙", "布", "", "").error, /80/);
});

test("DSN requires a chosen source and no Netlist candidates; single-board validation still needs the trio", async () => {
  const drawing = fake("Kit/shape.dsn"), pdf = fake("Kit/shape.pdf");
  const board = { files: [drawing, pdf], selected: {} };
  const inventory = inputs.inspectRevision(board.files);
  assert.equal(inputs.revisionBasis(inventory), "dsn");
  assert.deepEqual(inputs.requiredRoles(inventory), ["dsn"]);
  assert.deepEqual(inputs.revisionProgress(board), { ready: 1, total: 1 });
  assert.deepEqual(inputs.validateRevision(inventory), []);
  assert.deepEqual((await ready(board)).map(f => f.path), ["Kit/shape.dsn", "Kit/shape.pdf"]);
  assert.equal(inputs.validateRevision(inventory, {}, inputs.NETLIST_ROLES).length, 3);
  assert.deepEqual(inputs.revisionProgress(board, inputs.NETLIST_ROLES), { ready: 0, total: 3 });
  assert.equal(inputs.revisionBasis(inventory, { dsn: "" }), "none");
  assert.match(inputs.validateRevision(inputs.inspectRevision([fake("empty.dsn", "")])).join(" "), /空檔，請重新匯出此份 DSN/);
  const trio = paths("N").map(p => fake(p));
  for (const n of [1, 2]) {
    const files = [...board.files, ...trio.slice(0, n)];
    const partial = inputs.inspectRevision(files);
    assert.equal(inputs.revisionBasis(partial), "none");
    assert.equal(inputs.revisionBasis(partial, { pstxnet: "" }), "none");
    assert.deepEqual(inputs.revisionProgress({ files, selected: {} }), { ready: n, total: 3 });
    assert.equal(inputs.validateRevision(partial).length, 3 - n);
  }
  const full = { files: [...trio, drawing], selected: {} };
  assert.equal(inputs.revisionBasis(inputs.inspectRevision(full.files)), "netlist");
  assert.equal(inputs.sameRevisionSources(board, full), true);
  assert.equal(inputs.sameRevisionSources(board, { ...full, selected: { dsn: "" } }), false);
});
