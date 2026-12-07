"""Browser/server adapter for the AutoCheck engine."""
import dataclasses
import datetime
import hashlib
import json
import os
import re
from html import escape
from pathlib import Path, PureWindowsPath
from contextlib import contextmanager

import yaml

from autocheck import pipeline, review, ui_results, wording_zh
from autocheck.checks import i2c_map as i2c
from autocheck.cli import SOURCE_FILE, no_i2c_page, note_source, write_outputs, write_single
from autocheck.config import DEFAULT, load_config
from autocheck.loader import classify_report, files_in
from autocheck.i2c_lib import accept_entry, draft_from_pdf, entry_yaml, page_text, validate_entry
from autocheck.pipeline import run, run_single
from autocheck.report import pdf_report
from autocheck.report.data_out import meta
from autocheck.tracking import TrackRow, expand_rows, link_root_causes
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont, defaultUnicodeEncodings


CID_FACE = 'MSung-Light'


def _pdf_font():
    """Chinese font for the PDF report and the annotated schematic: 'embedded' = the TrueType font the engine found
    (same as the desktop), 'cid' = ReportLab's Traditional Chinese CID face (not embedded; the browser and slim server
    images have no TrueType Chinese font), 'none' = neither, so the engine writes its English fallback."""
    font = pdf_report._FONT
    if font['name'] == CID_FACE:
        return 'cid'
    pdf_report._setup_font()
    if font['cjk']:
        return 'embedded'
    try:
        # ReportLab ships this face with a GB encoding in some versions. Match CNS1 glyphs to their own CMap;
        # otherwise PDF.js displays different characters.
        defaultUnicodeEncodings[CID_FACE] = ('cht', 'UniCNS-UCS2-H')
        pdfmetrics.registerFont(UnicodeCIDFont(CID_FACE))
    except Exception:  # noqa: BLE001  (CID data unavailable)
        return 'none'
    font.update(name=CID_FACE, bold=CID_FACE, cjk=True)
    return 'cid'


def _folder_datasheets(folder, texts):
    """Uploads retain one selected directory name above each directly selected PDF."""
    if not folder.is_dir():
        return []
    norm = [i2c._norm(text) for text in texts]
    entries = list(folder.iterdir())
    candidates = [*entries, *(child for parent in entries if parent.is_dir() for child in parent.iterdir())]
    paths = sorted(
        (path for path in candidates if path.is_file() and path.suffix.lower() == '.pdf'),
        key=lambda path: (path.relative_to(folder).as_posix().casefold(), path.relative_to(folder).as_posix()),
    )
    return [path for path in paths if len(stem := i2c._norm(path.stem)) >= 5
            and any(stem in text for text in norm)]


# The original engine's hint resolves this module attribute at call time. Extend
# only browser file discovery; the engine source and its integrity manifest stay
# unchanged, and no uploaded PDF becomes a signed library rule automatically.
i2c.matching_datasheets = _folder_datasheets


def _plain(value):
    if dataclasses.is_dataclass(value):
        return _plain(dataclasses.asdict(value))
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items() if k != '_findings'}
    if isinstance(value, (list, tuple, set)):
        return [_plain(v) for v in value]
    if isinstance(value, re.Pattern):
        return value.pattern
    if isinstance(value, (Path, datetime.date)):
        return str(value)
    return value


def _label(value, default):
    raw = str(value or '')
    if not raw.strip(' '):
        return default
    if (raw.endswith('.') or raw[-1].isspace()) or re.search(r'[/\\\[\]:*?"<>|\x00-\x1f\x7f]', raw):
        raise ValueError('版次名稱含檔名禁用字元，或以句點、空格結尾。請修改版次名稱')
    value = raw.strip()
    if len(value) > 80:
        raise ValueError('版次名稱不得超過 80 字')
    return value


def _yaml_doc(text):
    if not isinstance(text, str) or len(text.encode('utf-8')) > 2 * 1024 * 1024:
        raise ValueError('YAML 必須是文字且不得超過 2 MiB')
    doc = yaml.safe_load(text) or {}
    if not isinstance(doc, dict):
        raise ValueError('YAML 最上層必須是欄位對照')
    count = 0
    active = set()

    def check(value, depth=0):
        nonlocal count
        count += 1
        if count > 100000 or depth > 64:
            raise ValueError('YAML 結構過大或過深')
        if isinstance(value, (list, dict)):
            if id(value) in active:
                raise ValueError('YAML 不可包含循環別名')
            active.add(id(value))
            for child in value.values() if isinstance(value, dict) else value:
                check(child, depth + 1)
            active.remove(id(value))
    check(doc)
    return doc


def _option_text(value):
    return Path(value['file']).read_text(encoding='utf-8-sig') if isinstance(value, dict) else value


def _check_entry(item, existing=None):
    if not isinstance(item, dict):
        return ['位址規則必須是一筆欄位對照。'], []
    pins = item.get('addr_pins')
    if isinstance(pins, list):
        if item.get('base') is not None and len(pins) > 7:
            return ['base 加上這些位址腳的組合會超過 7-bit。'], []
        if any(pin == [] for pin in pins):
            return ['每支位址腳至少要有一個名稱。'], []
    try:
        errors, warnings = validate_entry(item, existing)
        if not errors:
            # The loader also converts fields such as fmax_khz when making a lookup entry.
            i2c._entry(item, '使用者簽核')
            json.dumps(_plain(item), allow_nan=False)
        return errors, warnings
    except (ValueError, TypeError, AttributeError, OverflowError) as error:
        return [f'規則內容無法讀取：{error}'], []


def _address_text(entry):
    if entry.fixed is not None:
        return f'固定 0x{entry.fixed:02X}'
    if entry.base is not None:
        return f"0x{entry.base:02X} + {''.join(pin[0] for pin in entry.addr_pins)}"
    if entry.table:
        return f'對照表 {len(entry.table)} 列'
    return '無位址 (repeater)' if entry.kind == 'buffer' else '缺位址表'


