import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const publicRoot = new URL('../../public/comparison/', import.meta.url);
const fixtureRoot = new URL('fixtures/', import.meta.url);
const nativePython = process.env.AUTOCHECK_PYTHON;
const nativeOnly = { skip: !nativePython && 'Set AUTOCHECK_PYTHON and PYTHONPATH for the native AutoCheck draw.io regression' };

test('AutoCheck 0.5.1 manifest includes both original draw.io renderers and verifies every deployed source', async () => {
  const manifest = JSON.parse(await readFile(new URL('engine/manifest.json', publicRoot), 'utf8'));
  assert.equal(manifest.origin, 'AutoCheck 0.5.1 portable VERSION.txt');
  assert.equal(manifest.revision, '2026-12-17.2');
  assert.equal(manifest.sourceSha256, '079146ecd4e4433dd58290b35c3e20333dbd6a619284ea101014f0f8f0236855');
  const paths = manifest.files.map(file => file.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const renderer of ['power_tree_drawio.py', 'i2c_block_drawio.py']) {
    assert.ok(paths.includes(`autocheck/report/${renderer}`));
  }
  for (const file of manifest.files) {
    assert.match(file.path, /^(autocheck\/.*\.py|config\/[\w-]+\.yaml)$/);
    const bytes = await readFile(new URL(`engine/${file.path}`, publicRoot));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
  }
});

const setup = String.raw`
import json
from pathlib import Path
import runpy
import sys
import tempfile
import xml.etree.ElementTree as ET
sys.dont_write_bytecode = True
root = Path(sys.argv[1])
sys.path.insert(0, str(root / 'engine'))
runpy.run_path(str(root / 'browser_compat.py'))
runpy.run_path(str(root / 'power_tree_compat.py'))
bridge = runpy.run_path(str(root / 'browser_bridge.py'))
fixtures = Path(sys.argv[2])
`;

