"""Annotation fixes in browser_compat.py: progress while a drawing is boxed, the faster but identical character
dedupe, the cached page comments, and failure texts that name the cause."""
import json
import re
import sys
from pathlib import Path

import pytest

from autocheck_api.engine import ADAPTERS

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / 'public/comparison'
FIXTURES = ROOT / 'tests/comparison/fixtures'
sys.path.insert(0, str(FIXTURES))
sys.path.insert(0, str(ASSETS / 'engine'))
from dsn_revisions import revision_dsn
from autocheck.fakeschem import make_fake_schematic
from autocheck.report import pdf_annotate


@pytest.fixture(scope='module')
def bridge():
    namespace = {'__name__': 'test_annotation_bridge'}
    for name in ADAPTERS:
        path = ASSETS / name
        exec(compile(path.read_bytes(), str(path), 'exec'), namespace)
    return namespace


def dsn_inputs(root):
    sides = {}
    for side in ('a', 'b'):
        folder = root / side / 'design'
        folder.mkdir(parents=True)
        dsn = folder / 'drawing.dsn'
        dsn.write_bytes(revision_dsn(side == 'b'))
        pdf = folder / 'drawing.pdf'
        refs = ['R1', 'C1', 'U1', 'TP1' if side == 'b' else 'R2']
        make_fake_schematic(pdf, {1: 'Parts'}, {1: [(ref, 'Sample') for ref in refs]}, nets=['SampleNet'])
        sides[side] = [str(dsn), str(pdf)]
    return sides


def test_annotation_reports_each_page_and_stops_after_the_run(bridge, tmp_path):
    messages = []
    request = {'type': 'run', 'payload': {'root': str(tmp_path), **dsn_inputs(tmp_path)}}
    result = json.loads(bridge['autocheck_dispatch'](json.dumps(request), messages.append))
    assert not result['partial'], result['warnings']
    for side in ('A', 'B'):
        assert f'標註 {side} 版線路圖：讀取文字，第 1／1 頁' in messages
        checked = [m for m in messages if m.startswith(f'標註 {side} 版線路圖：核對框選位置')]
        assert checked and checked[0] == f'標註 {side} 版線路圖：核對框選位置，已核對 1 頁'
        assert all(re.fullmatch(rf'標註 {side} 版線路圖：核對框選位置，已核對 \d+ 頁', m) for m in checked)
    state = bridge['ANNOTATION_PROGRESS']
    assert state['report'] is None and state['side'] == '' and state['documents'] == []
    # Outside a run nothing is reported, even when a page is read again.
    import pdfplumber
    with pdfplumber.open(dsn_inputs(tmp_path / 'again')['b'][1]) as pdf:
        pdf.pages[0].dedupe_chars()
    assert state['report'] is None


def test_faster_dedupe_keeps_the_same_characters_in_the_same_order(bridge, tmp_path):
    import pdfplumber
    import pdfplumber.utils.text as original
    assert getattr(pdfplumber.utils.dedupe_chars, '_autocheck_browser_compat', False)
    assert not getattr(original.dedupe_chars, '_autocheck_browser_compat', False)
    path = tmp_path / 'glued.pdf'
    refs = [(f'R{n}', 'Sample') for n in range(1, 40)]
    make_fake_schematic(path, {1: 'Parts'}, {1: refs}, nets=['SampleNet'], bold_title=True, glue_pins=True)
    with pdfplumber.open(str(path)) as pdf:
        chars = pdf.pages[0].chars
        doubled = chars + [dict(char) for char in chars]  # a bold title is printed twice; so is every char here
        for source in (chars, doubled):
            for options in ({}, {'tolerance': 1.0}, {'tolerance': 1.0, 'extra_attrs': ('size',)}):
                fast = pdfplumber.utils.dedupe_chars(source, **options)
                slow = original.dedupe_chars(source, **options)
                assert len(fast) == len(slow) and all(a is b for a, b in zip(fast, slow))
        assert len(pdfplumber.utils.dedupe_chars(doubled, tolerance=1.0)) == len(original.dedupe_chars(chars, tolerance=1.0))