def _library(payload, root, *, for_comparison=False):
    path = root / 'i2c_devices_user.yaml'
    text = payload.get('yaml')
    text = 'devices: []\n' if text is None else text
    errors, warnings = [], []
    preview = payload.get('validateOnly') is True
    receipt = None
    previous_version = None
    try:
        doc = _yaml_doc(text)
        items = doc.get('devices')
        if not isinstance(items, list):
            raise ValueError('使用者位址庫必須包含 devices 清單')
        valid = []
        for n, item in enumerate(items, 1):
            name = item.get('name') if isinstance(item, dict) else None
            label = f"使用者位址庫第 {n} 筆（{name or '未命名'}）"
            err, warn = _check_entry(item)
            if for_comparison and err == ['缺 src']:
                # Validate every other field, including conversion by the lookup engine.
                err, warn = _check_entry(dict(item, src='未提供出處'))
                item = dict(item, verified=False)
                warnings.append(f'{label}缺少出處，位址表未驗證。')
            if err:
                reason = '、'.join(err)
                if for_comparison:
                    warnings.append(f'{label}已略過：{reason}')
                else:
                    errors.append(f'{label}：{reason}')
            else:
                valid.append(item)
            warnings.extend(f'{label}：{value}' for value in warn)
        candidate = _yaml_doc(payload['entryYaml']) if payload.get('entryYaml') is not None else payload.get('entry')
        if candidate is not None:
            if isinstance(candidate, dict):
                previous = [item for item in valid if item.get('name') == candidate.get('name')]
                previous_version = hashlib.sha256(yaml.safe_dump(previous, sort_keys=True).encode()).hexdigest()
            err, warn = _check_entry(candidate, valid)
            errors.extend(err)
            warnings.extend(warn)
        if not preview and not errors:
            # Only the job's temporary lookup file omits rejected rows. Keep the source YAML intact.
            lookup = text if valid == items else yaml.safe_dump(dict(doc, devices=valid), allow_unicode=True, sort_keys=False)
            path.write_text(lookup, encoding='utf-8')
            if candidate is not None and not errors:
                signed = accept_entry(candidate, payload.get('signedBy'), path)
                receipt = {key: signed[key] for key in ('name', 'signed_by', 'signed_date')}
                text = path.read_text(encoding='utf-8')
    except yaml.YAMLError as error:
        errors.append(f'YAML 格式錯誤：{error}')
    except (ValueError, TypeError, RecursionError) as error:
        errors.append(str(error))
    if preview:
        return {'errors': errors, 'warnings': warnings}
    cfg = load_config()
    cfg.setdefault('i2c', {})['user_library'] = str(path)
    entries = [dict(item.raw, origin=item.origin, verified=item.verified, addressText=_address_text(item))
               for item in i2c.load_library(cfg)]
    warnings.extend(i2c.LIB_WARNINGS)
    return {'entries': entries, 'yaml': text, 'errors': errors, 'warnings': warnings, 'signed': receipt, 'replacedRuleVersion': previous_version}


_ROLE_SUFFIX = {'.xls': 'bom', '.xlsx': 'bom', '.htm': 'bom', '.html': 'bom', '.csv': 'bom', '.bom': 'bom', '.txt': 'bom', '.dsn': 'dsn', '.pdf': 'pdf'}


def _role(path):
    """The website already lets the user pick one file per role and sends only those, so roles follow the
    file names (the 2026-10-15 loader rules). The 2026-10-22 engine's loader chooses by content across a
    whole design-kit folder and needs all three netlist files together, which single-file calls never satisfy."""
    name = path.name.lower()
    if name.startswith('i2c_map_declared') and path.suffix.lower() == '.csv':
        return 'i2c_declared'
    for key in ('pstxnet', 'pstxprt', 'pstchip'):
        if key in name and name.endswith('.dat'):
            return key
    if path.suffix.lower() == '.pdf' and name.startswith('autocheck'):
        return None
    return _ROLE_SUFFIX.get(path.suffix.lower())


def _classify(root):
    # files_in sorts before classify_report, including the first i2c_declared CSV.
    folder = root / 'candidates'
    paths = sorted(files_in(folder), key=lambda path: PureWindowsPath(path.relative_to(folder)))
    found, why = classify_report(paths)
    # Desktop bom_hint scans the parent recursively. Only examine parents that
    # exist inside the supplied tree, including for a manually selected trio.
    parents = set()
    if 'bom' in found and 'pstxnet' in found:
        for path in paths:
            if _role(path) != 'pstxnet' or path.parent == folder or path.parent.parent == folder:
                continue
            parents.add(path.parent.parent)
    bom_parents = []
    for parent in sorted(parents):
        if found['bom'].is_relative_to(parent) and found['pstxnet'].is_relative_to(parent):
            complete = True
        else:
            nearby, _ = classify_report([path for path in paths if path.is_relative_to(parent)])
            complete = 'bom' in nearby and 'pstxnet' in nearby
        if complete:
            bom_parents.append(parent.relative_to(folder).as_posix())
    return {'selected': {role: path.relative_to(folder).as_posix() for role, path in found.items()},
            'reasons': why, 'bomParents': bom_parents}


def _classified(paths, side, *, single=False):
    seen = {}
    for value in paths:
        path = Path(value)
        role = _role(path)
        if role is None:
            continue
        if role in seen:
            raise ValueError(f'{side} 版有多個 {role} 候選，請先選擇要使用的檔案')
        seen[role] = path
    missing = [name for name in ('pstxnet', 'pstxprt', 'pstchip') if name not in seen]
    if missing:
        message = f'{side} 版缺少必要 netlist：{", ".join(missing)}'
        if single:
            raise ValueError(message + '。單板檢查的 Power Tree、I²C Map 與控制訊號都要 Netlist；只有 DSN 時請改用兩版比對。')
        if len(missing) != 3:
            raise ValueError(message)
        if 'dsn' not in seen:
            raise ValueError(message + '。沒有 Netlist 時，放這一版的 DSN 設計原檔也可以比零件與屬性。')
    for role in ('pstxnet', 'pstxprt', 'pstchip'):
        if role not in seen:
            continue
        path = seen[role]
        if not path.stat().st_size:
            raise ValueError(f'{side} 版必要 netlist（{path.name}）是空檔，請重新匯出後比對')
    pdf = seen.get('pdf')
    if pdf:
        from pypdf import PdfReader
        from pypdf.errors import PdfReadError
        try:
            with pdf.open('rb') as stream:
                if stream.read(5) != b'%PDF-':
                    raise ValueError('檔頭無效')
                stream.seek(max(0, pdf.stat().st_size - 4096))
                if not stream.read().rstrip().endswith(b'%%EOF'):
                    raise ValueError('檔案末端不完整')
                stream.seek(0)
                try:
                    first = PdfReader(stream).pages[0]
                    if first.get('/Type') != '/Page':
                        raise ValueError('缺少可讀取的頁面')
                except PdfReadError as error:
                    # A valid page may contain a numeric UserUnit beyond pypdf's token limit.
                    # Independently read that page; the annotation step reports unsupported geometry.
                    if 'exceeds maximum allowed length' not in str(error):
                        raise
                    from pdfminer.pdfpage import PDFPage
                    stream.seek(0)
                    next(PDFPage.get_pages(stream, maxpages=1))
        except Exception as error:
            raise ValueError(f'{side} 版電路圖 PDF（{pdf.name}）讀不到有效頁面，請從 OrCAD 重新匯出 PDF，或改選另一份。') from error
    return seen