function runPython(script, timeout = 60_000) {
  const result = spawnSync(nativePython, ['-c', setup + script, fileURLToPath(publicRoot), fileURLToPath(fixtureRoot)], {
    encoding: 'utf8', timeout, env: { ...process.env, PYTHONUTF8: '1' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

test('Browser engine returns independent editable Power Tree and I²C A/B files with stable artifact keys', nativeOnly, t => {
  t.diagnostic(runPython(String.raw`
with tempfile.TemporaryDirectory() as temporary:
    work = Path(temporary)
    payload = {
        'a': [str(path) for path in (fixtures / 'A').iterdir() if path.is_file()],
        'b': [str(path) for path in (fixtures / 'B').iterdir() if path.is_file()],
        'aLabel': 'EVT&舊', 'bLabel': 'DVT&新', 'options': {},
    }
    result = bridge['_run'](payload, work, lambda _: None)
    artifacts = {item['key']: item for item in result['artifacts']}
    keys = {'power_drawio_a', 'power_drawio_b', 'i2c_drawio_a', 'i2c_drawio_b'}
    assert keys <= artifacts.keys(), artifacts.keys()
    assert len({artifacts[key]['path'] for key in keys}) == 4
    node_counts = []
    for key in keys:
        artifact = artifacts[key]
        assert artifact['mime'] == 'application/vnd.jgraph.mxfile'
        assert artifact['name'].endswith('.drawio')
        xml = Path(artifact['path']).read_text(encoding='utf-8')
        assert '/__autocheck_local__/' not in xml
        document = ET.fromstring(xml)
        assert document.tag == 'mxfile'
        for page in document.findall('diagram'):
            ids = [item.get('id') for item in page.iter() if item.tag in {'mxCell', 'object'} and item.get('id')]
            assert len(ids) == len(set(ids))
            assert {'0', '1'} <= set(ids)
            if key == 'power_drawio_a':
                nodes = page.findall(".//object/mxCell[@vertex='1']")
                assert nodes, 'A Power Tree needs actual rail or converter nodes'
                intro = page.find(".//mxCell[@id='hdr']").attrib['value']
                assert '單板圖，沒有比對對象，本圖沒有變更顏色' in intro, intro
                assert '沒有算出來' not in intro, intro
                node_counts.append(len(nodes))
            for edge in page.iter('mxCell'):
                if edge.get('edge') != '1':
                    continue
                assert edge.get('source') in ids
                assert edge.get('target') in ids or edge.find("mxGeometry/mxPoint[@as='targetPoint']") is not None
                assert edge.find('mxGeometry').get('relative') == '1'
        if key.startswith('i2c'):
            assert 'stencil(' in xml and 'jumpStyle=arc' in xml
    assert {'xlsx', 'pdf', 'json', 'ptree_html', 'i2c_html', 'i2c_block_html'} <= artifacts.keys()
    assert not {'ptree_drawio', 'i2c_block_drawio'} & artifacts.keys()
print(f'A Power Tree node counts by draw.io page: {node_counts}')
`));
});

test('A draw.io generation never overwrites B and a renderer failure preserves successful reports', nativeOnly, () => {
  runPython(String.raw`
from types import SimpleNamespace
from unittest.mock import patch
from autocheck.report import power_tree_drawio

with tempfile.TemporaryDirectory() as temporary:
    out = Path(temporary)
    b_file = out / 'power_tree_EVT_A.drawio'
    b_file.write_text('<mxfile>B original</mxfile>', encoding='utf-8')
    rail = {'v': 12.0, 'members': ['VIN'], 'loads': [], 'conns': []}
    tree = {'rows': [{'level': 0, 'tree': 'VIN', 'kind': 'input'}], 'orphans': [], 'edges': [], 'rails': {'VIN': rail}}
    result = SimpleNamespace(a=SimpleNamespace(label='EVT'), b=SimpleNamespace(label='EVT_A'), generated='test',
                             power_tree_a=tree, i2c_map_a={}, warnings=[])
    paths = {'ptree_drawio': b_file}
    bridge['_drawio_outputs'](result, out, paths)
    a_file = paths['power_drawio_a']
    assert a_file != b_file and a_file.name == 'power_tree_EVT_A_2.drawio'
    assert paths['power_drawio_b'] == b_file
    assert b_file.read_text(encoding='utf-8') == '<mxfile>B original</mxfile>'
    previous_a = a_file.read_text(encoding='utf-8')
    first_html = paths['ptree_html_a']
    assert first_html.suffix == '.html'
    previous_html = first_html.read_text(encoding='utf-8')
    with patch.object(power_tree_drawio, 'render_drawio', side_effect=RuntimeError('synthetic renderer failure')):
        bridge['_drawio_outputs'](result, out, {})
    assert a_file.read_text(encoding='utf-8') == previous_a
    assert b_file.read_text(encoding='utf-8') == '<mxfile>B original</mxfile>'
    assert not (out / 'power_tree_EVT_A_3.drawio').exists()
    assert (out / 'power_tree_EVT_A_2.html').is_file()
    assert first_html.read_text(encoding='utf-8') == previous_html
    assert any('synthetic renderer failure' in warning for warning in result.warnings)
print('A/B filename collision and isolated draw.io failure verified')
`);
});

test('Browser partial-report fallback keeps old report keys and both draw.io revisions', nativeOnly, () => {
  runPython(String.raw`
namespace = bridge['_run'].__globals__
original = namespace['write_outputs']
def partial_output(*args, **kwargs):
    original(*args, **kwargs)
    raise RuntimeError('synthetic late report failure')
namespace['write_outputs'] = partial_output
with tempfile.TemporaryDirectory() as temporary:
    result = bridge['_run']({
        'a': [str(path) for path in (fixtures / 'A').iterdir() if path.is_file()],
        'b': [str(path) for path in (fixtures / 'B').iterdir() if path.is_file()],
        'aLabel': 'EVT', 'bLabel': 'DVT', 'options': {},
    }, Path(temporary), lambda _: None)
    keys = {item['key'] for item in result['artifacts']}
    assert {'power_drawio_a', 'power_drawio_b', 'i2c_drawio_a', 'i2c_drawio_b',
            'xlsx', 'pdf', 'json', 'ptree_html', 'i2c_html', 'i2c_block_html'} <= keys, keys
    assert any('synthetic late report failure' in warning for warning in result['warnings'])
print('partial-report artifacts retain all stable names after A draw.io generation')
`);
});


test('Native PDF keeps the embedded TrueType Chinese font when the engine can load one', nativeOnly, () => {
  runPython(String.raw`
import os
from reportlab.pdfgen import canvas
from pypdf import PdfReader
from autocheck.report.pdf_report import _CJK_CANDIDATES, _FONT
kind = bridge['_pdf_font']()
has_truetype = any(os.path.exists(path) for path, _ in _CJK_CANDIDATES)
assert kind == ('embedded' if has_truetype else 'cid'), kind
assert _FONT['cjk'] and _FONT['name'] == ('CJK' if has_truetype else 'MSung-Light')
with tempfile.TemporaryDirectory() as temporary:
    path = Path(temporary) / 'font.pdf'
    c = canvas.Canvas(str(path))
    c.setFont(_FONT['name'], 12)
    c.drawString(20, 40, '與在新版併成同一條')
    c.save()
    doc = PdfReader(path)
    fonts = [entry.get_object() for entry in doc.pages[0]['/Resources']['/Font'].values()]
    if has_truetype:
        assert any('/FontFile2' in font.get('/FontDescriptor', {}) for font in fonts)
    text = doc.pages[0].extract_text()
    assert '與在新版' in text and '?' not in text, text
`);
});


test('Traditional Chinese report font falls back to the CID face with the matching CNS CMap without altering text', nativeOnly, () => {
  runPython(String.raw`
from reportlab.pdfgen import canvas
from pypdf import PdfReader
from autocheck.report import pdf_report
pdf_report._CJK_CANDIDATES[:] = []          # a slim server image: no TrueType Chinese font
kind = bridge['_pdf_font']()
assert kind == 'cid' and pdf_report._FONT == {'name': 'MSung-Light', 'bold': 'MSung-Light', 'cjk': True}, kind
assert bridge['_pdf_font']() == 'cid'
with tempfile.TemporaryDirectory() as temporary:
    path = Path(temporary) / 'font.pdf'
    c = canvas.Canvas(str(path))
    c.setFont('MSung-Light', 12)
    c.drawString(20, 40, '與在新版併成同一條')
    c.save()
    doc = PdfReader(path)
    fonts = [entry.get_object() for entry in doc.pages[0]['/Resources']['/Font'].values()]
    assert any(font.get('/BaseFont') == '/MSung-Light' and font.get('/Encoding') == '/UniCNS-UCS2-H' for font in fonts)
    assert '與在新版' in doc.pages[0].extract_text()
`);
});


test('Without TrueType and CID Chinese fonts the bridge reports none and the engine keeps its English fallback', nativeOnly, () => {
  runPython(String.raw`
from autocheck.report import pdf_report
pdf_report._CJK_CANDIDATES[:] = []
def unavailable(_name):
    raise OSError('no CID data')
bridge['_pdf_font'].__globals__['UnicodeCIDFont'] = unavailable
assert bridge['_pdf_font']() == 'none'
assert pdf_report._FONT == {'name': 'Helvetica', 'bold': 'Helvetica-Bold', 'cjk': False}
`);
});

test('The missing-address hint names the same datasheets folder for two worker requests and the server (2026-12-04)', { ...nativeOnly, timeout: 600_000 }, t => {
  t.diagnostic(runPython(String.raw`
import shutil
from unittest.mock import patch
from openpyxl import load_workbook
from autocheck.checks import i2c_map

make_board = runpy.run_path(str(fixtures / 'parity_board.py'))['write_board']
with tempfile.TemporaryDirectory() as temporary:
    base = Path(temporary)
    for side in 'AB':
        make_board(base / 'boards' / side, side)
    payload = lambda: {'a': [str(p) for p in (base / 'boards' / 'A').iterdir() if p.is_file()],
                       'b': [str(p) for p in (base / 'boards' / 'B').iterdir() if p.is_file()],
                       'aLabel': 'A', 'bLabel': 'B', 'options': {}}
    # The browser worker keeps the engine at /engine and stages each request in /work/request-N, so the engine shows
    # the datasheet folder relative to "/". The same layout is rebuilt here under a temporary folder.
    library = base / 'browser' / 'engine' / 'config' / 'i2c_devices.yaml'
    library.parent.mkdir(parents=True)
    shutil.copy(i2c_map.LIB_DEFAULT, library)
    seen = {}
    for name in ('request-3', 'request-8', 'server'):
        work = base / 'browser' / 'work' / name if name != 'server' else Path(tempfile.mkdtemp(prefix='autocheck-'))
        work.mkdir(parents=True, exist_ok=True)
        if name == 'server':
            result = bridge['_run'](payload(), work, lambda _: None)
        else:
            with patch.object(i2c_map, 'LIB_DEFAULT', library):
                result = bridge['_run'](payload(), work, lambda _: None)
        [row] = [row for row in result['rows'] if row['rule'] == 'I2C_LIB_MISSING']
        [finding] = [finding for finding in result['findings'] if finding.get('rule') == 'I2C_LIB_MISSING']
        index = result['findings'].index(finding)
        [wording] = [item for item in result['findingWording'] if item['index'] == index]
        xlsx = next(item['path'] for item in result['artifacts'] if item['key'] == 'xlsx')
        cells = [str(cell.value) for line in load_workbook(xlsx)['追蹤表'].iter_rows() for cell in line
                 if isinstance(cell.value, str) and '放進' in cell.value]
        hint = row['detail'].split('\n')[-1]
        assert '放進 datasheets (' in hint, (name, hint)
        for text in (row['detail'], row['wording']['detail'], finding['detail'], wording['detail'], *cells):
            assert 'work' not in text and 'request-' not in text and str(work) not in text, (name, text)
        assert cells and all(hint in cell for cell in cells), (name, cells)
        seen[name] = (row['key'], row['wording']['tag'], row['detail'], row['wording']['detail'], finding['detail'], tuple(cells))
        if name == 'server':
            shutil.rmtree(work, ignore_errors=True)
    assert seen['request-3'] == seen['request-8'] == seen['server'], seen
    assert seen['server'][0] == 'I2C_LIB_MISSING|U5' and 'A0=0' in seen['server'][2]
print('I2C_LIB_MISSING|U5 hint in two worker requests and the server: ' + seen['server'][2].split(chr(10))[-1][:30])
`, 540_000));
});