def test_page_comments_are_read_once_and_handed_out_as_copies(bridge, tmp_path):
    import pdfplumber
    from pdfplumber.page import Page
    assert getattr(Page.annots.fget, '_autocheck_browser_compat', False)
    path = tmp_path / 'plain.pdf'
    make_fake_schematic(path, {1: 'Parts'}, {1: [('R1', 'Sample')]}, nets=['SampleNet'])
    with pdfplumber.open(str(path)) as pdf:
        page = pdf.pages[0]
        first = page.annots
        first.append('changed by a caller')
        assert page.annots == first[:-1]
        assert page.annots is not page.annots


def test_failure_reasons_in_plain_words(bridge):
    from pypdf.errors import FileNotDecryptedError, PdfReadError
    failure = bridge['_annotation_failure']
    unclassified = bridge['UNCLASSIFIED_ANNOTATION_FAILURE']

    def caused(error, cause):
        error.__cause__ = cause
        return error

    assert failure(ValueError('PDF 第 2 頁 UserUnit 必須是有限正數')) == ('頁面尺寸或縮放比例（UserUnit）無法讀取', '請重新匯出 PDF 再比對')
    assert failure(FileNotDecryptedError('File has not been decrypted')) == ('檔案受密碼保護', '請匯出沒有密碼的 PDF 再比對')
    assert failure(caused(ValueError('page'), MemoryError()))[0] == '這台電腦的瀏覽器記憶體不夠，放不下這份圖面'
    assert failure(ValueError('PDF 正規化前後頁數不符。')) == ('PDF 正規化前後頁數不符', '請重新匯出 PDF 再比對')
    assert failure(PdfReadError('EOF marker not found'))[0] == '圖面內容不完整或頁面格式無法讀取'
    assert failure(caused(RuntimeError('wrapped'), PdfReadError('xref')))[0] == '圖面內容不完整或頁面格式無法讀取'
    assert failure(FileNotFoundError('drawing.pdf')) == ('無法讀寫圖面檔案', '請再比對一次')
    assert failure(KeyError('pins')) == (unclassified, '請把這段訊息回報給管理員')


def test_failed_annotation_names_the_cause_and_leaves_no_output(bridge, tmp_path):
    assert getattr(pdf_annotate.annotate_pdf, '_autocheck_browser_compat', False)
    out = tmp_path / 'annotated.pdf'

    def message(source, rows):
        with pytest.raises(ValueError) as caught:
            pdf_annotate.annotate_pdf(source, rows, {1: 'Parts'}, out, side='B')
        assert not out.exists() and not out.with_suffix('.annotations.json').exists()
        return str(caught.value)

    garbage = tmp_path / 'garbage.pdf'
    garbage.write_bytes(b'not a pdf at all')
    assert message(garbage, []) == ('B 版電路圖 PDF（garbage.pdf）無法標註：圖面內容不完整或頁面格式無法讀取。'
                                    '其他報表照常產生；請重新匯出 PDF 再比對')
    assert message(tmp_path / 'missing.pdf', []) == ('B 版電路圖 PDF（missing.pdf）無法標註：無法讀寫圖面檔案。'
                                                     '其他報表照常產生；請再比對一次')
    drawing = tmp_path / 'drawing.pdf'
    make_fake_schematic(drawing, {1: 'Parts'}, {1: [('R1', 'Sample')]}, nets=['SampleNet'])
    text = message(drawing, [object()])
    assert text.startswith('B 版電路圖 PDF（drawing.pdf）無法標註：比對程式處理這份圖面時遇到沒有處理到的情況。'
                           '其他報表照常產生；請把這段訊息回報給管理員。（技術訊息：AttributeError: ')
    assert text.endswith('）') and len(text) < 400
    assert bridge['ANNOTATION_PROGRESS']['side'] == ''