def _check_parsed_netlist(design, files, side):
    for role, records in (('pstxprt', design.parts), ('pstxnet', design.nets), ('pstchip', design.primitives)):
        if not records:
            raise ValueError(f'{side} 版必要 netlist（{files[role].name}）解析為零筆，請確認檔案後重新匯出')


@contextmanager
def _validated_designs(sides):
    """Validate the design produced by the engine's parser before it enters any check."""
    original = pipeline.build_design

    def build(label, files, cfg):
        design, warnings = original(label, files, cfg)
        _check_parsed_netlist(design, files, sides[label])
        return design, warnings

    # Both adapters serialize jobs. Restore the original entry point even on parse failure.
    pipeline.build_design = build
    try:
        yield
    finally:
        pipeline.build_design = original


def _artifact(path, key=None):
    mime = {'.pdf': 'application/pdf', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.json': 'application/json', '.csv': 'text/csv', '.txt': 'text/plain', '.html': 'text/html',
            '.drawio': 'application/vnd.jgraph.mxfile',
            }.get(path.suffix, 'application/octet-stream')
    return {'key': key or path.stem, 'name': path.name, 'mime': mime, 'path': str(path)}


def _drawio_outputs(result, out, paths):
    """Keep the upstream B renderers and expose independent A/B editable copies.

    The CLI owns B report generation, including its isolated renderer failures.
    A uses the same shared layouts without a comparison overlay. Browser-only
    key names never change the original engine or replace existing diagrams.
    """
    for original, key in (('ptree_drawio', 'power_drawio_b'), ('i2c_block_drawio', 'i2c_drawio_b')):
        path = paths.pop(original, None)
        if path is not None and path.is_file() and path.stat().st_size:
            paths[key] = path

    def write_a(kind, filename, make):
        # A and B labels may be equal or contain suffixes; never overwrite B's
        # existing file even when its label happens to match the A filename.
        target = out / filename
        suffix = 2
        while target.exists():
            target = out / f'{Path(filename).stem}_{suffix}{Path(filename).suffix}'
            suffix += 1
        try:
            xml = make()
            target.write_text(xml, encoding='utf-8')
            paths[kind] = target
        except Exception as error:
            target.unlink(missing_ok=True)
            result.warnings.append(f'A 版可編輯圖稿未產生（{kind}，{type(error).__name__}: {error}）')

    a_pdf = paths.get('schematic_a')
    page_map = {}
    if a_pdf and a_pdf.is_file():
        index = a_pdf.with_suffix('.annotations.json')
        if index.is_file():
            page_map = json.loads(index.read_text(encoding='utf-8')).get('page_map', {})

    def page_url(page):
        number = page_map.get(str(page))
        if number and a_pdf:
            name = a_pdf.name.replace('%', '%25').replace('#', '%23')
            return f'{name}#page={number}'
        return None

    power_a = getattr(result, 'power_tree_a', None) or {}
    if power_a.get('edges') is not None:
        def power():
            from autocheck.report.power_tree_diagram import layout
            from autocheck.report.power_tree_drawio import render_drawio
            boxes = layout(power_a, None, result.a.label, result.a.label, show_internal=False)
            boxes_all = layout(power_a, None, result.a.label, result.a.label, show_internal=True)
            return render_drawio(boxes, f'Power tree 方框圖 {result.a.label}　產生 {result.generated}',
                                 a_label='', b_label=result.a.label, diff=False, boxes_all=boxes_all)

        write_a('power_drawio_a', f'power_tree_{result.a.label}_A.drawio', power)
        def power_html():
            from autocheck.report.power_tree_diagram import layout, render_html
            boxes = layout(power_a, None, '', result.a.label, show_internal=False)
            boxes_all = layout(power_a, None, '', result.a.label, show_internal=True)
            return render_html(boxes, f'Power tree 單板 {result.a.label}　產生 {result.generated}',
                               pdf_url=page_url, a_label='', b_label=result.a.label, diff=False, boxes_all=boxes_all,
                               banner=(power_a.get('bom_check') or {}).get('banner', ''))
        write_a('ptree_html_a', f'power_tree_{result.a.label}_A.html', power_html)
    i2c_a = getattr(result, 'i2c_map_a', None) or {}
    if i2c_a.get('buses'):
        def i2c_diagram():
            from autocheck.report.i2c_block_drawio import render_drawio
            return render_drawio(i2c_a, f'I2C map 陽春版 {result.a.label}　產生 {result.generated}')
        write_a('i2c_drawio_a', f'i2c_block_{result.a.label}_A.drawio', i2c_diagram)
        def i2c_html():
            from autocheck.report.i2c_map_diagram import render_html
            declared = (getattr(result, 'i2c_map', None) or {}).get('declared_file')
            note = '這張 A 版圖只顯示 netlist 推導的結果。' + (
                '宣告檔的逐列對照請看 B 版。' if declared else '這次沒有使用 I²C 宣告對照檔。')
            return render_html(i2c_a, f'I2C 單板 {result.a.label}　產生 {result.generated}', pdf_url=page_url, a_label='',
                               declared_note=note)
        def i2c_block_html():
            from autocheck.report.i2c_block_diagram import render_html
            return render_html(i2c_a, f'I2C 單板 {result.a.label}　產生 {result.generated}', pdf_url=page_url)
        write_a('i2c_html_a', f'i2c_map_{result.a.label}_A.html', i2c_html)
        write_a('i2c_block_html_a', f'i2c_block_{result.a.label}_A.html', i2c_block_html)
    else:
        why = ('這塊板的 netlist 裡沒有找到 I2C bus (沒有符合 config i2c.sda_pin / scl_pin 或位址庫 mux / buffer 的 IC 腳位)。'
               if 'buses' in i2c_a else '這次沒有產生 I2C map (I2C 檢查停用或執行失敗，見執行時的警告)。')
        write_a('i2c_html_a', f'i2c_map_{result.a.label}_A.html',
                lambda: no_i2c_page(f'I2C map {result.a.label}　產生 {result.generated}', why))


