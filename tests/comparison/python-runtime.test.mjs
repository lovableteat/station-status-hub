import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import test from 'node:test';
import { exportBackup, importBackup, recordedSourcePaths } from '../../src/components/comparison/backup.ts';
import { parseSessionSnapshot } from '../../src/components/comparison/storage.ts';

const publicRoot = new URL('../../public/comparison/', import.meta.url);
const workerSource = await readFile(new URL('autocheck.worker.js', publicRoot), 'utf8');

function worker(load = () => { throw new Error('Validation must run before Python download'); }, archived = new Map()) {
  let next = 0;
  const pending = new Map();
  const messages = [];
  const self = {
    location: { href: 'https://autocheck.test/comparison/autocheck.worker.js' },
    postMessage(message) {
      message = structuredClone(message);
      messages.push(message);
      if (message.type !== 'progress') {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      }
    },
  };
  const context = vm.createContext({
    self, URL, ArrayBuffer, Uint8Array, TextEncoder, Set, Promise, crypto: webcrypto,
    importScripts: () => {}, loadPyodide: load,
    fetch: async url => {
      const relative = new URL(url).pathname.replace('/comparison/', '');
      return new Response(archived.get(relative) ?? await readFile(new URL(relative, publicRoot)));
    },
  });
  vm.runInContext(archived.get('autocheck.worker.js') ?? workerSource, context);
  return {
    messages,
    prepare: vm.runInContext('(type, payload, FS) => writeInputs({ FS }, "/work/test", type, validateRequest(type, payload))', context),
    dispatch(type, payload) {
      const id = ++next;
      return new Promise(resolve => {
        pending.set(id, resolve);
        self.onmessage({ data: { id, type, payload } });
      });
    },
  };
}

const file = (path, text = '') => ({ path, bytes: new TextEncoder().encode(text).buffer });
const request = a => ({ a, b: [], aLabel: 'A', bLabel: 'B', options: {} });

test('Python worker rejects path traversal, absolute paths and duplicate names before downloading', async () => {
  for (const path of ['../pstxnet.dat', '/pstxnet.dat', 'C:\\pstxnet.dat', 'dir//pstxnet.dat', 'dir/./pstxnet.dat']) {
    const result = await worker().dispatch('run', request([file(path)]));
    assert.equal(result.type, 'error');
    assert.match(result.message, /路徑/);
  }
  const duplicate = await worker().dispatch('run', request([file('test.dat'), file('TEST.dat')]));
  assert.equal(duplicate.type, 'error');
  assert.match(duplicate.message, /重複/);
});

test('Python worker enforces file count, file bytes and YAML bounds', async () => {
  const count = await worker().dispatch('run', request(Array.from({ length: 1001 }, (_, i) => file(`${i}.dat`))));
  assert.match(count.message, /超過限制/);
  const large = await worker().dispatch('run', request([{ path: 'large.dat', bytes: new ArrayBuffer(64 * 1024 * 1024 + 1) }]));
  assert.match(large.message, /超過限制/);
  const total = await worker().dispatch('run', request(['a', 'b', 'c'].map(path => ({ path, bytes: new ArrayBuffer(44 * 1024 * 1024) }))));
  assert.match(total.message, /超過限制/);
  const yaml = await worker().dispatch('library', { yaml: 'a'.repeat(2 * 1024 * 1024 + 1) });
  assert.match(yaml.message, /大小無效/);
  for (const type of ['run', 'single']) {
    const result = worker().prepare(type, { a: [], b: [], options: { library: '字'.repeat(1024 * 1024) } }, {});
    assert.equal(result.options.libraryTooLarge, true);
    assert.equal(result.options.library, undefined);
  }
});

test('worker prepares the five optional-input combinations and validates classification sizes before Python loads', () => {
  const instance = worker();
  const fs = { mkdirTree() {}, writeFile() {} };
  const trio = ['pstxnet.dat', 'pstxprt.dat', 'pstchip.dat'].map(path => file(path, 'paper'));
  for (const [aPdf, bPdf, dsn] of [[0,0,0], [0,1,0], [1,0,0], [0,0,1], [1,1,0]]) {
    const side = pdf => [...trio, ...(pdf ? [file('paper.pdf')] : []), ...(dsn ? [file('paper.dsn')] : [])];
    const prepared = instance.prepare('run', { a: side(aPdf), b: side(bPdf) }, fs);
    for (const [key, pdf] of [['a', aPdf], ['b', bPdf]]) {
      assert.deepEqual(Array.from(prepared[key]), side(pdf).map(f => '/work/test/' + key + '/' + f.path));
    }
  }
  const prepare = files => instance.prepare('classify', { files }, fs);
  assert.equal(prepare([file('Kit/sch.pdf')]).root, '/work/test');
  assert.throws(() => prepare([file('../x.csv')]), /路徑/);
  assert.throws(() => prepare([file('x.csv'), file('X.csv')]), /重複/);
  assert.throws(() => prepare(Array.from({ length: 1001 }, (_, i) => file(i + '.dat'))), /限制/);
  assert.throws(() => prepare([{ ...file('x.pdf'), size: 5 * 1024 ** 3 + 1 }]), /限制/);
  assert.doesNotThrow(() => prepare(['a.pdf','b.dsn','c.pdf','d.pdf'].map(path => ({ ...file(path), size: 5 * 1024 ** 3 }))));
});

test('worker forwards profile, live tracker switches, structured progress and both new request kinds', () => {
  const { prepare } = worker();
  const fs = { mkdirTree() {}, writeFile() {} };
  const ruleProfile = { name: '測試' };
  const run = prepare('run', { a: [], b: [], options: { ruleProfile }, structuredProgress: true }, fs);
  assert.equal(run.structuredProgress, true);
  assert.deepEqual(run.options.ruleProfile, ruleProfile);
  assert.equal(prepare('rulepool', { action: 'describe' }, fs).action, 'describe');
  assert.equal(prepare('bom_export', { bomLookup: { schema: 3 }, rows: [] }, fs).bomLookup.schema, 3);
  assert.throws(() => prepare('bom_export', { rows: [] }, fs), /BOM/);
  const switches = { tp_review: false, coupon_review: true };
  assert.deepEqual(prepare('tracker', { template: new ArrayBuffer(1), rows: [], switches }, fs).switches, switches);
});

test('worker hands the tracker download the set in use and the rows the compare held back', () => {
  const { prepare } = worker();
  const fs = { mkdirTree() {}, writeFile() {} };
  const heldRows = [{ key: 'RULE|R1' }];
  const sent = prepare('tracker', { template: new ArrayBuffer(1), rows: [], heldRows, ruleProfile: null, isAdmin: false }, fs);
  // null is the built-in set: the key itself tells the bridge to follow the page's list, so it must not be dropped.
  assert.equal('ruleProfile' in sent && sent.ruleProfile, null);
  assert.equal(JSON.parse(JSON.stringify(sent)).ruleProfile, null);
  assert.deepEqual(sent.heldRows, heldRows);
  assert.equal(sent.isAdmin, false);
});

test('worker prepares the 上件組合（SKU） peek and keeps the chosen columns of a compare', () => {
  const { prepare } = worker();
  const written = [];
  const fs = { mkdirTree() {}, writeFile(path) { written.push(path); } };
  const peek = prepare('sku', { dsn: file('Kit/board.dsn', 'x'), pstxprt: file('Kit/pstxprt.dat', 'x'), choice: '', options: { config: 'dnp: {}\n', ruleProfile: { name: '測試' }, isAdmin: false, library: 'ignored' } }, fs);
  assert.deepEqual(JSON.parse(JSON.stringify(peek)), { dsn: '/work/test/sku/Kit/board.dsn', pstxprt: '/work/test/sku/Kit/pstxprt.dat', choice: '',
    options: { ruleProfile: { name: '測試' }, isAdmin: false, config: 'dnp: {}\n' }, root: '/work/test' });
  assert.deepEqual(written, ['/work/test/sku/Kit/board.dsn', '/work/test/sku/Kit/pstxprt.dat']);
  // No choice = the tool picks; a choice that is not text is dropped, never passed on.
  assert.equal('choice' in prepare('sku', { dsn: file('board.dsn'), choice: 3 }, fs), false);
  assert.equal(prepare('sku', { dsn: file('board.dsn'), bom: file('bom.csv') }, fs).bom, '/work/test/sku/bom.csv');
  assert.throws(() => prepare('sku', { options: {} }, fs), /路徑/);
  assert.throws(() => prepare('sku', { dsn: file('../board.dsn') }, fs), /路徑/);
  assert.throws(() => prepare('sku', { dsn: file('board.dsn'), bom: file('BOARD.DSN') }, fs), /重複/);
  assert.throws(() => prepare('sku', { dsn: { path: 'board.dsn', bytes: new ArrayBuffer(64 * 1024 * 1024 + 1) } }, fs), /限制/);
  assert.throws(() => prepare('sku', { dsn: file('board.dsn'), options: { config: { path: 'c.yaml' } } }, fs), /config/);
  assert.throws(() => prepare('sku', { dsn: file('board.dsn'), options: { config: 'a'.repeat(2 * 1024 * 1024 + 1) } }, fs), /config/);
  const run = prepare('run', { a: [], b: [], options: {}, skuA: 'SKU_A', skuB: '' }, fs);
  assert.equal(run.skuA, 'SKU_A');
  assert.equal(run.skuB, '');
  assert.equal(prepare('single', { a: [], b: [], options: {}, skuB: 'SKU_B' }, fs).skuB, 'SKU_B');
});

