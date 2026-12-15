import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import JSZip from "jszip";
import SevenZip from "7z-wasm";

const require = createRequire(import.meta.url);
const archivePath = "src/components/material-requests/materialDatasheetArchive";
async function loadModule(suffix, globals = {}) {
  const source = (await readFile(`${archivePath}${suffix}.ts`, "utf8")).replaceAll("import.meta.url", '"file:///datasheet-export-test.js"');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require,module,exports){${compiled}\n})`, { console, Uint8Array, ArrayBuffer, Blob, URL, DOMException, ...globals })(
    name => name === "jszip" ? { default: JSZip } : name === "7z-wasm" ? { default: SevenZip } : require(name), module, module.exports,
  );
  return module.exports;
}

const encoder = new TextEncoder();
const sampleFiles = () => {
  const sharedSpec = encoder.encode("%PDF-1.7\nDatasheet voltage 3.3 V\n%%EOF");
  return [
    { path: "0201-011R000/0201-011R000.pdf", data: sharedSpec },
    { path: "0201-011R000/0201-011R000_02.step", data: encoder.encode("ISO-10303-21;MODEL;ENDSEC;") },
    { path: "1A20-027TE00/1A20-027TE00.pdf", data: sharedSpec },
    { path: "匯出清單.csv", data: encoder.encode("Pega料號,附件\n0201-011R000,規格書.pdf\n") },
  ];
};

test("ZIP preserves Pega folders, Unicode manifest and every original file byte", async () => {
  const { buildDatasheetArchiveBytes } = await loadModule("Core");
  const files = sampleFiles();
  const progress = [];
  const bytes = await buildDatasheetArchiveBytes({ files, format: "zip", onProgress: value => progress.push(value) });
  assert.deepEqual([...bytes.slice(0, 2)], [0x50, 0x4b]);
  const archive = await JSZip.loadAsync(bytes);
  assert.equal(Object.values(archive.files).filter(file => !file.dir).length, files.length);
  for (const file of files) assert.deepEqual(await archive.file(file.path).async("uint8array"), file.data);
  assert.equal(progress.at(-1), 100);
});

test("7z is a real reopenable 7z with identical Pega folders and file contents", async () => {
  const { buildDatasheetArchiveBytes } = await loadModule("Core");
  const wasm = await readFile(require.resolve("7z-wasm/7zz.wasm"));
  const wasmBinary = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
  const files = sampleFiles();
  const progress = [];
  const bytes = await buildDatasheetArchiveBytes({ files, format: "7z", wasmBinary, onProgress: value => progress.push(value) });
  assert.deepEqual([...bytes.slice(0, 6)], [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
  const engine = await SevenZip({ wasmBinary, print() {}, printErr() {}, stdin: () => -1 });
  engine.FS.writeFile("/specs.7z", bytes);
  engine.FS.mkdir("/reopened");
  assert.ok(!Number(engine.callMain(["x", "/specs.7z", "-o/reopened", "-y", "-bd"])));
  for (const file of files) assert.deepEqual(new Uint8Array(engine.FS.readFile(`/reopened/${file.path}`)), file.data);
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.every(value => Number.isFinite(value) && value >= 0 && value <= 100));
});

test("duplicate archive paths fail instead of silently overwriting an attachment", async () => {
  const { buildDatasheetArchiveBytes } = await loadModule("Core");
  const file = sampleFiles()[0];
  await assert.rejects(buildDatasheetArchiveBytes({ files: [file, file], format: "zip" }), /檔名重複/);
});

test("canceling compression terminates its worker and rejects with AbortError", async () => {
  let worker;
  class ExportWorker {
    constructor() { worker = this; }
    postMessage(request, transfers) { this.request = request; this.transfers = transfers; }
    terminate() { this.terminated = true; }
  }
  const { createDatasheetArchive } = await loadModule("", { Worker: ExportWorker });
  const controller = new AbortController();
  const files = sampleFiles();
  const promise = createDatasheetArchive({ files, format: "7z", signal: controller.signal });
  assert.equal(worker.transfers.length, new Set(files.map(file => file.data.buffer)).size);
  controller.abort();
  await assert.rejects(promise, error => error.name === "AbortError");
  assert.equal(worker.terminated, true);
});