def _safe_workbook(workbook):
    from openpyxl.cell.cell import Cell
    from openpyxl.formula import Tokenizer
    from openpyxl.formula.tokenizer import Token
    from openpyxl.utils import get_column_letter
    from autocheck.report.xlsx_tracker import BASE_URL_CELL
    columns = {cell.value: cell.column for cell in workbook['追蹤表'][1]}
    dest_col = get_column_letter(columns['PDF 目的地']) if 'PDF 目的地' in columns else None
    rule_col = get_column_letter(columns['規則']) if '規則' in columns else None
    base_ref = BASE_URL_CELL.replace('$', '')
    base = workbook['版本資訊'][base_ref]
    if not isinstance(base.value, str) or not re.fullmatch(r'[^/\\:\x00-\x1f]{1,240}\.pdf', base.value):
        base.value = ''
    base.data_type = 's'
    for sheet in workbook:
        for row in sheet:
            for cell in row:
                if not isinstance(cell, Cell):
                    continue
                cell.hyperlink = None
                if cell.data_type != 'f':
                    continue
                trusted = False
                if sheet.title == '統計' and 2 <= cell.column <= 6:
                    try:
                        tokens = Tokenizer(cell.value).items
                        trusted = bool(tokens) and tokens[0].type == Token.FUNC and tokens[-1].subtype == Token.CLOSE and all(
                            (t.type == Token.FUNC and (t.subtype == Token.CLOSE or t.value in ('COUNTIF(', 'COUNTIFS(', 'COUNTBLANK(', 'COUNTA(', 'SUM(')))
                            or (t.type == Token.OPERAND and (t.subtype in (Token.TEXT, Token.NUMBER) or (t.subtype == Token.RANGE and re.fullmatch(r'(?:追蹤表!)?\$?[A-Z]{1,2}\$?[1-9]\d*(?::\$?[A-Z]{1,2}\$?[1-9]\d*)?', t.value))))
                            or (t.type == Token.SEP and t.subtype == Token.ARG) or (t.type == Token.OP_IN and t.value == '+')
                            for t in tokens)
                    except Exception:
                        pass
                elif sheet.title == '規則說明' and cell.column == 6 and rule_col:
                    trusted = bool(re.fullmatch(r'=COUNTIF\(追蹤表!\$' + rule_col + r'\$2:\$' + rule_col + r'\$[1-9]\d*,A[1-9]\d*\)', cell.value))
                elif sheet.title == '追蹤表' and cell.column == columns.get('PDF') and dest_col:
                    r = cell.row
                    trusted = cell.value == (f'=IF(OR(版本資訊!{BASE_URL_CELL}="",{dest_col}{r}=""),"",'
                                             f'HYPERLINK(版本資訊!{BASE_URL_CELL}&"#nameddest="&{dest_col}{r},"PDF"))')
                elif sheet.title.startswith('Power tree 圖 ('):
                    cell_ref = re.escape(BASE_URL_CELL)
                    trusted = bool(re.fullmatch(r'=IF\(版本資訊!' + cell_ref + r'="","((?:[^"]|"")*)",HYPERLINK\(版本資訊!' + cell_ref + r'&"#page=[1-9]\d*","\1"\)\)', cell.value))
                if not trusted:
                    cell.data_type = 's'


def _text_workbook(path):
    """The single-board control-signal workbook has no formula of its own: a cell that reads as one (a net named
    "=1+1" in an uploaded netlist) is kept as text, and no link leaves the file."""
    from openpyxl import load_workbook
    from openpyxl.cell.cell import Cell
    workbook = load_workbook(path, keep_links=False)
    for sheet in workbook:
        for row in sheet:
            for cell in row:
                if not isinstance(cell, Cell):
                    continue
                cell.hyperlink = None
                if cell.data_type == 'f':
                    cell.data_type = 's'
    workbook.save(path)


def _rule_names(rules):
    """Chinese rule names of the rows shown on the page (rules_zh.RULES, the names the desktop tool shows)."""
    from autocheck.rules_zh import RULES
    return {rule: RULES[rule][2] for rule in sorted(set(rules)) if rule in RULES}


def _result_text(result, rows, artifacts, font):
    zh, _ = wording_zh.enabled(result.cfg)
    # Finding IDs are shortened hashes. Use position to retain separate displays even when two IDs coincide.
    positions = {id(finding): index for index, finding in enumerate(result.findings)}
    finding_text = [{'index': positions[id(row['_f'])], 'tag': row['標籤'], 'title': row['說明'], 'detail': row['_detail']}
                    for row in ui_results.result_rows(result.findings, result.cfg)]
    tracking = []
    for row in rows:
        label, title, detail = wording_zh.display(row, result.cfg)
        if label:
            title = f'【{label}】{title}'
        tracking.append(dict(dataclasses.asdict(row), dest=row.dest,
                             wording={'tag': label, 'title': title, 'detail': detail}))
    pdf = {}
    if any(artifact['mime'] == 'application/pdf' for artifact in artifacts):
        # The engine writes Chinese whenever _FONT['cjk'] is set: by its own TrueType font or by the CID fallback.
        pdf['pdfWording'] = ('zh' if pdf_report._FONT['cjk'] else 'no-cjk') if zh else 'raw'
        pdf['pdfFont'] = font
    return {'wordingMode': 'zh' if zh else 'raw', 'findingWording': finding_text, 'rows': tracking, **pdf}


def _write_source(result, root, files_a, files_b):
    def source(files, side):
        path = files.get('pstxnet') or files.get('dsn')
        if not path:
            return ''
        path = Path(path)
        base = root / side
        return path.relative_to(base).parent.as_posix() if path.is_relative_to(base) else '.'

    folders = {'a': source(files_a, 'a'), 'b': source(files_b, 'b')}
    out = root / 'out'
    note_source(out, folders, result.generated, result.warnings)
    return {**folders, 'generated': result.generated}


def _check_details(result, label, single):
    """Use B's calculation and the pipeline's own failure reason, including failures before graph creation."""
    def outcome(enabled, complete, *failure_prefixes):
        if not enabled:
            return {'status': 'disabled'}
        for warning in result.warnings:
            for prefix in failure_prefixes:
                if warning.startswith(prefix):
                    return {'status': 'failed', 'reason': warning[len(prefix):].removesuffix(')')}
        if complete:
            return {'status': 'ran'}
        return {'status': 'failed', 'reason': '引擎沒有回傳計算結果。'}

    coverage = result.coverage.get('CTRL_PULL')
    ctrl_prefix = 'control-signal PU / PD (CTRL_PULL)' + ('' if single else f' on {label}') + ' skipped ('
    # A later power-tree failure does not invalidate an already completed control check.
    prefixes = [ctrl_prefix]
    if not single and not coverage:
        prefixes.append('netlist rules / power tree skipped (')
    ctrl = outcome('CTRL_PULL' in (result.cfg.get('netrules') or {}).get('enabled', []), coverage, *prefixes)
    mapped = outcome((result.cfg.get('i2c') or {}).get('enabled', True), 'buses' in result.i2c_map, 'I2C map skipped (')
    missing = []
    if mapped['status'] == 'ran':
        fields = ('bus', 'refdes', 'symbol', 'bom', 'states', 'note')
        try:
            missing = [{field: row[field] for field in fields} for row in i2c.table_rows(result.i2c_map)
                       if row['note'] in ('庫裡還沒有位址表', '料號不在 I2C 庫')]
        except Exception as error:
            mapped = {'status': 'failed', 'reason': f'{type(error).__name__}: {error}'}
    return {'engineNotes': {'ctrlPull': ctrl, 'i2c': mapped}, 'i2cMissing': missing}