test('Folder datasheets preserve nested paths and duplicate basenames without weakening payload limits', () => {
  const fsFiles = new Map();
  const fs = { mkdirTree() {}, writeFile(path, bytes) { fsFiles.set(path, bytes); } };
  const instance = worker();
  const datasheets = [file('ICs/Vendor A/TMP9999.pdf', 'first'), file('ICs/Vendor B/TMP9999.PDF', 'second')];
  const prepared = instance.prepare('run', { ...request([file('EVT/pstxnet.dat')]), options: { datasheets } }, fs);
  assert.deepEqual(Array.from(prepared.options.datasheets), [
    '/work/test/datasheets/ICs/Vendor A/TMP9999.pdf',
    '/work/test/datasheets/ICs/Vendor B/TMP9999.PDF',
  ]);
  assert.equal(new TextDecoder().decode(fsFiles.get(prepared.options.datasheets[0])), 'first');
  assert.equal(new TextDecoder().decode(fsFiles.get(prepared.options.datasheets[1])), 'second');
  const prepare = sheets => instance.prepare('run', { ...request([]), options: { datasheets: sheets } }, fs);
  assert.throws(() => prepare([file('ICs/part.pdf'), file('ics/PART.PDF')]), /重複/);
  assert.throws(() => prepare([file('ICs/../part.pdf')]), /路徑/);
  assert.throws(() => instance.prepare('run', {
    ...request([file('EVT/pstxnet.dat')]),
    options: { datasheets: Array.from({ length: 1000 }, (_, i) => file(`ICs/${i}.PDF`)) },
  }, fs), /超過限制/);
  const large = new ArrayBuffer(64 * 1024 * 1024);
  assert.throws(() => instance.prepare('run', {
    a: [{ path: 'EVT/schematic.pdf', bytes: large }],
    b: [{ path: 'DVT/schematic.pdf', bytes: large }],
    options: { datasheets: [file('ICs/TMP9999.PDF', 'x')] },
  }, fs), /超過限制/);
});

test('Browser bridge discovers only direct mixed-case PDF datasheets using original part matching', {
  skip: !process.env.AUTOCHECK_PYTHON && 'Set AUTOCHECK_PYTHON to a native Python 3 interpreter for this standard-library regression',
}, () => {
  const script = String.raw`
import ast
import json
from pathlib import Path
import re
import sys
import tempfile
from types import SimpleNamespace

bridge = ast.parse(Path(sys.argv[1]).read_text(encoding='utf-8'))
nodes = [node for node in bridge.body if isinstance(node, ast.FunctionDef) and node.name == '_folder_datasheets'
         or isinstance(node, ast.Assign) and any(isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name)
                                                and target.value.id == 'i2c' and target.attr == 'matching_datasheets'
                                                for target in node.targets)]
i2c = SimpleNamespace(_norm=lambda value: re.sub(r'[^A-Z0-9]', '', (value or '').upper()))
scope = {'i2c': i2c}
exec(compile(ast.Module(body=nodes, type_ignores=[]), '<browser datasheet adapter>', 'exec'), scope)
assert i2c.matching_datasheets is scope['_folder_datasheets']
with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    names = ['TMP9999.pdf', 'ICs/A/TMP9999.PDF', 'ICs/B/TMP9999.pdf', 'ICs/TMP9999.PDF', 'ICs/MATCH.pdf',
             'ICs/TMP9999.txt', 'ICs/AB12.pdf', 'ICs/TMP8888.pdf']
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('synthetic fixture', encoding='utf-8')
    (root / 'TMP9999-directory.PDF').mkdir()
    result = [path.relative_to(root).as_posix() for path in i2c.matching_datasheets(root, ['IC TMP-9999GF', 'AB12'])]
    assert result == ['ICs/TMP9999.PDF', 'TMP9999.pdf'], result
    assert i2c.matching_datasheets(root / 'absent', ['TMP9999']) == []
    assert i2c.matching_datasheets(root, ['TMP7777']) == []
    print(json.dumps(result))
`;
  const result = spawnSync(process.env.AUTOCHECK_PYTHON, ['-c', script, fileURLToPath(new URL('browser_bridge.py', publicRoot))], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(result.stdout), ['ICs/TMP9999.PDF', 'TMP9999.pdf']);
});

test('Public engine manifest includes only original Python source and safe config', async () => {
  const manifest = JSON.parse(await readFile(new URL('engine/manifest.json', publicRoot), 'utf8'));
  assert.equal(manifest.version, '0.6.0');
  assert.equal(manifest.origin, 'AutoCheck 0.6.0 portable VERSION.txt');
  assert.equal(manifest.revision, '2026-12-29');
  assert.equal(manifest.files.length, 110);
  for (const file of ['rulefile/engine.py', 'rulefile/store.py', 'checks/i2c_rise.py', 'checks/rewire.py', 'checks/stuffstate.py', 'pick_pdf.py'])
    assert.ok(manifest.files.some(item => item.path === 'autocheck/' + file), file);
  assert.ok(manifest.files.some(file => file.path === 'autocheck/ui_ctrl_pull.py'), 'the control-signal tables come from the engine');
  for (const name of ['wording_zh.py', 'ui_results.py']) assert.ok(manifest.files.some(file => file.path === 'autocheck/' + name));
  for (const { path, sha256 } of manifest.files) {
    assert.match(path, /^(autocheck\/.+\.py|config\/(default|i2c_devices|i2c_devices_user|power_parts)\.yaml)$/);
    const bytes = await readFile(new URL(`engine/${path}`, publicRoot));
    const digest = Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
    assert.equal(digest, sha256, path);
  }
  const userYaml = await readFile(new URL('engine/config/i2c_devices_user.yaml', publicRoot), 'utf8');
  assert.match(userYaml, /devices: \[\]/);
  // The repository is public: the archive's three comment lines naming a colleague are published without the name.
  const defaults = await readFile(new URL('engine/config/default.yaml', publicRoot), 'utf8');
  assert.equal(defaults.split("other reference boards").length - 1, 2);
  assert.equal(defaults.split('a sample board').length - 1, 1);
});

