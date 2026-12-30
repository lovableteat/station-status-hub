"""Cross-check the PDF evidence shown alongside electrical analysis on locally generated drawings."""
import runpy
import sys
from pathlib import Path

from reportlab.pdfgen import canvas

ASSETS = Path(__file__).resolve().parents[2] / 'public/comparison'
sys.path.insert(0, str(ASSETS / 'engine'))
from autocheck.report import pdf_annotate

diagram_evidence = runpy.run_path(str(ASSETS / 'diagram_evidence.py'))['diagram_evidence']


def test_exact_local_labels_and_sheet_mapping(tmp_path, monkeypatch):
    pdf = tmp_path / 'nets.pdf'
    doc = canvas.Canvas(str(pdf), pagesize=(800, 600))
    doc.drawString(50, 520, 'R120')
    doc.drawString(650, 25, 'COVER')
    doc.showPage()
    doc.drawString(120, 500, 'R12')
    doc.drawString(150, 500, 'P3V3_SB')
    doc.drawString(600, 500, 'P12V_STBY')
    doc.drawString(120, 460, 'N4_MCU_SWDIO')
    doc.drawString(120, 440, 'RESET#')
    doc.drawString(650, 25, 'MCU SIGNALS')
    doc.showPage()
    doc.save()
    normalized, _ = pdf_annotate.normalize_pdf(pdf)
    pdf_annotate.remember_index(normalized.getvalue(), pdf_annotate.PageIndex(normalized))
    def unexpected_read(*_):
        raise AssertionError('read twice')

    monkeypatch.setattr(pdf_annotate, 'PageIndex', unexpected_read)
    found, unknown, empty = diagram_evidence(pdf, [
        dict(ref='R12', page=1, nets=['P3V3', 'P3V3_SB', 'N4_MCU_SWDIO', 'P12V_STBY', 'RESET', 'RESET#']),
        dict(ref='R1', page=1, nets=[]),
        dict(ref='', page=None, nets=[]),
    ], {1: 'MCU SIGNALS'})
    assert found['status'] == 'nearby' and found['page'] == 2
    assert found['matched'] == ['P3V3_SB', 'N4_MCU_SWDIO', 'RESET#']
    assert set(found['labelBoxes']) == set(found['matched'])
    x0, y0, x1, y1 = found['box']
    assert x0 == .15 and y0 < 1 / 6 < y1 and x1 < found['labelBoxes']['P3V3_SB'][0]
    assert unknown == dict(status='page', page=2, box=[], matched=[], labelBoxes={})
    assert empty['status'] == 'missing' and empty['page'] is None


def test_local_preview_only_keeps_located_pages(tmp_path):
    from autocheck_api.app import create_app
    from pypdf import PdfReader

    engine = create_app(token='').state.engine
    engine.load()
    preview = engine._dispatch.__globals__['_circuit_preview']
    pdf = tmp_path / 'drawing.pdf'
    doc = canvas.Canvas(str(pdf))
    for text in ['COVER', 'SCHEMATIC', 'NOTES']:
        doc.drawString(120, 500, text)
        doc.showPage()
    doc.save()
    (tmp_path / 'out').mkdir()
    rows = [dict(page=2, box=[.1, .1, .2, .2]), dict(page=2, box=[.3, .3, .4, .4]), dict(page=3, box=[])]
    response = {'artifacts': []}
    preview(response, tmp_path, pdf, 'b', rows)
    assert [row.get('preview') for row in rows] == [1, 1, None]
    artifact, = response['artifacts']
    assert artifact['key'] == 'circuit_preview_b'
    reader = PdfReader(tmp_path / 'out' / artifact['name'])
    assert len(reader.pages) == 1 and 'SCHEMATIC' in reader.pages[0].extract_text()


def test_ambiguous_drawings_and_glued_pin_numbers(tmp_path):
    pdf = tmp_path / 'parts.pdf'
    doc = canvas.Canvas(str(pdf), pagesize=(800, 600))
    doc.drawString(50, 400, 'R20')
    doc.drawString(50 + doc.stringWidth('R20') + 2, 400, '1')
    doc.drawString(50, 500, 'U1')
    doc.drawString(630, 25, 'POWER INPUT')
    doc.showPage()
    doc.drawString(100, 200, 'U1')
    doc.drawString(150, 200, 'U1')
    doc.drawString(630, 25, 'SIGNALS')
    doc.showPage()
    doc.save()
    exact, glued, repeated, unproven, specific = diagram_evidence(pdf, [
        dict(ref='R20', nets=[]), dict(ref='R201', nets=[]), dict(ref='U1', page=2),
        dict(ref='U1'), dict(ref='U1', page=1),
    ], {1: 'POWER INPUT', 2: 'SIGNALS'})
    assert exact['status'] == 'ref' and exact['page'] == 1
    assert glued['status'] == 'missing'
    assert repeated['status'] == 'ambiguous' and not repeated['box']
    assert unproven['status'] == 'ambiguous' and unproven['page'] is None
    assert specific['status'] == 'ref' and specific['page'] == 1


def test_unreadable_pdf_degrades_per_request(tmp_path):
    pdf = tmp_path / 'bad.pdf'
    pdf.write_bytes(b'not a drawing')
    for path in (None, pdf):
        rows = diagram_evidence(path, [dict(ref='R1'), dict(ref='R2')])
        assert [item['status'] for item in rows] == ['missing', 'missing']
