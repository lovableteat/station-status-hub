"""Exercise the worker/server adapter namespace with the same synthetic OLE files."""
import json
import re
import sys
from pathlib import Path

import pytest
from openpyxl import load_workbook
from pdfminer.high_level import extract_text
from reportlab.pdfgen.canvas import Canvas

from autocheck_api.engine import ADAPTERS

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / 'public/comparison'
FIXTURES = ROOT / 'tests/comparison/fixtures'
sys.path.insert(0, str(FIXTURES))
sys.path.insert(0, str(ASSETS / 'engine'))
from dsn_revisions import revision_dsn
from autocheck import pipeline
from autocheck.fakeschem import make_fake_schematic
from autocheck.loader import build_design
from autocheck.parsers.dsn import read_part_props
from autocheck.report import pdf_annotate, pdf_report

UNCHECKED = ['線路連接', '基本 DRC', '電容耐壓', '短路／開路', 'BOM 與線路的一致性', 'Power Tree', 'I²C Map', '控制訊號 PU／PD']


@pytest.fixture(scope='module')
def bridge():
    namespace = {'__name__': 'test_bridge'}
    for name in ADAPTERS:
        path = ASSETS / name
        exec(compile(path.read_bytes(), str(path), 'exec'), namespace)
    return namespace


def inputs(root, pdf=False):
    sides = {}
    for side in ('a', 'b'):
        folder = root / side / 'design'
        folder.mkdir(parents=True)
        path = folder / 'drawing.dsn'
        path.write_bytes(revision_dsn(side == 'b'))
        sides[side] = [str(path)]
        if pdf:
            path = folder / 'drawing.pdf'
            refs = ['R1', 'C1', 'U1', 'TP1' if side == 'b' else 'R2']
            make_fake_schematic(path, {1: 'Parts'}, {1: [(ref, 'Sample') for ref in refs]}, nets=['SampleNet'])
            sides[side].append(str(path))
    return sides


def report_text(path):
    # pdfminer reads the fallback face's full-width slash back as U+2215; it is the same glyph on the page.
    return re.sub(r'\s+', '', extract_text(path)).replace('∕', '／')


def printed_notice(notice):
    """The notice as the PDF prints it: the fallback face has no 「²」, so the report writes 「I2C」 there."""
    text = re.sub(r'\s+', '', notice)
    return text if pdf_report._FONT['name'] == 'CJK' else text.replace('²', '2')


def dispatch(bridge, root, sides, kind='run'):
    request = {'type': kind, 'payload': {'root': str(root), **sides}}
    return json.loads(bridge['autocheck_dispatch'](json.dumps(request), lambda _: None))