def _ctrl_pull(result, label, schematic, single):
    """控制訊號 PU / PD 審查 (2026-12-02 engine) as plain data for the page. The four tables are built by the engine's
    own ui_ctrl_pull functions, one row at a time, so the columns and wording are the desktop tool's; each row also
    carries its tracking key and NEW / EXISTING status so the page can jump to the review row of a comparison."""
    from autocheck import ui_ctrl_pull as page
    from autocheck.checks.netrules import ctrl_pull_summary
    from autocheck.report.xlsx_tracker import CTRL_LIMITS
    coverage = (getattr(result, 'coverage', None) or {}).get('CTRL_PULL')
    if not coverage:
        return None
    cfg = getattr(result, 'cfg', None) or {}
    tokens = list((((cfg.get('netrules', {}) or {}).get('ctrl_pull', {}) or {}).get('list_tokens')) or [])
    rows = [dict(row) for row in (getattr(result, 'ctrl_pull', None) or [])]
    listed = result.ctrl_list if single else getattr(result.b, '_browser_ctrl_list', None)
    files = result.files if single else result.files.get('b', {})
    numbers = page._numbers(schematic)

    def state(table_rows=(), list_rows=()):
        return {'rows': list(table_rows), 'list_rows': list(list_rows), 'list_tokens': tokens, 'numbers': numbers}

    def tagged(row, table):
        return [dict(item, _key=row.get('finding') or '', _status=row.get('status') or '') for item in table]

    warn, unknown, full, gpio = [], [], [], []
    for row in rows:
        warn += tagged(row, page.warn_table(state([row])))
        unknown += tagged(row, page.unknown_table(state([row])))
        gpio += tagged(row, page.gpio_table(state([row])))
    for row in listed or []:
        gpio += tagged(row, page.gpio_table(state([], [row])))
    order = {'NONE': 0, '無法判定': 1, 'DIVIDER': 2, 'PU': 3, 'PD': 4}
    for row in sorted(rows, key=lambda r: (order.get(r.get('cls'), 9), r.get('grade') or '', r.get('key_net') or '')):
        full += tagged(row, page.all_table(state([row])))
    warn.sort(key=lambda x: (x['#'] == '', len(x['#']), x['#'], x['Net']))
    gpio.sort(key=lambda x: (x['狀態'] != 'NONE', x['狀態'], x['Net']))
    annotate = getattr(result, 'annotate', None) or {}
    return {'label': label, 'generated': getattr(result, 'generated', ''), 'single': bool(single),
            'summary': ctrl_pull_summary(coverage), 'coverage': coverage, 'intro': page.INTRO,
            'limits': list(CTRL_LIMITS), 'listTokens': tokens,
            'tables': {'warn': warn, 'unknown': unknown, 'gpio': gpio, 'all': full},
            'hasPdf': bool(files.get('pdf')), 'gpioComplete': listed is not None, 'listTokensEmpty': not tokens,
            'annotated': {key: annotate.get(key, 0) for key in ('rows', 'located', 'boxed')} if schematic and single else {}}


def _prepare_context(payload, root):
    options = payload.get('options') or {}
    custom = _yaml_doc(_option_text(options['config'])) if options.get('config') is not None else {}
    if custom.get('wording') is not None and not isinstance(custom['wording'], dict):
        raise ValueError('wording 設定必須是欄位對照')
    try:
        source = options.get('library')
        if options.get('libraryTooLarge') or (isinstance(source, dict) and Path(source['file']).stat().st_size > 2 * 1024 * 1024):
            raise ValueError('位址庫超過 2 MiB')
        library = _library({'yaml': _option_text(source)}, root, for_comparison=True)
        if library['errors']:
            raise ValueError('；'.join(library['errors']))
    except (ValueError, UnicodeError) as error:
        reason = '位址庫不是有效的 UTF-8 文字' if isinstance(error, UnicodeError) else str(error)
        library = _library({}, root, for_comparison=True)
        library['warnings'].append(f'已略過整份使用者位址庫，改用內建規則：{reason}')
    custom.setdefault('i2c', {})
    if not isinstance(custom['i2c'], dict):
        raise ValueError('i2c 設定必須是欄位對照')
    custom['i2c'].update(library=str(i2c.LIB_DEFAULT), user_library=str(root / 'i2c_devices_user.yaml'),
                         datasheets_dir=str(root / 'datasheets'))
    custom.setdefault('power_tree', {})
    if not isinstance(custom['power_tree'], dict):
        raise ValueError('power_tree 設定必須是欄位對照')
    power_path = DEFAULT.parent / 'power_parts.yaml'
    if options.get('powerLibrary'):
        power_path = Path(options['powerLibrary']['file'])
        _yaml_doc(power_path.read_text(encoding='utf-8-sig'))
    custom['power_tree']['library'] = str(power_path)
    custom['publish'] = {'base_url': '', 'static_dir': 'static'}
    config = root / 'effective.yaml'
    config.write_text(yaml.safe_dump(custom, allow_unicode=True), encoding='utf-8')
    os.environ['AUTOCHECK_REVIEW_DB'] = str(root / 'review.db')
    return options, config, library