test('Original AutoCheck runs through worker and exports actual PDF/Excel/library/datasheet results', {
  skip: process.env.AUTOCHECK_PYODIDE !== '1', timeout: 180000,
}, async (t) => {
  const wheelDir = process.env.AUTOCHECK_PYODIDE_WHEELS;
  if (wheelDir) {
    // The worker reads project assets from disk. Any other fetch in offline mode is a test failure.
    t.mock.method(globalThis, 'fetch', url => { throw new Error('Unexpected network request in offline Pyodide: ' + url); });
  }
  const { loadPyodide } = await import(process.env.AUTOCHECK_PYODIDE_MODULE || new URL('../../tmp/autocheck-runtime/node_modules/pyodide/pyodide.mjs', import.meta.url));
  async function startPython() {
    const python = await loadPyodide({ stdout: () => {} });
    if (wheelDir) {
      await python.loadPackage('micropip');
      python.FS.mkdirTree('/test-wheels');
      for (const name of (await readdir(wheelDir)).filter(name => name.endsWith('.whl'))) {
        python.FS.writeFile('/test-wheels/' + name, await readFile(join(wheelDir, name)));
      }
      await python.runPythonAsync(`from pathlib import Path
import micropip
await micropip.install(['emfs:' + str(p) for p in Path('/test-wheels').glob('*.whl')], deps=False)`);
    }
    return python;
  }
  let python;
  const bridge = worker(async () => { python = await startPython(); return python; });
  const library = await bridge.dispatch('library', {});
  assert.equal(library.type, 'result', library.message);
  assert.ok(library.result.entries.length > 20);
  assert.deepEqual(library.result.errors, []);
  await python.runPythonAsync(await readFile(new URL('./fixtures/dsn_revisions.py', import.meta.url), 'utf8'));
  await python.runPythonAsync(`
from pathlib import Path
from autocheck.fakeschem import make_fake_schematic
Path('/dsn-a').write_bytes(revision_dsn())
Path('/dsn-b').write_bytes(revision_dsn(True))
Path('/dsn-dnp').write_bytes(revision_dsn(extra=[('R7', {'Optional': 'OMIT'}), ('U5', {'SKU_A': 'OMIT'})]))
make_fake_schematic(Path('/dsn.pdf'), {1:'Parts'}, {1:[('R1','Sample'), ('C1','3u'), ('TP1','Sample')]}, nets=['SampleNet'])
`);
  const dsnFile = path => ({ path: 'Kit/drawing.dsn', bytes: python.FS.readFile(path).slice().buffer });
  const dnp = await bridge.dispatch('dnp', { dsn: dsnFile('/dsn-dnp'), choice: 'SKU_A',
    options: { config: 'dnp: {value_map: {not_populated: [NI, OMIT]}}' } });
  assert.equal(dnp.type, 'result', dnp.message);
  assert.deepEqual(dnp.result.growth, { default: 0, now: 2, added: ['OMIT'], more: ['R7', 'U5'], sku: 'SKU_A' });
  const reduced = await bridge.dispatch('run', { a: [dsnFile('/dsn-a')], b: [dsnFile('/dsn-b'),
    { path: 'Kit/drawing.pdf', bytes: python.FS.readFile('/dsn.pdf').slice().buffer }], options: {} });
  assert.equal(reduced.type, 'result', reduced.message);
  assert.deepEqual(reduced.result.scope, { kind: 'dsn', parts: { a: 4, b: 4 }, notChecked:
    ['線路連接', '基本 DRC', '電容耐壓', '短路／開路', 'BOM 與線路的一致性', 'Power Tree', 'I²C Map', '控制訊號 PU／PD'] });
  assert.deepEqual(reduced.result.rows.map(row => row.key).sort(),
    ['DSN_PROP_CHANGED|C1', 'DSN_PROP_CHANGED|R1', 'PART_ADDED|TP1', 'PART_REMOVED|R2']);
  assert.deepEqual(reduced.result.engineNotes, { ctrlPull: { status: 'skipped', reason: '沒有 Netlist' },
    i2c: { status: 'skipped', reason: '沒有 Netlist' } });
  assert.deepEqual(reduced.result.inputIssues[0], ['ERROR',
    '沒有 Netlist：這次只比兩版 DSN 裡的零件與零件屬性（A 4 顆、B 4 顆）。' + reduced.result.scope.notChecked.join('、') + ' 都沒有檢查。']);
  assert.ok(!reduced.result.warnings.some(w => w.includes('skipped (')));
  const dsnSnapshot = parseSessionSnapshot({ version: 1, projectName: 'Sample', id: JSON.stringify(['Sample', 'A', 'B']),
    savedAt: '2026-12-04T00:00:00.000Z', result: reduced.result, replies: {}, history: [] });
  assert.deepEqual(await importBackup(new File([await exportBackup(dsnSnapshot)], 'sample.autocheck.zip')), dsnSnapshot);
  assert.ok(reduced.result.artifacts.some(f => f.key === 'schematic'));
  assert.equal(new Set(reduced.result.artifacts.map(f => f.key)).size, reduced.result.artifacts.length);
  const synthetic = ['pstxnet.dat', 'pstxprt.dat', 'pstchip.dat'].map(name => file('Paper/set/' + name, "PART_NAME\nU97 'PAPER':;"));
  const declarations = [file('Z-group/i2c_map_declared_02.csv'), file('a-group/i2c_map_declared_01.csv')];
  for (const [type, a, b, expected] of [
    ['run', [], [dsnFile('/dsn-b')], 'A 版缺少必要 netlist：pstxnet, pstxprt, pstchip。沒有 Netlist 時，放這一版的 DSN 設計原檔也可以比零件與屬性。'],
    ['run', [synthetic[0], dsnFile('/dsn-a')], [dsnFile('/dsn-b')], 'A 版缺少必要 netlist：pstxprt, pstchip'],
    ['run', synthetic, [dsnFile('/dsn-b')], 'A 版有 Netlist 但沒有 DSN，另一版只有 DSN。兩版要用同一種資料才能比：請補上 A 版的 DSN，或補上另一版的 Netlist 三份。'],
    ['run', [dsnFile('/dsn-a')], [file('bad.dsn', 'invalid')], 'B 版 DSN（bad.dsn）讀不到放在圖上的零件。請確認這是 OrCAD Capture 存檔的設計原檔（.DSN），或改放 Netlist 三份。'],
    ['single', [], [dsnFile('/dsn-b')], 'B 版缺少必要 netlist：pstxnet, pstxprt, pstchip。單板檢查的 Power Tree、I²C Map 與控制訊號都要 Netlist；只有 DSN 時請改用兩版比對。'],
  ]) {
    const rejected = await bridge.dispatch(type, { a, b, options: {} });
    assert.equal(rejected.type, 'error');
    assert.ok(rejected.message.includes(expected), rejected.message);
  }
  const classified = await bridge.dispatch('classify', { files: [...synthetic, ...declarations] });
  assert.equal(classified.type, 'result', classified.message);
  assert.equal(classified.result.selected.pstxprt, 'Paper/set/pstxprt.dat');
  assert.equal(classified.result.reasons.pstxprt, '1 顆零件');
  assert.equal(classified.result.selected.i2c_declared, declarations[1].path);
  const reversed = await bridge.dispatch('classify', { files: [...synthetic, ...declarations.toReversed()] });
  assert.equal(reversed.type, 'result', reversed.message);
  assert.equal(reversed.result.selected.i2c_declared, declarations[1].path);
  const invalidLibrary = await bridge.dispatch('library', { yaml: 'devices: [bad]' });
  assert.ok(invalidLibrary.result.errors.length);
  const circular = await bridge.dispatch('library', { yaml: 'devices: &a [*a]' });
  assert.match(circular.result.errors.join(' '), /循環/);
  const entry = { name: 'TMP9999', mpn: 'TMP9999', fixed: '0x4C', src: 'TMP9999.pdf p.1', fmax_khz: 400 };
  const accepted = await bridge.dispatch('library', { yaml: 'devices: []', entry, signedBy: 'Synthetic RD' });
  assert.deepEqual(accepted.result.errors, []);
  assert.equal(accepted.result.entries.find(item => item.name === 'TMP9999').verified, true);
  assert.match(accepted.result.yaml, /signed_by: Synthetic RD/);
  const acceptedYaml = await bridge.dispatch('library', { yaml: accepted.result.yaml, entryYaml: 'name: TMP9999\nmpn: TMP9999\nfixed: 0x4D\nsrc: TMP9999.pdf p.1', signedBy: 'Synthetic RD 2' });
  assert.deepEqual(acceptedYaml.result.errors, []);
  assert.match(acceptedYaml.result.yaml, /0x4D/);
  assert.equal(acceptedYaml.result.signed.name, 'TMP9999');
  assert.equal(acceptedYaml.result.signed.signed_by, 'Synthetic RD 2');
  assert.match(acceptedYaml.result.signed.signed_date, /^\d{4}-\d{2}-\d{2}$/);
  const previewPayload = { yaml: accepted.result.yaml, validateOnly: true };
  for (const [entryYaml, issue] of [['name: [', 'YAML 格式錯誤'], ['name: TMP9999', '缺 mpn']]) {
    const preview = await bridge.dispatch('library', { ...previewPayload, entryYaml });
    assert.ok(preview.result.errors.some(text => text.includes(issue)));
    assert.deepEqual(Object.keys(preview.result).sort(), ['errors', 'warnings']);
  }
  const overwrite = await bridge.dispatch('library', { ...previewPayload, entry, signedBy: '研發組' });
  assert.deepEqual(overwrite.result.errors, []);
  assert.ok(overwrite.result.warnings.some(text => text.includes("同名 'TMP9999'")));
  assert.deepEqual(Object.keys(overwrite.result).sort(), ['errors', 'warnings']);
  await python.runPythonAsync(`
from pathlib import Path
from autocheck.fakeschem import make_fake_schematic
from reportlab.pdfgen import canvas
Path('/fixture').mkdir(exist_ok=True)
make_fake_schematic(Path('/fixture/schematic.pdf'), {1:'POWER'}, {1:[('C1','1uF 6.3V'),('U1','TMP451'),('R1','2.2Kohm'),('R2','2.2Kohm')]})
c=canvas.Canvas('/fixture/datasheet.pdf')
c.drawString(40,800,'I2C Slave Address')
c.drawString(40,780,'A1 A0 Address')
c.drawString(40,760,'GND GND 0x48')
c.drawString(40,740,'GND VDD 0x49')
c.drawString(40,720,'VDD GND 0x4A')
c.drawString(40,700,'VDD VDD 0x4B')
c.save()
`);
  const parts = {
    C1: ['C_TX_C0402', '1uF 6.3V', [['1', 'P3V3'], ['2', 'GND']]],
    U1: ['TMP451', 'TMP451', [['VDD', 'P3V3'], ['GND', 'GND'], ['SDA', 'I2C_SDA'], ['SCL', 'I2C_SCL']]],
    R1: ['RES1', '2.2Kohm', [['1', 'I2C_SDA'], ['2', 'P3V3']]],
    R2: ['RES2', '2.2Kohm', [['1', 'I2C_SCL'], ['2', 'P3V3']]],
  };
  function revision(label, highVoltage, boardParts = parts) {
    const nets = new Map();
    const chips = [];
    const prts = [];
    for (const [ref, [primitive, value, pins]] of Object.entries(boardParts)) {
      const pinText = pins.map(([name], i) => `  '${name}':\n    PIN_NUMBER='(${i + 1})';`).join('\n');
      chips.push(`primitive '${primitive}';\npin\n${pinText}\nend_pin;\nbody\nVALUE='${value}';\nend_body;\nend_primitive;`);
      prts.push(`PART_NAME\n${ref} '${primitive}':;\nP_PATH=':page1_POWER';`);
      pins.forEach(([name, net], i) => {
        if (ref === 'C1' && name === '1' && highVoltage) net = 'P12V';
        const nodes = nets.get(net) || [];
        nodes.push(`NODE_NAME ${ref} ${i + 1}\n\n '${name}':;`);
        nets.set(net, nodes);
      });
    }
    const bom = 'Part Number,Description,Spec,Qty,Reference\n' + Object.entries(boardParts).map(([ref, [, value]]) => `PN_${ref},${ref === 'C1' ? 'MLCC ' : ''}${value},${value},1,${ref}`).join('\n');
    return [file(`${label}/pstchip.dat`, chips.join('\n')), file(`${label}/pstxprt.dat`, prts.join('\n')),
      file(`${label}/pstxnet.dat`, [...nets].map(([net, nodes]) => `NET_NAME\n'${net}'\n${nodes.join('\n')}`).join('\n')),
      file(`${label}/bom.csv`, bom)];
  }
  const faultLibrary = accepted.result.yaml + '\n- {name: ZZ9999, mpn: ZZ9999, fixed: 0x80, src: ZZ9999.pdf}\n';
  const inventedParts = { ...parts, U1: ['TMP9999', 'TMP9999', parts.U1[2]] };
  const mixed = await bridge.dispatch('run', { a: revision('PaperA', false, inventedParts), b: revision('PaperB', false, inventedParts),
    aLabel: 'PaperA', bLabel: 'PaperB', options: { library: faultLibrary } });
  assert.equal(mixed.type, 'result', mixed.message);
  assert.ok(mixed.result.warnings.some(text => text.includes('第 2 筆（ZZ9999）已略過')));
  assert.equal(mixed.result.i2cMap.devices.U1.addr, 0x4C);
  assert.equal(mixed.result.library.find(row => row.name === 'TMP9999').addressText, '固定 0x4C');

  const a = revision('EVT', false);
  const b = revision('DVT', true);
  b.push({ path: 'DVT/schematic.pdf', bytes: python.FS.readFile('/fixture/schematic.pdf').slice().buffer });
  const run = await bridge.dispatch('run', { a, b, aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.equal(run.type, 'result', run.message);
  assert.ok(!('scope' in run.result));
  assert.ok(run.result.findings.some(finding => finding.rule === 'MLCC_DERATING' && finding.status === 'NEW'));
  assert.ok(run.result.findings.some(finding => finding.status === 'CHANGE'));
  assert.ok(run.result.i2cMap.buses.length);
  const voltageParts = { ...parts, U3: ['PAPER_REG', 'PAPER_REG', [['VIN', 'P12V'], ['VOUT', 'P3V3'], ['GND', 'GND']]] };
  const voltage = await bridge.dispatch('run', { a: revision('PaperA', false, voltageParts), b: revision('PaperB', false, voltageParts),
    aLabel: 'PaperA', bLabel: 'PaperB', options: { railMap: file('paper-volt.csv', 'net,voltage\nP12V,12.345\n') } });
  assert.equal(voltage.type, 'result', voltage.message);
  const output = key => voltage.result.artifacts.find(a => a.key === key).bytes;
  assert.match(new TextDecoder().decode(output('ptree_html')), />12\.35 V \(rail_map\)<\/text>/);
  python.FS.writeFile('/fixture/paper-volt.xlsx', new Uint8Array(output('xlsx')));
  await python.runPythonAsync(`
from openpyxl import load_workbook
sheet = load_workbook('/fixture/paper-volt.xlsx')['Power tree 圖 (PaperB)']
assert any(c.value == '12.35 V (rail_map)' for row in sheet for c in row)
assert any(c.comment and '12.345 V' in c.comment.text for row in sheet for c in row)
`);
  const single = await bridge.dispatch('single', { a: [], b: a.filter(input => input.path.endsWith('.dat')), bLabel: 'SOLO', options: {} });
  assert.equal(single.type, 'result', single.message);
  assert.equal(single.result.mode, 'single');
  assert.equal(single.result.rows.length, 0);
  assert.equal(single.result.findings.length, 0);
  assert.ok(single.result.i2cMap.buses.length);
  const withoutBomHtml = new TextDecoder().decode(single.result.artifacts.find(file => file.key === 'i2c_html').bytes);
  assert.match(withoutBomHtml, /沒有 BOM 資料，視為上件/);
  assert.doesNotMatch(withoutBomHtml, /BOM: - \(DNP\)/);
  assert.ok(single.result.inputIssues.some(([, message]) => /every part treated as stuffed/.test(message)));
  assert.ok(single.result.artifacts.some(artifact => artifact.key === 'ptree_html'));
  // 2026-12-02 engine: a single board also gets its control-signal table; without a schematic PDF there is no annotated one.
  assert.ok(single.result.artifacts.some(artifact => artifact.key === 'ctrl_pull' && /\.xlsx$/.test(artifact.name)));
  assert.ok(!single.result.artifacts.some(artifact => artifact.mime === 'application/pdf'));
  assert.equal(single.result.ctrlPull.single, true);
  assert.equal(single.result.ctrlPull.tables.warn.length, 0, 'this fixture has no control-looking net');
  assert.equal(run.result.ctrlPull.single, false);
  assert.equal(run.result.ruleNames.MLCC_DERATING.length > 0, true, 'rows carry the Chinese rule names of the desktop tool');
  assert.ok(run.result.rows.every(row => typeof run.result.ruleNames[row.rule] === 'string'));

  // Control signals (invented board): one leaves through a connector with only a drawn, not fitted pull-up; one stays
  // on the board; one has a built pull-up; one is GPIO-named. "=1+1" is a net name that must stay text in the workbook.
  const controlParts = {
    C1: ['C_TX_C0402', '1uF 6.3V', [['1', 'P3V3'], ['2', 'GND']]],
    U1: ['MCU8', 'MCU8', [['VDD', 'P3V3'], ['GND', 'GND'], ['PRSNT', 'SLOT_PRSNT_N'], ['EN', 'FAN_EN'], ['IO5', 'BMC_GPIO5'], ['RST', 'CARD_RST_N'], ['ALT', '=1+1_ALERT_N']]],
    U2: ['FANDRV', 'FANDRV', [['VDD', 'P3V3'], ['GND', 'GND'], ['EN', 'FAN_EN'], ['RST', 'CARD_RST_N']]],
    J1: ['CONN4', 'CONN4', [['1', 'SLOT_PRSNT_N'], ['2', 'GND'], ['3', 'BMC_GPIO5'], ['4', '=1+1_ALERT_N']]],
    R3: ['RES3', '10Kohm', [['1', 'FAN_EN'], ['2', 'P3V3']]],
    R4: ['RES4', '10Kohm', [['1', 'SLOT_PRSNT_N'], ['2', 'P3V3']]],
  };
  function controlKit(label) {
    const nets = new Map();
    const chips = [];
    const prts = [];
    for (const [ref, [primitive, value, pins]] of Object.entries(controlParts)) {
      chips.push(`primitive '${primitive}';\npin\n${pins.map(([name], i) => `  '${name}':\n    PIN_NUMBER='(${i + 1})';`).join('\n')}\nend_pin;\nbody\nVALUE='${value}';\nend_body;\nend_primitive;`);
      prts.push(`PART_NAME\n${ref} '${primitive}':;\nP_PATH=':page1_POWER';`);
      pins.forEach(([name, net], i) => nets.set(net, [...(nets.get(net) || []), `NODE_NAME ${ref} ${i + 1}\n\n '${name}':;`]));
    }
    // R4 is drawn but not in the BOM: not fitted.
    const bom = 'Part Number,Description,Spec,Qty,Reference\n' + Object.entries(controlParts).filter(([ref]) => ref !== 'R4').map(([ref, [, value]]) => `PN_${ref},${ref === 'C1' ? 'MLCC ' : ''}${value},${value},1,${ref}`).join('\n');
    return [file(`${label}/pstchip.dat`, chips.join('\n')), file(`${label}/pstxprt.dat`, prts.join('\n')),
      file(`${label}/pstxnet.dat`, [...nets].map(([net, nodes]) => `NET_NAME\n'${net}'\n${nodes.join('\n')}`).join('\n')), file(`${label}/bom.csv`, bom)];
  }
  await python.runPythonAsync(`
make_fake_schematic(Path('/fixture/control.pdf'), {1:'POWER'}, {1:[('U1','MCU8'),('U2','FANDRV'),('J1','CONN4'),('R3','10Kohm'),('R4','10Kohm'),('C1','1uF 6.3V')]},
                    nets=['SLOT_PRSNT_N', 'FAN_EN', 'BMC_GPIO5', 'CARD_RST_N', 'P3V3', 'GND'])
`);
  const controlPdf = { path: 'MB/schematic.pdf', bytes: python.FS.readFile('/fixture/control.pdf').slice().buffer };
  const board = await bridge.dispatch('single', { a: [], b: [...controlKit('MB'), controlPdf], bLabel: 'MB', options: {} });
  assert.equal(board.type, 'result', board.message);
  const noI2cFiles = new Map(board.result.artifacts.map(item => [item.key, item]));
  assert.match(new TextDecoder().decode(noI2cFiles.get('i2c_html').bytes), /data-autocheck-no-i2c='1'.*沒有 I2C map 可以畫/);
  for (const key of ['i2c_block_html', 'i2c_csv', 'i2c_drawio_b']) assert.ok(!noI2cFiles.has(key));
  assert.deepEqual(JSON.parse(new TextDecoder().decode(noI2cFiles.get('source').bytes)), board.result.source);
  const control = board.result.ctrlPull;
  assert.equal(control.label, 'MB');
  assert.equal(control.coverage.hit_nodes, 4);
  assert.deepEqual(control.tables.warn.map(row => row.Net).sort(), ['=1+1_ALERT_N', 'SLOT_PRSNT_N']);
  const waiting = control.tables.warn.find(row => row.Net === 'SLOT_PRSNT_N');
  assert.match(waiting['本板上下拉'], /^有畫未上件：R4 /);
  assert.match(waiting['出板位置'], /^J1\.1/);
  assert.match(waiting['請確認'], /請確認對接端或 IC \/ 模組內部是否提供上下拉/);
  assert.equal(waiting._key, 'CTRL_PULL_NONE|SLOT_PRSNT_N');
  assert.equal(waiting._status, '單板');
  assert.match(waiting['#'], /^#\d+$/, 'the row carries the number printed beside its box on the annotated schematic');
  assert.deepEqual(control.tables.all.map(row => [row.Net, row['狀態'], row['分級']]).sort(), [
    ['=1+1_ALERT_N', 'NONE', 'N1'], ['CARD_RST_N', 'NONE', 'N2'], ['FAN_EN', 'PU', ''], ['SLOT_PRSNT_N', 'NONE', 'N1']]);
  assert.deepEqual(control.tables.gpio.map(row => row.Net), ['BMC_GPIO5'], 'GPIO-named nets are listed, never a finding');
  assert.equal(control.tables.unknown.length, 0);
  assert.ok(control.limits.length >= 5 && control.intro.includes('待確認'));
  assert.equal(control.annotated.rows, 2);
  const boardArtifacts = new Map(board.result.artifacts.map(artifact => [artifact.key, artifact]));
  assert.equal(new Set(board.result.artifacts.map(artifact => artifact.key)).size, board.result.artifacts.length, 'single-board artifact keys are unique');
  assert.equal(Buffer.from(boardArtifacts.get('schematic').bytes).subarray(0, 4).toString(), '%PDF');
  assert.match(boardArtifacts.get('schematic').name, /^ctrl_pull_MB_schematic\.pdf$/);
  const boardSidecar = JSON.parse(new TextDecoder().decode(boardArtifacts.get('annotations').bytes));
  assert.ok(boardSidecar.rows['CTRL_PULL_NONE|SLOT_PRSNT_N'].pdf_page > 0);
  python.FS.writeFile('/fixture/control.xlsx', new Uint8Array(boardArtifacts.get('ctrl_pull').bytes));
  assert.equal(python.runPython(`from openpyxl import load_workbook\nw=load_workbook('/fixture/control.xlsx')\nassert [s.title for s in w] == ['控制訊號 PU_PD (MB)', 'WARN 清單 (MB)']\nassert any(c.value == '=1+1_ALERT_N' for s in w for row in s for c in row)\nassert all(c.data_type != 'f' and c.hyperlink is None for s in w for row in s for c in row)\nTrue`), true);
  const controlRun = await bridge.dispatch('run', { a: controlKit('EVT'), b: [...controlKit('DVT'), { ...controlPdf, path: 'DVT/schematic.pdf' }], aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.equal(controlRun.type, 'result', controlRun.message);
  assert.equal(controlRun.result.ctrlPull.single, false);
  assert.equal(controlRun.result.ctrlPull.tables.warn.find(row => row.Net === 'SLOT_PRSNT_N')._status, 'EXISTING');
  assert.ok(controlRun.result.rows.some(row => row.key === 'CTRL_PULL_NONE|SLOT_PRSNT_N' && row.severity === 'WARN'), 'the waiting row is also a review row');
  assert.equal(controlRun.result.ruleNames.CTRL_PULL_NONE, '控制訊號沒有上下拉');
  const gpioCells = data => data.tables.gpio.map(({ _status, ...cells }) => cells);
  assert.equal(control.gpioComplete, true);
  assert.equal(controlRun.result.ctrlPull.gpioComplete, true);
  for (const result of [board.result, controlRun.result]) {
    assert.equal(result.ctrlPull.listTokensEmpty, false);
    assert.deepEqual(result.engineNotes, { ctrlPull: { status: 'ran' }, i2c: { status: 'ran' } });
    const snapshot = {
      version: 1, projectName: 'TEST', id: JSON.stringify(['TEST', result.meta.a.label, result.meta.b.label]),
      result, savedAt: '2026-12-03T00:00:00.000Z', replies: {}, history: [],
    };
    assert.doesNotThrow(() => parseSessionSnapshot(snapshot), 'actual worker payload can be opened');
    const backup = await exportBackup(snapshot);
    assert.deepEqual(await importBackup(new File([backup], 'paper.autocheck.zip')), snapshot);
    const legacy = structuredClone(snapshot);
    for (const field of ['wordingMode', 'findingWording', 'pdfWording', 'source']) delete legacy.result[field];
    for (const row of legacy.result.rows) delete row.wording;
    delete legacy.result.engineNotes;
    delete legacy.result.i2cMissing;
    delete legacy.result.ctrlPull.gpioComplete;
    delete legacy.result.ctrlPull.listTokensEmpty;
    if (!legacy.result.ctrlPull.single) legacy.result.ctrlPull.tables.gpio = [];
    assert.doesNotThrow(() => parseSessionSnapshot(legacy), '238902ad control and rule-name layout still opens');
  }
  assert.deepEqual(gpioCells(controlRun.result.ctrlPull), gpioCells(control), 'every B-side GPIO cell matches the single-board list');
  python.FS.writeFile('/fixture/control-run.xlsx', new Uint8Array(controlRun.result.artifacts.find(artifact => artifact.key === 'xlsx').bytes));
  assert.equal(python.runPython(`w=load_workbook('/fixture/control-run.xlsx')\nassert '控制訊號 PU_PD (DVT)' in w.sheetnames\nassert all(c.data_type != 'f' for row in w['控制訊號 PU_PD (DVT)'] for c in row)\nassert any(str(row[0].value).startswith('規則覆蓋率 CTRL_PULL') for row in w['統計'].iter_rows())\nassert all(w['統計'][f'F{row}'].data_type == 'f' for row in range(3, 12))\nTrue`), true);
  assert.ok(single.result.inputIssues.some(([level]) => level === 'ERROR'), 'missing BOM is retained as an input issue, not silently treated as complete');
  assert.ok(run.result.rows.every(row => row.dest && row.key));
  // Keys are React keys and lookup keys on the page; the session store rejects duplicates (報表 Key 或檔名重複).
  assert.equal(new Set(run.result.artifacts.map(artifact => artifact.key)).size, run.result.artifacts.length, 'artifact keys are unique');
  assert.equal(new Set(run.result.artifacts.map(artifact => artifact.name)).size, run.result.artifacts.length, 'artifact names are unique');
  assert.ok(run.result.artifacts.some(artifact => artifact.key === 'annotations'), 'the B schematic sidecar is exposed (this fixture has no A schematic)');
  assert.ok(run.result.rows.every(row => typeof row.parent === 'string' && Array.isArray(row.children)), 'rows carry root-cause links');
  assert.ok(run.result.rootcause && typeof run.result.rootcause.parents === 'number', 'root-cause summary returned');
  const artifacts = new Map(run.result.artifacts.map(artifact => [artifact.key, artifact]));
  for (const key of ['ptree_html_a', 'i2c_html_a', 'i2c_block_html_a']) assert.ok(artifacts.get(key)?.bytes.byteLength > 0, key);
  for (const key of ['power_drawio_a', 'power_drawio_b', 'i2c_drawio_a', 'i2c_drawio_b']) {
    const artifact = artifacts.get(key);
    assert.ok(artifact?.bytes.byteLength > 0, key);
    assert.equal(artifact.mime, 'application/vnd.jgraph.mxfile');
    assert.match(artifact.name, /\.drawio$/);
    assert.match(new TextDecoder().decode(artifact.bytes), /<mxfile\b/);
  }
  for (const key of ['pdf', 'xlsx', 'json', 'caps', 'todo', 'domains', 'circuit_a', 'circuit_b', 'ptree_html', 'i2c_html', 'i2c_block_html', 'i2c_csv', 'schematic', 'annotations']) {
    assert.ok(artifacts.get(key)?.bytes.byteLength > 0, key);
  }
  assert.equal(Buffer.from(artifacts.get('pdf').bytes).subarray(0, 4).toString(), '%PDF');
  // Pyodide has no TrueType Chinese font: the bridge's CID fallback keeps both PDFs in Chinese, as before 2026-12-03.
  for (const key of ['pdf', 'schematic']) {
    assert.ok(Buffer.from(artifacts.get(key).bytes).includes(Buffer.from('MSung-Light')), key + ' uses the Traditional Chinese CID font');
    assert.ok(Buffer.from(artifacts.get(key).bytes).includes(Buffer.from('UniCNS-UCS2-H')), key + ': Traditional Chinese glyphs must use CNS encoding');
  }
  assert.equal(run.result.pdfWording, 'zh');
  assert.equal(run.result.pdfFont, 'cid');
  assert.equal(run.result.wordingMode, 'zh');
  for (const key of ['pdf', 'schematic']) {
    python.FS.writeFile('/fixture/' + key + '-1203.pdf', new Uint8Array(artifacts.get(key).bytes));
  }
  assert.equal(python.runPython(`
from pypdf import PdfReader
from autocheck.report.pdf_report import _CJK_CANDIDATES, _FONT
import os
def read_pdf(key):
    return "\\n".join(page.extract_text() for page in PdfReader("/fixture/" + key + "-1203.pdf").pages)
assert not any(os.path.exists(path) for path, _ in _CJK_CANDIDATES), "this check needs an environment without a TrueType Chinese font"
assert _FONT["cjk"] and _FONT["name"] == "MSung-Light"
report = read_pdf("pdf")
assert "AutoCheck 改版檢查報告" in report and "no CJK TrueType font" not in report, report[:300]
assert "??" not in report, "Chinese text replaced by ? in the PDF report"
index = PdfReader("/fixture/schematic-1203.pdf").pages[0].extract_text()
assert "AutoCheck 檢查結果" in index, index[:300]
# 0.5.4 writes the Power switch into the switch line under the legend ("Power 件：降為 INFO"), so the columns are found by their own "#" line.
assert "【備查】看過就好。" in index and "TP：列入審查；Coupon：列入審查；Power 件：" in index, index[:400]
header = index[index.index("\\n#\\n"):].split()[:7]
assert header == ["#", "標籤", "嚴重度", "狀態", "頁", "RefDes", "說明"], index
assert "?" not in index, "Chinese text replaced by ? on the annotated index page"
True`), true);
  assert.ok(run.result.rows.some(row => row.wording.tag && row.wording.title.includes('【')));
  assert.equal(Buffer.from(artifacts.get('xlsx').bytes).subarray(0, 2).toString(), 'PK');
  assert.ok(!artifacts.has('reviewDb'));
  const sidecar = JSON.parse(new TextDecoder().decode(artifacts.get('annotations').bytes));
  assert.ok(sidecar.summary.located > 0);
  assert.ok(!run.result.warnings.some(warning => warning.includes('未完整完成')));
  const invalidLabel = await bridge.dispatch('run', { a, b, aLabel: 'EVT', bLabel: 'DVT:2', options: {} });
  assert.equal(invalidLabel.type, 'error');
  assert.match(invalidLabel.message, /版次名稱/);
  const hostileNet = b.map(input => input.path.endsWith('.dat') ? file(input.path, new TextDecoder().decode(input.bytes).replaceAll('I2C_SDA', '=1+1')) : input);
  const hostileRun = await bridge.dispatch('run', { a, b: hostileNet, aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.equal(hostileRun.type, 'result', hostileRun.message);
  python.FS.writeFile('/fixture/hostile.xlsx', new Uint8Array(hostileRun.result.artifacts.find(artifact => artifact.key === 'xlsx').bytes));
  assert.equal(python.runPython(`from openpyxl import load_workbook\nw=load_workbook('/fixture/hostile.xlsx')\nassert any(c.value == '=1+1' for s in w for row in s for c in row)\nassert all(c.data_type == 's' for s in w for row in s for c in row if c.value == '=1+1')\nassert all(w['統計'][f'F{row}'].data_type == 'f' for row in range(3, 12))\nTrue`), true);
  const key = run.result.rows[0].key;
  const tracker = await bridge.dispatch('tracker', {
    template: artifacts.get('xlsx').bytes, rows: run.result.rows, aLabel: 'EVT', bLabel: 'DVT',
    replies: { [key]: { disp: '修改', owner: 'Synthetic RD', target_rev: 'PVT', note: '=1+1', filled: '2026-10-12' } },
  });
  assert.equal(tracker.type, 'result', tracker.message);
  assert.equal(artifacts.get('xlsx').name, 'AutoCheck_tracker_EVT_vs_DVT.xlsx');
  const localDay = python.runPython("import datetime\ndatetime.datetime.now().strftime('%Y%m%d')");
  assert.equal(tracker.result.name, 'AutoCheck_tracker_EVT_vs_DVT_回覆_' + localDay + '.xlsx');
  python.FS.writeFile('original-tracker.xlsx', new Uint8Array(artifacts.get('xlsx').bytes));
  python.FS.writeFile('/fixture/replied.xlsx', new Uint8Array(tracker.result.bytes));
  // Columns are found by header name: the 2026-10-27 layout inserted 父項 after 狀態, which moved every later column.
  assert.equal(python.runPython(`from openpyxl import load_workbook\nw=load_workbook('/fixture/replied.xlsx')\nhead=[c.value for c in w['追蹤表'][1]]\nassert '父項' in head and '處置' in head\nowner, note = head.index('負責人'), head.index('備註')\nassert any(row[owner] == 'Synthetic RD' for row in w['追蹤表'].iter_rows(values_only=True))\nTrue`), true);
  assert.equal(python.runPython(`assert any(row[note].value == '=1+1' and row[note].data_type == 's' for row in w['追蹤表'].iter_rows())\nassert any(c.data_type == 'f' for row in w['追蹤表'].iter_rows(min_row=2) for c in row if c.column == head.index('PDF') + 1), 'PDF link formulas survive the safety pass'\nTrue`), true);
  assert.equal(python.runPython(`original = load_workbook('original-tracker.xlsx')
def formulas(book):
    return {(s.title, c.coordinate): c.value for s in book for row in s for c in row if c.data_type == 'f'}
assert formulas(original) == formulas(w)
assert original['版本資訊']['B5'].value == w['版本資訊']['B5'].value
assert all(row[owner].value is None for row in original['追蹤表'].iter_rows(min_row=2))
True`), true);
  // The download follows the set the page sends with it: with the set of the compare the copy has no extra column, with one
  // rule switched off afterwards its rows are marked 否 under 目前設定適用 (the built-in set travels as null and must arrive).
  const listed = JSON.stringify([...new Set(run.result.rows.map(row => row.rule))]);
  const rule = python.runPython(`import json\nfrom autocheck import rulepool\nnext(r for r in json.loads('${listed}') if r not in rulepool.PROTECTED_RULES)`);
  const without = JSON.parse(python.runPython(`json.dumps(rulepool.new_profile('審查', ['${rule}']))`));
  const marked = () => python.runPython(`w = load_workbook('/fixture/followed.xlsx')
head = [c.value for c in w['追蹤表'][1]]
sum(row[head.index('目前設定適用')] == '否' for row in w['追蹤表'].iter_rows(min_row=2, values_only=True)) if '目前設定適用' in head else -1`);
  for (const [ruleProfile, expected] of [[null, -1], [without, run.result.rows.filter(row => row.rule === rule).length]]) {
    const followed = await bridge.dispatch('tracker', {
      template: artifacts.get('xlsx').bytes, rows: run.result.rows, heldRows: run.result.heldRows ?? [], engine051: run.result.engine051,
      generated: run.result.meta.generated, switches: { tp_review: true, coupon_review: true }, ruleProfile, isAdmin: false,
      aLabel: 'EVT', bLabel: 'DVT', replies: {},
    });
    assert.equal(followed.type, 'result', followed.message);
    python.FS.writeFile('/fixture/followed.xlsx', new Uint8Array(followed.result.bytes));
    assert.equal(marked(), expected);
  }
  const datasheet = await bridge.dispatch('datasheet', { file: { path: 'TMP9999.pdf', bytes: python.FS.readFile('/fixture/datasheet.pdf').slice().buffer }, name: 'TMP9999', mpn: 'TMP9999' });
  assert.equal(datasheet.type, 'result', datasheet.message);
  assert.equal(Object.keys(datasheet.result.entry.table).length, 4);
  assert.match(datasheet.result.entry_yaml, /0x48/);
  assert.equal(datasheet.result.pageTexts[0].page, 1);
  assert.match(datasheet.result.pageTexts[0].text, /I2C Slave Address/);
  const family = await bridge.dispatch('datasheet', { file: { path: 'folder/ZZ9000GF.pdf', bytes: python.FS.readFile('/fixture/datasheet.pdf').slice().buffer }, name: 'ZZ9000GF', mpn: '' });
  assert.equal(family.type, 'result', family.message);
  assert.equal(family.result.entry.name, 'ZZ9000GF');
  assert.equal(family.result.entry.mpn, '(?<![A-Z0-9])ZZ9000(?![0-9])');
  const repeated = await bridge.dispatch('run', { a, b, aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.deepEqual(repeated.result.rows.map(row => row.key), run.result.rows.map(row => row.key));
  await python.runPythonAsync(`
from openpyxl import Workbook
w = Workbook()
s = w.active
s.append(['Title Block', 'Synthetic Agile BOM'])
s.append(['BOM'])
s.append(['Level', 'Find Num', 'Main / Sub', 'Item Number', 'Item Description', 'Qty', 'Ref Des', 'Mfr. Name', 'Mfr. Part Number'])
for n, (ref, value) in enumerate([('C1', 'MLCC 1uF 6.3V'), ('U1', 'TMP451'), ('R1', '2.2Kohm'), ('R2', '2.2Kohm')], 1):
    s.append(['1', str(n), 'M', 'PN_' + ref, value, '1', ref, 'Synthetic', value])
s.append(['1', '5', 'M', 'PROGRAMMED_A', 'Synthetic programmed part', '1', 'FOR J99'])
s.append(['1', '6', 'M', 'PROGRAMMED_B', 'Synthetic programmed part', '1', 'FOR J98'])
w.save('/fixture/agile.xlsx')
`);
  const agileBom = { path: 'agile.xlsx', bytes: python.FS.readFile('/fixture/agile.xlsx').slice().buffer };
  const agileRun = await bridge.dispatch('run', {
    a: [...a.filter(input => !input.path.endsWith('bom.csv')), agileBom],
    b: [...b.filter(input => !input.path.endsWith('bom.csv')), agileBom], aLabel: 'EVT', bLabel: 'DVT',
    options: { config: 'power_tree:\n  library: /work/untrusted-power-parts.yaml\n' },
  });
  assert.equal(agileRun.type, 'result', agileRun.message);
  assert.ok(agileRun.result.findings.some(finding => finding.rule === 'MLCC_DERATING'));
  const unresolved = agileRun.result.rows.filter(row => row.rule === 'BOM_REF_UNRESOLVED');
  assert.equal(unresolved.length, 2);
  assert.equal(new Set(unresolved.map(row => row.key)).size, 2);
  assert.ok(unresolved.every(row => row.key.length > 'BOM_REF_UNRESOLVED|'.length && !row.key.includes('#')));
  assert.ok(!agileRun.result.inputIssues.some(([level]) => level === 'ERROR'));
  assert.ok(!agileRun.result.warnings.some(warning => /power tree skipped|未完整完成/.test(warning)));
  await python.runPythonAsync(`
w = load_workbook('/fixture/agile.xlsx')
s = w.active
for col in range(1, s.max_column + 1):
    s.cell(8, col).value, s.cell(9, col).value = s.cell(9, col).value, s.cell(8, col).value
w.save('/fixture/agile-reordered.xlsx')
`);
  const reordered = await bridge.dispatch('run', { a, b: [...b.filter(input => !input.path.endsWith('bom.csv')), { path: 'agile.xlsx', bytes: python.FS.readFile('/fixture/agile-reordered.xlsx').slice().buffer }], aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.equal(reordered.type, 'result', reordered.message);
  assert.deepEqual(reordered.result.rows.filter(row => row.rule === 'BOM_REF_UNRESOLVED').map(row => [row.title, row.key]).sort(), unresolved.map(row => [row.title, row.key]).sort());
  const invalidPower = await bridge.dispatch('run', { a, b, options: { config: 'power_tree: []' } });
  assert.equal(invalidPower.type, 'error');
  assert.match(invalidPower.message, /power_tree 設定/);
  const missing = await bridge.dispatch('run', { a: [], b, options: {} });
  assert.match(missing.message, /缺少必要 netlist/);
  const ambiguous = await bridge.dispatch('run', { a: [...a, file('other/pstchip.dat')], b, options: {} });
  assert.match(ambiguous.message, /多個 pstchip/);
  const pdfRun = contents => bridge.dispatch('run', { a, b: [...b.slice(0, -1), file('DVT/schematic.pdf', contents)], aLabel: 'EVT', bLabel: 'DVT', options: {} });
  // Exercise the same reusable synthetic board through the real worker, including both custom libraries.
  python.FS.writeFile('/fixture/parity_board.py', await readFile(new URL('./fixtures/parity_board.py', import.meta.url)));
  python.FS.writeFile('/fixture/control-page.dsn', await readFile(new URL('./fixtures/control-page.dsn', import.meta.url)));
  python.runPython("import runpy\nmake_board = runpy.run_path('/fixture/parity_board.py')['write_board']\nfor side in 'AB': make_board(Path('/fixture/parity') / side, side)");
  const parityFiles = side => {
    const directory = '/fixture/parity/' + side;
    return python.FS.readdir(directory).filter(name => !name.startsWith('.')).map(name => ({
      path: side + '/' + name, bytes: python.FS.readFile(directory + '/' + name).slice().buffer,
    }));
  };
  const checked = await bridge.dispatch('single', { b: parityFiles('B'), bLabel: 'B', options: {} });
  assert.equal(checked.type, 'result', checked.message);
  assert.deepEqual([checked.result.findings.length, checked.result.rows.length], [57, 57]);
  const parity = { a: parityFiles('A'), b: parityFiles('B'), aLabel: 'EVT', bLabel: 'DVT' };
  const candidate = python.runPython(`
import json
from autocheck.rulefile import hashes
rule = dict(id="USR_TEST", rev=1, name="測試", severity="ERROR", help="測試用電壓下限", source="test",
            target=dict(kind="net", net="*"), expect=[dict(m="net.volts", op="ge", v=dict(q=15, u="V"))])
doc = dict(format=1, version="2026.12.29", rules=[rule])
rule["signed"] = dict(proposed_by="test", approved_by="test", date="2026-12-29", hash=hashes.rule_hash(rule, doc))
doc["sha256"] = hashes.file_hash(doc)
json.dumps(doc, ensure_ascii=False)`);
  const preview = await bridge.dispatch('rulepool', { action: 'preview', candidate });
  assert.equal(preview.type, 'result', preview.message);
  assert.equal(preview.result.added[0].id, "USR_TEST");
  const ruled = await bridge.dispatch('run', { ...parity, options: { ruleFile: candidate } });
  assert.equal(ruled.type, 'result', ruled.message);
  assert.equal(ruled.result.engine051.ruleFile.file.version, "2026.12.29");
  assert.ok(ruled.result.rows.some(row => row.rule === 'USR_TEST'));
  const session060 = { version: 1, projectName: 'TEST', id: JSON.stringify(['TEST', 'EVT', 'DVT']),
    result: ruled.result, savedAt: '2026-12-29T00:00:00.000Z', replies: {}, history: [] };
  parseSessionSnapshot(session060);
  assert.deepEqual(await importBackup(new File([await exportBackup(session060)], 'test.autocheck.zip')), session060);
  const original = await bridge.dispatch('run', { ...parity, options: {} });
  assert.equal(original.type, 'result', original.message);
  assert.deepEqual([original.result.findings.length, original.result.rows.length], [124, 124]);
  assert.deepEqual(original.result.rows.filter(row => row.rule === "I2C_RISE_BUDGET").map(row => row.key).sort(),
    ["I2C_RISE_BUDGET|I2C_QA_SCL", "I2C_RISE_BUDGET|I2C_QA_SDA"]);
  const rowKey = original.result.rows[0].key;
  const reused = await bridge.dispatch('run', { ...parity, replies: { [rowKey]: { disp: '修改', owner: '測試組', target_rev: 'R3', note: '=1+1', filled: '2026-11-29' } }, options: {
    library: 'devices: [{name: ZZ9000GF, mpn: ZZ9000GF, fixed: 72}]',
    powerLibrary: file('power.yaml', 'loads: [{name: Test load, mpn: QA_GPIO_DRIVER, pins: [{pin: VDD, v: 2.7}]}]'),
  } });
  assert.equal(reused.type, 'result', reused.message);
  assert.deepEqual(reused.result.powerTree.rails.P3V3.vcands.map(item => item.v), [3.3, 2.7]);
  assert.equal(reused.result.i2cMap.devices.U5.addr, 0x48);
  assert.match(reused.result.i2cMap.devices.U5.addr_note, /未驗證/);
  python.FS.writeFile('/fixture/rerun.xlsx', new Uint8Array(reused.result.artifacts.find(a => a.key === 'xlsx').bytes));
  assert.equal(python.runPython("w = load_workbook('/fixture/rerun.xlsx')\ns = w['追蹤表']\nh = [c.value for c in s[1]]\nr, = [r for r in list(s.rows)[1:] if r[h.index('備註')].value == '=1+1']\nassert r[h.index('備註')].data_type == 's'\nassert [r[h.index(k)].value for k in ['處置','負責人','預計版次','填寫日期']] == ['修改','測試組','R3','2026-11-29']\nTrue"), true);
  const wrongFile = await pdfRun('invalid PDF');
  assert.equal(wrongFile.type, 'error');
  assert.match(wrongFile.message, /B 版.*schematic\.pdf.*重新匯出 PDF/);
  const brokenPdf = await pdfRun('%PDF-1.7\ntruncated');
  assert.equal(brokenPdf.type, 'error');
  assert.match(brokenPdf.message, /B 版.*schematic\.pdf.*重新匯出 PDF/);
  python.runPython("from pypdf import PdfWriter\nfrom pypdf.generic import NameObject, FloatObject\nw = PdfWriter()\nw.add_blank_page(width=300, height=400)[NameObject('/UserUnit')] = FloatObject(1e308)\nw.write('/fixture/extreme.pdf')");
  const partial = await bridge.dispatch('run', { a, b: [...b.slice(0, -1), { path: 'DVT/schematic.pdf', bytes: python.FS.readFile('/fixture/extreme.pdf').slice().buffer }], aLabel: 'EVT', bLabel: 'DVT', options: {} });
  assert.equal(partial.type, 'result', partial.message);
  assert.equal(partial.result.partial, true);
  assert.ok(partial.result.warnings.some(warning => /B 版電路圖 PDF（schematic\.pdf）無法標註：.*其他報表照常產生/.test(warning)));
  assert.ok(partial.result.artifacts.some(artifact => artifact.key === 'xlsx'));
  assert.ok(!partial.result.artifacts.some(artifact => artifact.key === 'schematic'));
  assert.ok(bridge.messages.some(message => message.type === 'progress'));
  assert.deepEqual(python.FS.readdir('/work'), ['.', '..']);

  if (process.env.AUTOCHECK_TEST_238902AD === '1') {
    const archived = new Map();
    for (const file of ['autocheck.worker.js', 'browser_bridge.py', 'browser_compat.py', 'power_tree_compat.py', 'engine/manifest.json']) {
      const source = spawnSync('git', ['show', '238902ad:public/comparison/' + file], { encoding: 'utf8' });
      assert.equal(source.status, 0, source.stderr);
      archived.set(file, source.stdout);
    }
    const oldManifest = JSON.parse(archived.get('engine/manifest.json'));
    assert.equal(oldManifest.revision, '2026-12-02');
    for (const { path } of oldManifest.files) {
      const file = 'engine/' + path;
      const source = spawnSync('git', ['show', '238902ad:public/comparison/' + file]);
      assert.equal(source.status, 0, source.stderr.toString());
      archived.set(file, source.stdout);
    }
    const oldWorker = worker(startPython, archived);
    const previous = await oldWorker.dispatch('run', { a: controlKit('A1'), b: controlKit('B1'), aLabel: 'A1', bLabel: 'B1', options: {} });
    assert.equal(previous.type, 'result', previous.message);
    const result = previous.result;
    assert.ok(result.ctrlPull.tables.warn.length > 0 && result.ruleNames.CTRL_PULL_NONE);
    assert.ok(!('engineNotes' in result) && !('i2cMissing' in result) && !('gpioComplete' in result.ctrlPull) && !('listTokensEmpty' in result.ctrlPull));
    const snapshot = {
      version: 1, projectName: 'TEST', id: JSON.stringify(['TEST', 'A1', 'B1']), result,
      savedAt: '2026-12-03T00:00:00.000Z', replies: {}, history: [],
    };
    const validated = parseSessionSnapshot(snapshot);
    const backup = await exportBackup(validated);
    const restored = await importBackup(new File([backup], 'old.autocheck.zip'));
    // The old worker recorded its /work/request-N input folders. A backup keeps them as stored: every string, number,
    // key and report byte comes back unchanged, and the page only shows a reminder at 匯出備份 (2026-12-04).
    assert.equal(recordedSourcePaths(validated), true);
    assert.deepEqual(restored, validated);
    assert.deepEqual(restored.result.rows.map(row => row.key), snapshot.result.rows.map(row => row.key));
    t.diagnostic(`${restored.result.artifacts.length} reports and ${restored.result.rows.length} tracking rows came back unchanged; the recorded work folder is detected for the reminder.`);
    t.diagnostic('Opened and restored the actual 238902ad worker result for the synthetic board.');
  }
});