def test_dsn_comparison_including_reports(bridge, tmp_path):
    sides = inputs(tmp_path, pdf=True)
    result = dispatch(bridge, tmp_path, sides)
    assert not result['partial'], result['warnings']
    assert result['scope'] == {'kind': 'dsn', 'parts': {'a': 4, 'b': 4}, 'notChecked': UNCHECKED}
    assert result['source']['a'] == result['source']['b'] == 'design'
    expected = ('沒有 Netlist：這次只比兩版 DSN 裡的零件與零件屬性（A 4 顆、B 4 顆）。'
                + '、'.join(UNCHECKED) + ' 都沒有檢查。')
    assert result['inputIssues'][0] == ['ERROR', expected]
    assert result['engineNotes'] == {k: {'status': 'skipped', 'reason': '沒有 Netlist'} for k in ('ctrlPull', 'i2c')}
    assert not any('skipped (' in w for w in result['warnings'])
    rows = {r['key']: r for r in result['rows']}
    assert set(rows) == {'PART_ADDED|TP1', 'PART_REMOVED|R2', 'DSN_PROP_CHANGED|C1', 'DSN_PROP_CHANGED|R1'}
    assert len(result['findings']) == len(result['rows']) == 4
    assert rows['DSN_PROP_CHANGED|C1']['detail'] == '請對照 change list 確認。\nOptional：（空白） → NI（改成不上件）'
    row = rows['DSN_PROP_CHANGED|R1']
    assert row['title'] == 'R1 的零件屬性有變更：Part Number、PCB Footprint'
    assert row['detail'] == '請對照 change list 確認。\nPart Number：Sample-A → Sample-B\nPCB Footprint：Shape-A → Shape-B'
    assert row['page'] == 1 and row['wording']['tag'] == '請確認'
    assert rows['PART_ADDED|TP1']['detail'].endswith('connected: 沒有 Netlist，接到哪裡沒有檢查')
    assert rows['PART_REMOVED|R2']['detail'].endswith('was connected: 沒有 Netlist，原本接到哪裡沒有檢查')
    artifacts = {item['key']: Path(item['path']) for item in result['artifacts']}
    assert len(artifacts) == len(result['artifacts'])
    assert {'pdf', 'xlsx', 'schematic', 'schematic_a', 'annotations', 'annotations_a', 'json', 'source'} <= artifacts.keys()
    assert not {'caps', 'todo', 'domains', 'circuit_a', 'circuit_b', 'i2c_html', 'i2c_html_a'} & artifacts.keys()
    document = json.loads(artifacts['json'].read_text(encoding='utf8'))
    assert document['scope'] == result['scope'] and document['inputIssues'] == result['inputIssues']
    assert all(path.stat().st_size for path in artifacts.values())
    annotations = json.loads(artifacts['annotations'].read_text(encoding='utf8'))
    assert annotations['rows']['DSN_PROP_CHANGED|R1']['boxed']
    report = report_text(artifacts['pdf'])
    assert printed_notice(expected) in report
    assert 'Reviewcomponentchanges' in report
    assert '本次改版差異：4筆' in report
    assert 'AppendixA:capacitorvoltagetable' not in report
    assert not result['overview']
    book = load_workbook(artifacts['xlsx'])
    assert any(expected in cells for cells in book['統計'].values)
    assert any('DSN_PROP_CHANGED|R1' in cells for cells in book['追蹤表'].values)
    assert any('零件屬性變更（DSN）' in cells for cells in book['規則說明'].values)


def test_the_notice_is_whole_in_the_fallback_font(bridge, tmp_path, monkeypatch):
    """The browser and the slim server image have no TrueType Chinese font. Their fallback face has no 「²」:
    the notice must not lose a character there (「I²C Map」 printed as 「IC Map」)."""
    monkeypatch.setattr(pdf_report, '_CJK_CANDIDATES', [])
    monkeypatch.setattr(pdf_report, '_FONT', dict(name='Helvetica', bold='Helvetica-Bold', cjk=False))
    monkeypatch.setattr(pdf_annotate, '_FONT', pdf_report._FONT)
    result = dispatch(bridge, tmp_path, inputs(tmp_path, pdf=True))
    assert pdf_report._FONT['name'] == 'MSung-Light'
    # What the page and the Excel say is unchanged.
    assert 'I²C Map' in result['inputIssues'][0][1]
    artifacts = {item['key']: Path(item['path']) for item in result['artifacts']}
    report = report_text(artifacts['pdf'])
    assert printed_notice(result['inputIssues'][0][1]) in report
    assert 'PowerTree、I2CMap、控制訊號PU／PD都沒有檢查。' in report
    assert 'ICMap' not in report


def test_cid_report_preserves_micro_units_ranges_and_pin_swaps(bridge, tmp_path, monkeypatch):
    monkeypatch.setattr(pdf_report, '_CJK_CANDIDATES', [])
    monkeypatch.setattr(pdf_report, '_FONT', dict(name='Helvetica', bold='Helvetica-Bold', cjk=False))
    assert bridge['_pdf_font']() == 'cid'
    path = tmp_path / 'units.pdf'
    canvas = Canvas(str(path))
    canvas.setFont(pdf_report._FONT['name'], 12)
    source = '去耦 0.1µF 10nF～1µF SDA ↔ SCL 4.7Ω'
    printed = '去耦 0.1μF 10nF~1μF SDA <-> SCL 4.7Ω'
    assert canvas.stringWidth(source) == canvas.stringWidth(printed)
    canvas.drawString(20, 720, source)
    canvas.save()
    assert report_text(path) == printed.replace(' ', '')