def _report_context(result, root, payload, library):
    """Set report provenance while retaining the physical file handles the renderers still need."""
    cfg = {key: value for key, value in result.cfg.items() if key not in ('_hash', 'publish')}
    cfg['i2c'] = {key: value for key, value in cfg['i2c'].items() if key not in ('library', 'user_library', 'datasheets_dir')}
    cfg['power_tree'] = {key: value for key, value in cfg['power_tree'].items() if key != 'library'}
    cfg['i2c_devices'] = library['entries']
    cfg['power_parts'] = yaml.safe_load(Path(result.cfg['power_tree']['library']).read_text(encoding='utf-8-sig'))
    result.cfg['_hash'] = hashlib.sha256(yaml.safe_dump(cfg, sort_keys=True).encode()).hexdigest()[:10]

    # The engine includes paths inside prose as well as structured fields. Translate before
    # the PDF, CSV, workbook and diagrams render and escape these strings in their own formats.
    replacements = {}
    def add(path, relative):
        for value in {str(path), path.as_posix(), str(path).replace('\\', '\\\\')}:
            replacements[value] = relative

    def filename(path, base):
        # Server and worker stage under base. Direct callers can supply an existing source file.
        return path.relative_to(base).as_posix() if path.is_relative_to(base) else path.name

    add(root, '.')
    add(root / 'datasheets', 'datasheets')
    # i2c_map._upload_hint shows the datasheet folder relative to the engine's parent folder. In the browser worker
    # that parent is "/", so the hint read "work/request-N/datasheets"; the server and the desktop say "datasheets".
    try:
        add((root / 'datasheets').relative_to(i2c.LIB_DEFAULT.parent.parent.parent), 'datasheets')
    except ValueError:
        pass
    for side in ('a', 'b'):
        folder = root / side
        add(folder, '.')
        for value in payload.get(side, []):
            path = Path(value)
            add(path, filename(path, folder))
    for key, value in (payload.get('options') or {}).items():
        if isinstance(value, dict) and 'file' in value:
            path = Path(value['file'])
            add(path, filename(path, root / 'options' / key))
    for value in (payload.get('options') or {}).get('datasheets', []):
        path = Path(value)
        add(path, filename(path, root / 'datasheets'))
    if hasattr(result, 'folders'):
        for side, design in (('a', result.a), ('b', result.b)):
            folder = Path(result.folders[design.label])
            add(folder, filename(folder, root / side))
    paths = re.compile('|'.join(map(re.escape, sorted(replacements, key=len, reverse=True))))
    def readable(value):
        return paths.sub(lambda match: replacements[match.group()], value) if isinstance(value, str) else value

    designs = (result.a, result.b) if hasattr(result, 'a') else (result.design,)
    for design in designs:
        for source in design.sources:
            source.path = readable(source.path)
    if hasattr(result, 'folders'):
        result.folders = {label: readable(value) for label, value in result.folders.items()}
    for mapping in (result.i2c_map, getattr(result, 'i2c_map_a', {})):
        if 'declared_file' in mapping:
            mapping['declared_file'] = readable(mapping['declared_file'])
    for finding in result.findings:
        finding.detail = readable(finding.detail)
    result.warnings[:] = [readable(message) for message in result.warnings]
    return readable


def _annotation_warnings(warnings, readable):
    partial = False
    for index, warning in enumerate(warnings):
        if warning.startswith('annotate') and 'schematic not annotated (ValueError: ' in warning:
            warning = warning.split('schematic not annotated (ValueError: ', 1)[1].removesuffix(')')
            partial = True
        warnings[index] = readable(warning)
    return partial


def _single(payload, root, progress):
    font = _pdf_font()
    label = _label(payload.get('bLabel'), 'BOARD')
    files = _classified(payload['b'], 'B', single=True)
    options, config, library = _prepare_context(payload, root)
    option = lambda key: options.get(key, {}).get('file') if isinstance(options.get(key), dict) else None
    progress('解析單板 netlist，產生 Power Tree、I²C Map 與控制訊號 PU／PD 審查')
    with _validated_designs({label: 'B'}):
        result = run_single(files, label, config, option('railMap'), option('i2cDeclared'), root / 'datasheets')
    result.warnings.extend(library['warnings'])
    readable = _report_context(result, root, payload, library)
    paths = write_single(result, root / 'out', publish=False)
    source = _write_source(result, root, {}, files)
    paths['source'] = root / 'out' / SOURCE_FILE
    partial = _annotation_warnings(result.warnings, readable)
    # 2026-12-02 engine: ctrl_pull_<label>.xlsx (key ctrl_pull) and, when the folder has a schematic PDF and a signal
    # leaves the board without a built pull, ctrl_pull_<label>_schematic.pdf (key schematic) with its sidecar.
    aliases = {'ptree_drawio': 'power_drawio_b', 'i2c_block_drawio': 'i2c_drawio_b', 'circuit': 'circuit_b'}
    if paths.get('ctrl_pull') is not None and paths['ctrl_pull'].is_file():
        _text_workbook(paths['ctrl_pull'])
    schematic = paths.get('schematic') if paths.get('schematic') is not None and paths['schematic'].is_file() else None
    if schematic is not None:
        sidecar = schematic.with_name(schematic.stem + '.annotations.json')
        if sidecar.is_file():
            paths['annotations'] = sidecar
    design = {'label': label, 'sources': [vars(source) for source in result.design.sources]}
    ctrl = _ctrl_pull(result, label, schematic, True)
    rows = expand_rows(result.findings, None, result.design)
    artifacts = [_artifact(path, aliases.get(key, key)) for key, path in paths.items()
                 if path.is_file() and path.stat().st_size]
    return {'mode': 'single', 'partial': partial, 'meta': {'tool_version': result.tool_version, 'generated': result.generated,
            'rules_version': result.cfg.get('rules_version'), 'config_hash': result.cfg.get('_hash'),
            'a': design, 'b': design, 'warnings': result.warnings},
            'findings': [f.to_dict() for f in result.findings], 'overview': [], 'capRows': [], 'railTodo': [], 'railDomain': [],
            'powerTree': result.power_tree, 'powerTreeA': {}, 'i2cMap': result.i2c_map, 'i2cMapA': {},
            'bomCheck': {label: result.bom_check}, 'inputIssues': result.input_issues,
            'warnings': result.warnings, 'library': library['entries'],
            'artifacts': artifacts, 'source': source, **_result_text(result, rows, artifacts, font),
            **_check_details(result, label, True), **({'ctrlPull': ctrl} if ctrl else {})}