def test_reader_parity_and_mixed_inputs(bridge, tmp_path):
    sides = inputs(tmp_path)
    path = Path(sides['a'][0])
    files = {p.stem: p for p in (FIXTURES / 'A').glob('*.dat')}
    engine, _ = build_design('A', files)
    wanted = read_part_props(path, set(engine.parts))
    parts = bridge['dsn_placed_parts'](path)
    assert 'T1' in read_part_props(path) and 'T1' not in parts
    assert {ref: part.props for ref, part in parts.items()} == wanted
    assert set(parts) == set(engine.parts)
    sides['a'].extend(map(str, files.values()))
    for side in ('a', 'b'):
        bom = tmp_path / side / 'bom.csv'
        source = (FIXTURES / 'A' / 'bom.csv').read_text(encoding='utf-8-sig')
        lines = source.splitlines()
        # Change only the first BOM item's part number in B.
        import csv
        data = list(csv.reader(lines))
        if side == 'b':
            column = data[0].index('Part Number')
            data[1][column] = 'Sample-B'
        with bom.open('w', encoding='utf-8-sig', newline='') as stream:
            csv.writer(stream).writerows(data)
        sides[side].append(str(bom))
    result = dispatch(bridge, tmp_path, sides)
    assert 'A 版的 Netlist 這次沒有使用：另一版只有 DSN，兩版都用 DSN 裡的零件資料來比。' in result['warnings']
    assert result['source']['a'] == 'design'
    assert {r['rule'] for r in result['findings']} == {'PART_ADDED', 'PART_REMOVED', 'DSN_PROP_CHANGED', 'BOM_PN_CHANGED'}
    assert result['bomCheck'] == {} and result['powerTree'] == {} and result['i2cMap'] == {}


def test_bad_inputs_and_restore(bridge, tmp_path):
    sides = inputs(tmp_path)
    path = Path(sides['b'][0])
    original = pipeline.build_design, pipeline.diff_designs, pipeline.NetGraph
    for data in [b'Not a drawing', revision_dsn(table=False), revision_dsn(parts=False)]:
        path.write_bytes(data)
        with pytest.raises(ValueError) as caught:
            dispatch(bridge, tmp_path, sides)
        assert str(caught.value) == 'B 版 DSN（drawing.dsn）讀不到放在圖上的零件。請確認這是 OrCAD Capture 存檔的設計原檔（.DSN），或改放 Netlist 三份。'
        assert (pipeline.build_design, pipeline.diff_designs, pipeline.NetGraph) == original
    full = sorted(map(str, (FIXTURES / 'A').glob('*.dat')))
    cases = [
        ('run', [], 'A 版缺少必要 netlist：pstxnet, pstxprt, pstchip。沒有 Netlist 時，放這一版的 DSN 設計原檔也可以比零件與屬性。'),
        ('run', full, 'A 版有 Netlist 但沒有 DSN，另一版只有 DSN。兩版要用同一種資料才能比：請補上 A 版的 DSN，或補上另一版的 Netlist 三份。'),
        ('run', [*sides['a'], full[0]], 'A 版缺少必要 netlist：pstxnet, pstxprt'),
        ('run', [*sides['a'], *full[:2]], 'A 版缺少必要 netlist：pstxprt'),
        ('single', sides['a'], 'B 版缺少必要 netlist：pstxnet, pstxprt, pstchip。單板檢查的 Power Tree、I²C Map 與控制訊號都要 Netlist；只有 DSN 時請改用兩版比對。'),
    ]
    for kind, files, expected in cases:
        with pytest.raises(ValueError) as caught:
            dispatch(bridge, tmp_path, {**sides, 'b' if kind == 'single' else 'a': files}, kind)
        assert str(caught.value) == expected


def test_no_cjk_font_scope_in_pdf(bridge, tmp_path, monkeypatch):
    from autocheck.report import pdf_report
    monkeypatch.setitem(pdf_report._FONT, 'cjk', False)
    monkeypatch.setitem(pdf_report._FONT, 'name', 'Helvetica')
    monkeypatch.setitem(pdf_report._FONT, 'bold', 'Helvetica-Bold')
    monkeypatch.setattr(pdf_report, '_setup_font', lambda: None)
    monkeypatch.setitem(bridge, '_pdf_font', lambda: 'none')
    result = dispatch(bridge, tmp_path, inputs(tmp_path))
    assert not result['partial'], result['warnings']
    path = next(f['path'] for f in result['artifacts'] if f['key'] == 'pdf')
    report = ' '.join(extract_text(path).split())
    assert 'No Netlist. Compared placed parts and properties in both DSNs (A: 4 parts, B: 4 parts).' in report
    assert 'shorts/opens, BOM-to-netlist consistency, Power Tree, I2C Map, control-signal PU/PD.' in report
    assert result['inputIssues'][0][1].startswith('沒有 Netlist：')