def _run(payload, root, progress):
    a_label, b_label = _label(payload.get('aLabel'), 'A'), _label(payload.get('bLabel'), 'B')
    if a_label.upper() == b_label.upper():
        raise ValueError('A、B 版本名稱必須不同，英文大小寫視為相同，請為兩版使用不同名稱。')
    a, b = _classified(payload['a'], 'A'), _classified(payload['b'], 'B')
    options, config, library = _prepare_context(payload, root)
    option = lambda key: options.get(key, {}).get('file') if isinstance(options.get(key), dict) else None
    scope = None
    if 'pstxnet' not in a or 'pstxnet' not in b:
        warnings = []
        for side, files in (('A', a), ('B', b)):
            if 'dsn' not in files:
                raise ValueError(f'{side} 版有 Netlist 但沒有 DSN，另一版只有 DSN。兩版要用同一種資料才能比：'
                                 f'請補上 {side} 版的 DSN，或補上另一版的 Netlist 三份。')
            if 'pstxnet' in files:
                warnings.append(f'{side} 版的 Netlist 這次沒有使用：另一版只有 DSN，兩版都用 DSN 裡的零件資料來比。')
                for role in ('pstxnet', 'pstxprt', 'pstchip'):
                    del files[role]
        progress('讀取兩版 DSN 裡的零件與屬性')
        result, scope = dsn_compare(a, b, (a_label, b_label), config)
        result.warnings.extend(warnings)
    else:
        progress('解析 A/B netlist、BOM、DSN 並執行原始檢查')
        with _validated_designs({a_label: 'A', b_label: 'B'}):
            result = run(a, b, a_label, b_label, config, option('railMap'), option('railDomain'),
                         option('i2cDeclared'), root / 'datasheets')
    result.warnings.extend(library['warnings'])
    readable = _report_context(result, root, payload, library)
    rows = expand_rows(result.findings, result.cap_rows, result.b)
    # 2026-10-27 B-full: consequence rows of a NET_SHORTED / CAP_ONLY_NET root cause point at their parent, exactly as
    # cli.write_outputs links the rows it writes to Excel, so the website rows and the workbook agree.
    link_root_causes(rows, result.cfg)
    aliases, evidence = _reply_matches(rows, payload)
    out = root / 'out'
    progress('產生原始 PDF、Excel、JSON、CSV、圖表與可編輯 draw.io')
    font = _pdf_font()
    paths = {}
    expected_b = out / f'AutoCheck_{a_label}_vs_{b_label}_schematic_{b_label}.pdf'
    failed_schematic = None
    partial = False
    def reports(base_url):
        if not scope:
            return write_outputs(result, out, schematic_pdf=None, base_url=base_url, publish=False)
        with dsn_report_rules(result):
            return write_outputs(result, out, schematic_pdf=None, base_url=base_url, publish=False)

    try:
        paths = reports('/__autocheck_local__')
    except Exception as error:
        partial = True
        trace = error.__traceback__
        annotation_failed = False
        while trace:
            annotation_failed |= trace.tb_frame.f_code.co_name == 'annotate_pdf'
            trace = trace.tb_next
        if annotation_failed:
            result.warnings.append(str(error))
            failed_schematic = expected_b
            pdf = result.files['b'].pop('pdf', None)
            try:
                paths = reports(None)
            except Exception as fallback_error:
                result.warnings.append(f'其餘報表輸出失敗（{type(fallback_error).__name__}: {fallback_error}）')
            finally:
                result.files['b']['pdf'] = pdf
        else:
            result.warnings.append(f'報表輸出未完整完成（{type(error).__name__}: {error}），僅提供已成功產生的檔案')
    if not scope:
        _drawio_outputs(result, out, paths)
    if scope and paths.get('json') and paths['json'].is_file():
        path = paths['json']
        document = json.loads(path.read_text(encoding='utf-8'))
        document.update(scope=scope, inputIssues=result.input_issues)
        path.write_text(json.dumps(document, ensure_ascii=False, indent=1), encoding='utf-8')
    source = _write_source(result, root, a, b)
    paths['source'] = out / SOURCE_FILE
    partial = _annotation_warnings(result.warnings, readable) or partial
    schematic = paths.get('schematic')
    if schematic is None and partial and b.get('pdf'):
        schematic = expected_b
    if schematic == failed_schematic or not (schematic and schematic.is_file() and schematic.stat().st_size):
        schematic = None
    if schematic:
        paths['schematic'] = schematic
        prefix = escape(f'/__autocheck_local__/{a_label}_vs_{b_label}/{schematic.name}')
        # Fragment delimiters and literal percent signs belong to the filename, even in a downloaded HTML.
        relative = escape(schematic.name.replace('%', '%25').replace('#', '%23'))
        for path in (*out.glob('*.html'), *out.glob('*.drawio')):
            content = path.read_text(encoding='utf-8')
            if prefix in content:
                path.write_text(content.replace(prefix, relative), encoding='utf-8')
    for path in out.glob('*.xlsx'):
        from openpyxl import load_workbook
        from autocheck.report.xlsx_tracker import BASE_URL_CELL
        workbook = load_workbook(path, keep_links=False)
        workbook['版本資訊'][BASE_URL_CELL.replace('$', '')] = schematic.name if schematic else ''
        if scope:
            sheet = workbook['統計']
            sheet.append(['檢查範圍', result.input_issues[0][1]])
            sheet.merge_cells(start_row=sheet.max_row, end_row=sheet.max_row, start_column=2, end_column=7)
            from openpyxl.styles import Alignment
            sheet.cell(sheet.max_row, 2).alignment = Alignment(wrap_text=True, vertical='center')
            sheet.row_dimensions[sheet.max_row].height = 18 * (1 + len(result.input_issues[0][1]) // 32)
        if payload.get('replies'):
            _fill_workbook(workbook, payload['replies'], aliases)
        _safe_workbook(workbook)
        workbook.save(path)
        review.store_xlsx(root / 'review.db', f'{a_label}_vs_{b_label}', path)
    expected = {'pdf': f'AutoCheck_{a_label}_vs_{b_label}.pdf', 'xlsx': f'AutoCheck_tracker_{a_label}_vs_{b_label}.xlsx',
                'json': f'findings_{a_label}_vs_{b_label}.json', 'caps': f'cap_table_{b_label}.csv',
                'todo': 'rail_map_todo.csv', 'domains': f'rail_domain_{b_label}.csv',
                'circuit_b': f'circuit_{b_label}.txt', 'circuit_a': f'circuit_{a_label}.txt',
                'ptree_html': f'power_tree_{b_label}.html', 'i2c_csv': f'i2c_map_{b_label}.csv',
                'i2c_html': f'i2c_map_{b_label}.html', 'i2c_block_html': f'i2c_block_{b_label}.html',
                'power_drawio_b': f'power_tree_{b_label}.drawio', 'i2c_drawio_b': f'i2c_block_{b_label}.drawio'}
    known = {str(out / name): key for key, name in expected.items()}
    known.update({str(path): key for key, path in paths.items()})
    # The 2026-10-20+ engine writes a sidecar per annotated schematic (B and A); keys must stay unique because the
    # page uses them as React keys and looks artifacts up by key.
    a_schematic = paths.get('schematic_a', out / f'AutoCheck_{a_label}_vs_{b_label}_schematic_{a_label}.pdf')
    if a_label != b_label:
        known[str(a_schematic.with_suffix('.annotations.json'))] = 'annotations_a'
    if schematic:
        known[str(schematic.with_suffix('.annotations.json'))] = 'annotations'
    artifacts = []
    used = set()
    for path in sorted(out.iterdir()):
        if not path.is_file() or not path.stat().st_size or path == failed_schematic:
            continue
        if failed_schematic and path == failed_schematic.with_suffix('.annotations.json'):
            continue
        key = known.get(str(path), path.stem)
        if scope and key in ('caps', 'todo', 'domains', 'circuit_a', 'circuit_b', 'i2c_html'):
            continue
        unique, n = key, 2
        while unique in used:
            unique, n = f'{key}_{n}', n + 1
        used.add(unique)
        artifacts.append(_artifact(path, unique))
    ctrl = _ctrl_pull(result, b_label, schematic, False)
    if scope:
        skipped = {'status': 'skipped', 'reason': '沒有 Netlist'}
        checks = {'scope': scope, 'engineNotes': {'ctrlPull': skipped, 'i2c': skipped}, 'i2cMissing': []}
    else:
        checks = _check_details(result, b_label, False)
    return {**({'replyAliases': aliases, 'replyEvidence': evidence} if evidence else {}), **checks, 'partial': partial, 'hasSchematicPdfB': 'pdf' in b, 'meta': meta(result), 'findings': [f.to_dict() for f in result.findings],
            **({'ctrlPull': ctrl} if ctrl else {}), 'ruleNames': _rule_names(f.rule for f in [*rows, *result.findings]),
            'source': source, **_result_text(result, rows, artifacts, font), 'overview': result.overview,
            'capRows': result.cap_rows, 'railTodo': result.rail_todo, 'railDomain': result.rail_domain,
            'powerTree': result.power_tree, 'powerTreeA': result.power_tree_a,
            'i2cMap': result.i2c_map, 'i2cMapA': result.i2c_map_a,
            'inputIssues': result.input_issues, 'warnings': result.warnings,
            'library': library['entries'], 'artifacts': artifacts,
            'rootcause': getattr(result, 'rootcause', None) or {}, 'bomCheck': getattr(result, 'bom_check', None) or {}}


def _reply_matches(rows, payload):
    """Resolve an old desktop key only when its engineering subject identifies exactly one row."""
    replies = payload.get('replies') or {}
    previous = payload.get('previousSubjects') or {}
    evidence = {}
    proposals = {}
    keys = {row.key for row in rows}
    for old in replies:
        match = re.fullmatch(r'(BOM_ALT_ORPHAN|BOM_REF_UNRESOLVED)\|(?:#\d+)?', old)
        if not match or old in keys:
            continue
        rule = match[1]
        candidates = [key for key in keys if key.startswith(rule + '|')]
        subject = previous.get(old)
        known = (payload.get('replyEvidence') or {}).get(old)
        if subject is not None:
            known = bom_tracking_key(rule, subject['findingKey'], subject['detail'], subject['refdes'], subject['pins'])
        if known is None:
            known = ''
        evidence[old] = known
        matches = [key for key in candidates if key.split('#')[0] == known]
        if len(matches) == 1 and matches[0] not in replies:
            proposals.setdefault(matches[0], []).append(old)
    return {olds[0]: key for key, olds in proposals.items() if len(olds) == 1}, evidence


def _fill_workbook(workbook, replies, aliases):
    if not isinstance(replies, dict):
        raise ValueError('追蹤回覆必須是欄位對照')
    fields = {'disp': '處置', 'owner': '負責人', 'target_rev': '預計版次', 'note': '備註', 'filled': '填寫日期'}
    converted = {}
    for key, values in replies.items():
        if not isinstance(values, dict):
            raise ValueError('追蹤回覆格式無效')
        target_key = aliases.get(key, key)
        converted[target_key] = {}
        for source, target in fields.items():
            value = values.get(source) or ''
            if not isinstance(value, str):
                raise ValueError('回覆欄位必須是文字')
            converted[target_key][target] = value
    review.fill_replies(workbook['追蹤表'], converted)
    sheet = workbook['追蹤表']
    columns = {cell.value: cell.column for cell in sheet[1]}
    unmatched = dict(converted)
    for row in sheet.iter_rows(min_row=2):
        unmatched.pop(row[columns['追蹤 Key'] - 1].value, None)
        for field in fields.values():
            cell = row[columns[field] - 1]
            if cell.value is not None:
                cell.data_type = 's'
    name = '沒有對到列的舊回覆'
    if name in workbook:
        del workbook[name]
    if unmatched:
        extra = workbook.create_sheet(name)
        extra.append(['追蹤 Key', *fields.values()])
        for key, reply in unmatched.items():
            extra.append([key, *reply.values()])
            for cell in extra[extra.max_row]:
                cell.data_type = 's'


def _tracker(payload, root):
    from openpyxl import load_workbook
    a_label, b_label = _label(payload.get('aLabel'), 'A'), _label(payload.get('bLabel'), 'B')
    rows = [TrackRow(**{key: value for key, value in row.items() if key in TrackRow.__dataclass_fields__}) for row in payload['rows']]
    workbook = load_workbook(payload['template'], keep_links=False)
    aliases, _ = _reply_matches(rows, payload)
    _fill_workbook(workbook, payload.get('replies') or {}, aliases)
    _safe_workbook(workbook)
    day = datetime.datetime.now().strftime('%Y%m%d')
    out = root / f'AutoCheck_tracker_{a_label}_vs_{b_label}_回覆_{day}.xlsx'
    workbook.save(out)
    return _artifact(out, 'xlsx')


def autocheck_dispatch(request_json, progress):
    request = json.loads(request_json)
    kind, payload = request['type'], request['payload']
    root = Path(payload['root'])
    # browser_compat reports each schematic page while a drawing is annotated (the longest step of a large board).
    annotation_progress = globals().get('ANNOTATION_PROGRESS')
    if kind == 'classify':
        result = _classify(root)
    elif kind in ('run', 'single'):
        if annotation_progress is not None:
            annotation_progress['report'] = progress
        try:
            result = (_run if kind == 'run' else _single)(payload, root, progress)
        finally:
            if annotation_progress is not None:
                annotation_progress['report'] = None
    elif kind == 'tracker':
        result = _tracker(payload, root)
    elif kind == 'library':
        result = _library(payload, root)
    elif kind == 'datasheet':
        progress('從原始 PDF 文字／表格擷取候選位址規則')
        result = draft_from_pdf(payload['file'], str(payload.get('name') or ''), str(payload.get('mpn') or ''))
        selected = Path(payload['file'])
        relative = selected.relative_to(root / 'datasheets').as_posix()
        src = result['entry'].get('src', '')
        if src.startswith(selected.name):
            result['entry']['src'] = relative + src[len(selected.name):]
        result['entry_yaml'] = entry_yaml(result['entry'])
        result['errors'], result['warnings'] = validate_entry(result['entry'])
        result['pageTexts'] = [{'page': page, 'text': page_text(payload['file'], page)} for page in result['pages'][:4]]
    else:
        raise ValueError('不支援的 AutoCheck 工作')
    return json.dumps(_plain(result), ensure_ascii=False, allow_nan=False)
