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

from autocheck import cli, downgrade, livestate, lookup, pipeline, review, review_store, rulepool, stuffing, ui_results, wording_zh
from autocheck.checks import i2c_map as i2c, input_notes
from autocheck.cli import SOURCE_FILE, no_i2c_page, note_source, write_outputs, write_single
from autocheck.config import DEFAULT, load_config
from autocheck.loader import classify_report, files_in
from autocheck.i2c_lib import accept_entry, draft_from_pdf, entry_yaml, page_text, validate_entry
from autocheck.pipeline import run, run_single
from autocheck.report import pdf_report
from autocheck.report.data_out import _fd, meta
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

        class _ReportCIDFont(UnicodeCIDFont):
            # UniCNS-UCS2-H has Greek mu but no micro sign, fullwidth tilde or
            # bidirectional arrow. Measure the same glyphs that we put in the PDF.
            _symbols = str.maketrans({'µ': 'μ', '～': '~', '↔': '<->'})

            def _printable(self, text):
                if isinstance(text, bytes):
                    text = text.decode('utf-8')
                return text.translate(self._symbols)

            def stringWidth(self, text, size, encoding=None):
                return super().stringWidth(self._printable(text), size, encoding)

            def formatForPdf(self, text):
                return super().formatForPdf(self._printable(text))

        pdfmetrics.registerFont(_ReportCIDFont(CID_FACE))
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
    if 'pdf_ask' in why:
        # Never expose the server's temporary path. The picker uses paths in the uploaded tree.
        why['pdf_ask'] = '\n'.join(Path(p).relative_to(folder).as_posix() for p in why['pdf_ask'].splitlines())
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

    def build(label, files, cfg, *args, **kwargs):
        # 0.5.4 passes the SKU column of each side (stuffing.apply) after the config.
        design, warnings = original(label, files, cfg, *args, **kwargs)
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


def _track_data(row, cfg):
    label, title, detail = wording_zh.display(row, cfg)
    if label:
        title = f'【{label}】{title}'
    data = dataclasses.asdict(row)
    data['refdesAll'] = data.pop('refdes_all')
    if hasattr(row, 'links'):
        data['links'] = row.links  # original parent and children, before hiding TP / Coupon rows
    return dict(data, dest=row.dest, toolSeverity=getattr(row, 'tool_severity', '') or row.severity,
                dgReason=getattr(row, 'dg_reason', ''), fingerprint=review_store.fingerprint(review.row_dict(row, 0, None)),
                wording={'tag': label, 'title': title, 'detail': detail})


def _finding_text(findings, cfg):
    # Finding IDs are shortened hashes. Use position to retain separate displays even when two IDs coincide.
    positions = {id(finding): index for index, finding in enumerate(findings)}
    return [{'index': positions[id(row['_f'])], 'tag': row['標籤'], 'title': row['說明'], 'detail': row['_detail']}
            for row in ui_results.result_rows(findings, cfg)]


def _result_text(result, rows, artifacts, font):
    zh, _ = wording_zh.enabled(result.cfg)
    finding_text = _finding_text(result.findings, result.cfg)
    tracking = [_track_data(row, result.cfg) for row in rows]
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


def _web_config(options):
    """Keep library paths inside the supplied job or the engine. A desktop YAML path is not a server path."""
    custom = _yaml_doc(_option_text(options['config'])) if options.get('config') is not None else {}
    for key, field in (('power_tree', 'library'), ('datasheet_lib', 'path')):
        if key in custom:
            if not isinstance(custom[key], dict):
                raise ValueError(f'{key} 設定必須是欄位對照')
            custom[key].pop(field, None)
    custom.pop('_dslib', None)
    return custom


def _prepare_context(payload, root):
    options = payload.get('options') or {}
    custom = _web_config(options)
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
    if 'gp_suffix' in custom and not isinstance(custom['gp_suffix'], dict):
        raise ValueError('gp_suffix 設定必須是欄位對照')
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
    for side in (getattr(result, 'bom_compare', None) or {}).get('sides', {}).values():
        side['bom_file'] = PureWindowsPath(side.get('bom_file') or '').name
    for finding in [*result.findings, *(getattr(result, 'held', None) or [])]:
        finding.detail = readable(finding.detail)
    if (file := (getattr(result, 'rulefile', None) or {}).get('file')) and file.get('path'):
        file['path'] = Path(file['path']).name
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


def _circuit_preview(response, root, path, side, drawings):
    """Keep only the pages needed locally if AutoCheck didn't emit an annotated or clean PDF."""
    keys = {a['key'] for a in response['artifacts']}
    suffix = '_a' if side == 'a' else ''
    if 'schematic_clean_' + side in keys or {'schematic' + suffix, 'annotations' + suffix} <= keys:
        return
    pages = sorted({d['page'] for d in drawings if d.get('box') and d.get('page')})
    if not pages:
        return
    from pypdf import PdfReader, PdfWriter
    out = root / 'out' / f'AutoCheck_circuit_review_{side.upper()}.pdf'
    with path.open('rb') as stream:
        source = PdfReader(stream)
        writer = PdfWriter()
        for number in pages:
            writer.add_page(source.pages[number - 1], excluded_keys=['/Annots', '/AA'])
        writer.write(str(out))
    offsets = {page: i + 1 for i, page in enumerate(pages)}
    for d in drawings:
        if d['page'] in offsets:
            d['preview'] = offsets[d['page']]
    response['artifacts'].append(_artifact(out, 'circuit_preview_' + side))


def _circuit_postcheck(response, root, old, new, inputs, rail_map, progress):
    """Supplement the desktop rows without changing their keys, severities, reports or reply fingerprints."""
    progress('逐筆核對 ERROR、線路圖位置與電阻額定功率')
    notes = []
    audit = response['circuitAudit'] = {'errors': [], 'notes': notes, 'power': None}
    if not new.pin_net:
        notes.append('沒有新版網表，無法核對實際接線或估算電阻功率。')
    else:
        try:
            audit['power'] = resistor_audit(new, old, rail_map)
        except Exception as exc:
            notes.append(f'電阻功率檢查未完成（{type(exc).__name__}），請核對電源表與 BOM。')

    # A rule profile can reveal previously hidden ERROR rows without another engine run.
    rows = [r for r in response['rows'] + response.get('heldRows', [])
            if 'ERROR' in (r['severity'], r.get('toolSeverity'))]
    if rows:
        try:
            decisions = circuit_diagnoses(old, new, rows)
            audit['errors'] = [dict(d, key=r['key'], rule=r['rule'], ref=next(iter(d['refs'] or r['refdes']), ''))
                               for r, d in zip(rows, decisions, strict=True)]
        except Exception as exc:
            notes.append(f'接線分析未完成（{type(exc).__name__}），請查看原始 ERROR。')

    # Only look for each side's actual pin net(s). A text label near a part is supporting
    # evidence, never proof that a wire terminates there. Keep original PDF page numbers.
    risks = (audit['power'] or {}).get('risks', [])
    items = audit['errors'] + risks
    if not items:
        return response
    for side, design in [('a', old), ('b', new)]:
        if design is None:
            continue
        path = inputs[side].get('pdf')
        if not path:
            notes.append(f'沒有 {side.upper()} 版線路圖 PDF，無法在圖上核對。')
            continue
        try:
            requests = []
            focused = {item['ref'] for item in items}
            by_ref = {}
            for (ref, pin), net in design.pin_net.items():
                if ref in focused:
                    by_ref.setdefault(ref, {})[str(pin)] = net
            for index, item in enumerate(items):
                ref = item['ref']
                pins = by_ref.get(ref, {})
                row = rows[index] if index < len(audit['errors']) else None
                nets = []
                if row:
                    nets = [pins[p.split('.', 1)[1]] for p in row['pins']
                            if p.startswith(ref + '.') and p.split('.', 1)[1] in pins]
                    if not nets:
                        nets = [n for n in row['nets'] if n in design.nets and (not pins or n in pins.values())]
                page = design.page_of(ref) or (row['page'] if row and not ref else None)
                requests.append({'ref': ref, 'page': page, 'nets': list(dict.fromkeys(nets or pins.values()))[:16]})
            evidence = diagram_evidence(path, requests, design.pages)
            for item, drawing in zip(items, evidence, strict=True):
                item[side] = drawing
            try:
                _circuit_preview(response, root, path, side, evidence)
            except Exception:
                notes.append(f'{side.upper()} 版未能產生局部圖，請依頁碼核對原圖。')
        except Exception as exc:
            notes.append(f'{side.upper()} 版 PDF 定位未完成（{type(exc).__name__}），請對照原圖。')
    return response


def _single(payload, root, progress):
    font = _pdf_font()
    label = _label(payload.get('bLabel'), 'BOARD')
    files = _classified(payload['b'], 'B', single=True)
    options, config, library = _prepare_context(payload, root)
    option = lambda key: options.get(key, {}).get('file') if isinstance(options.get(key), dict) else None
    progress('解析單板 netlist，產生 Power Tree、I²C Map 與控制訊號 PU／PD 審查')
    with _validated_designs({label: 'B'}):
        result = run_single(files, label, config, option('railMap'), option('i2cDeclared'), root / 'datasheets',
                            sku=_sku_value(payload.get('skuB')))
    # The engine's sentence sends the reader to its command line; this page has a picker above the file table instead. A page with
    # the picker always names skuB; a tab opened before the picker existed does not, and has to be reloaded to get it.
    where = ('要看某一個 SKU，請在上方的「上件組合（SKU）」選擇。' if 'skuB' in payload
             else '要看某一個 SKU，請重新整理頁面，再到檔案表下方的「上件組合（SKU）」選擇。')
    result.warnings[:] = [w.replace('要看某一個 SKU，請用指令列 autocheck diagram --sku。', where) for w in result.warnings]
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
    response = {'mode': 'single', 'partial': partial, 'meta': {'tool_version': result.tool_version, 'generated': result.generated,
            'rules_version': result.cfg.get('rules_version'), 'config_hash': result.cfg.get('_hash'),
            'a': design, 'b': design, 'warnings': result.warnings},
            'findings': [f.to_dict() for f in result.findings], 'overview': [], 'capRows': [], 'railTodo': [], 'railDomain': [],
            'powerTree': result.power_tree, 'powerTreeA': {}, 'i2cMap': result.i2c_map, 'i2cMapA': {},
            'bomCheck': {label: result.bom_check}, 'inputIssues': result.input_issues,
            'warnings': result.warnings, 'library': library['entries'],
            'artifacts': artifacts, 'source': source, **_result_text(result, rows, artifacts, font),
            **_check_details(result, label, True), **({'ctrlPull': ctrl} if ctrl else {})}
    return _circuit_postcheck(response, root, None, result.design, {'b': files}, option('railMap'), progress)


def _run(payload, root, progress):
    if not isinstance(progress, _Progress):
        progress = _Progress(progress, False)
    a_label, b_label = _label(payload.get('aLabel'), 'A'), _label(payload.get('bLabel'), 'B')
    if a_label.upper() == b_label.upper():
        raise ValueError('A、B 版本名稱必須不同，英文大小寫視為相同，請為兩版使用不同名稱。')
    a, b = _classified(payload['a'], 'A'), _classified(payload['b'], 'B')
    options, config, library = _prepare_context(payload, root)
    option = lambda key: options.get(key, {}).get('file') if isinstance(options.get(key), dict) else None
    cfg = load_config(config)
    dsn_only = 'pstxnet' not in a or 'pstxnet' not in b
    skip = options.get('ruleFileSkip') is True
    profile = _profile(options.get('ruleProfile'), options.get('isAdmin') is True)
    file, lines = None, []
    if options.get('ruleFile') is not None and not skip:
        if dsn_only:
            lines.append('這次只比對 DSN 零件資料，沒有執行規則檔。要檢查接線，請補上兩版的 Netlist。')
        else:
            file = _checked_file(options['ruleFile'], cfg)
            (root / (file.name + '.json')).write_bytes(file.data)
    usr = _file_catalog(file)
    profile, pending = rulepool.as_on(cfg, profile, options.get('confirmations') or {}, usr=usr)
    lines.extend(_pending_lines(pending))
    opts = rulepool.options_of(profile)
    # skuA / skuB: the column the user chose by hand for that side's DSN; anything else leaves the choice to the engine.
    switches = dict(rule_profile=profile, include_power=opts['include_power'], pair_test_points=opts['pair_test_points'],
                    sku_a=_sku_value(payload.get('skuA')), sku_b=_sku_value(payload.get('skuB')))
    scope = None
    if file:
        switches['rulefile'] = root / (file.name + '.json')
    if skip:
        lines.append('這次不帶規則檔，只執行內建規則。')
    switches.update(rulefile_skip=skip, rulefile_lines=lines)
    if dsn_only:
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
        result, scope = dsn_compare(a, b, (a_label, b_label), config, **switches)
        result.warnings.extend(warnings)
    else:
        progress('解析 A/B netlist、BOM、DSN 並執行原始檢查')
        with _validated_designs({a_label: 'A', b_label: 'B'}):
            result = run(a, b, a_label, b_label, config, option('railMap'), option('railDomain'),
                         option('i2cDeclared'), root / 'datasheets', **switches)
    result.warnings.extend(library['warnings'])
    readable = _report_context(result, root, payload, library)
    output = {}
    out = root / 'out'
    progress('產生原始 PDF、Excel、JSON、CSV、圖表與可編輯 draw.io')
    font = _pdf_font()
    paths = {}
    expected_b = out / f'AutoCheck_{a_label}_vs_{b_label}_schematic_{b_label}.pdf'
    failed_schematic = None
    partial = False
    def reports(base_url):
        from contextlib import nullcontext
        # Capture the very rows written to Excel. Passing a job would launch desktop subprocesses.
        with _capture_outputs(output, progress), dsn_report_rules(result) if scope else nullcontext():
            return write_outputs(result, out, schematic_pdf=None, base_url=base_url, publish=False, job=None)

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
    if 'rows' not in output:
        raise ValueError('無法建立追蹤列。' + result.warnings[-1])
    rows, held = output['rows'], output['held']
    aliases, evidence = _reply_matches(rows + held, payload)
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
        prefix = escape(f'/__autocheck_local__/{review_store.REVIEW_DIR}/{output["runId"]}/{schematic.name}')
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
        if payload.get('replies') or payload.get('earlierReplies'):
            _fill_workbook(workbook, payload.get('replies') or {}, aliases, payload.get('earlierReplies'),
                           {r.key for r in held if getattr(r, 'dg_reason', '') in downgrade.HIDE})
        _safe_workbook(workbook)
        workbook.save(path)
        review.store_xlsx(root / 'review.db', output['runId'], path)
    expected = {'pdf': f'AutoCheck_{a_label}_vs_{b_label}.pdf', 'xlsx': f'AutoCheck_tracker_{a_label}_vs_{b_label}.xlsx',
                'json': f'findings_{a_label}_vs_{b_label}.json', 'caps': f'cap_table_{b_label}.csv',
                'todo': 'rail_map_todo.csv', 'volt_src': f'volt_source_{b_label}.csv', 'domains': f'rail_domain_{b_label}.csv',
                'circuit_b': f'circuit_{b_label}.txt', 'circuit_a': f'circuit_{a_label}.txt',
                'ptree_html': f'power_tree_{b_label}.html', 'i2c_csv': f'i2c_map_{b_label}.csv',
                'i2c_html': f'i2c_map_{b_label}.html', 'i2c_block_html': f'i2c_block_{b_label}.html',
                'power_drawio_b': f'power_tree_{b_label}.drawio', 'i2c_drawio_b': f'i2c_block_{b_label}.drawio'}
    if paths.get('viewer'):
        for side, info in json.loads(paths['viewer'].read_text(encoding='utf-8'))['sides'].items():
            expected['schematic_clean_' + side] = info['pdf']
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
        if scope and key in ('caps', 'todo', 'volt_src', 'domains', 'circuit_a', 'circuit_b', 'i2c_html'):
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
    response = {**({'replyAliases': aliases, 'replyEvidence': evidence} if evidence else {}), **checks, 'partial': partial, 'hasSchematicPdfB': 'pdf' in b, 'meta': meta(result), 'findings': [_fd(f) for f in result.findings],
            **_snapshots(result, output, profile),
            **({'ctrlPull': ctrl} if ctrl else {}), 'ruleNames': {
                **_rule_names(f.rule for f in [*rows, *held, *result.findings]),
                **{r['id']: r['name'] for r in usr if r['name']}},
            'source': source, **_result_text(result, rows, artifacts, font), 'overview': result.overview,
            'capRows': result.cap_rows, 'railTodo': result.rail_todo, 'railDomain': result.rail_domain,
            'powerTree': result.power_tree, 'powerTreeA': result.power_tree_a,
            'i2cMap': result.i2c_map, 'i2cMapA': result.i2c_map_a,
            'inputIssues': result.input_issues, 'warnings': result.warnings,
            'library': library['entries'], 'artifacts': artifacts,
            'rootcause': getattr(result, 'rootcause', None) or {}, 'bomCheck': getattr(result, 'bom_check', None) or {}}
    return _circuit_postcheck(response, root, result.a, result.b, {'a': a, 'b': b}, option('railMap'), progress)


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


def _fill_workbook(workbook, replies, aliases, earlier=None, hidden=()):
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
    for key in hidden:
        # A reply to a TP / Coupon hidden by the user's switches is not an unmatched old reply.
        unmatched.pop(key, None)
    if '無法判定' in workbook:
        if earlier is not None and (not isinstance(earlier, dict) or any(not isinstance(v, str) for v in earlier.values())):
            raise ValueError('先前回覆必須是文字欄位對照')
        unknown = workbook['無法判定']
        review.fill_undetermined(unknown, converted, earlier or {})
        headers = {c.value: c.column for c in unknown[1]}
        if review.EARLIER in headers and '追蹤 Key' in headers:
            for row in unknown.iter_rows(min_row=2):
                key = row[headers['追蹤 Key'] - 1].value
                if not rulepool.is_usr(str(key).split('|', 1)[0]):
                    continue
                unmatched.pop(key, None)
                for field in [*fields.values(), review.EARLIER]:
                    if field in headers and (cell := row[headers[field] - 1]).value is not None:
                        cell.data_type = 's'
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
    hidden = set()
    # The sheet is rewritten first and the replies go in after it, as review.export_xlsx does: the new column then sits where the
    # desktop's copy has it, before the two reply-source columns the fill adds at the right end.
    if payload.get('switches') is not None:
        switches = payload['switches']
        tp, cp = switches.get('tp_review'), switches.get('coupon_review')
        if type(tp) is not bool or type(cp) is not bool:
            raise ValueError('請指定測試點和 Coupon 開關。')
        info = payload.get('engine051') or {}
        snap = info.get('downgradeSnapshot') or {}
        then = downgrade.output_power(snap)
        stored = _review_rows(payload['rows'])
        if 'ruleProfile' in payload:
            # The page sent its current set (None = the built-in one): the copy follows the review page's own list, as the desktop's
            # download does. A row the current settings take off the list stays in the sheet as 「不適用」 under the new column
            # 目前設定適用, and is left out of the counts. As on the desktop, a copy whose settings are those of the output files
            # is not rewritten at all.
            held = payload.get('heldRows') or []
            if not isinstance(held, list) or len(held) + len(stored) > 100000:
                raise ValueError('追蹤列格式或數量無效')
            stored = _review_rows([*payload['rows'], *held])
            for d, raw in zip(stored[len(payload['rows']):], held):
                d['比對時隱藏'] = True          # hidden by the compare's own settings: not a row of this sheet
                if raw.get('dgReason') in downgrade.HIDE:
                    d['比對時隱藏原因'] = raw['dgReason']
            view = _live_view(payload, info, stored)
            live = view.rows(stored)
            judge = view if view.behind(live) else None
            hidden = {d['追蹤 Key'] for d in live if d.get('比對時隱藏原因') in downgrade.HIDE
                      or d[livestate.HID] in livestate.BY_SWITCH.values()}
            pending = [*_not_followed(view), *(x for x in view.lines() if x == livestate.SCOPE_GONE or x.startswith('規則檔微調'))] if judge else []
            state = downgrade.state_line(view.opts['tp_review'], view.opts['coupon_review'], info.get('runId', ''),
                                         payload.get('generated', ''), view.power if then else None, view.switch_line(),
                                         hidden=view.hidden(live))
        else:
            # A tab opened before the page sent its set. 0.5.4: the Power switches act on the download too (two booleans: part /
            # BOM rows, wiring / voltage rows). A page that does not send them gets the rows as the compare listed them; a run
            # before 0.5.2 has no Power block and stays as it was.
            power = switches.get('power')
            power = tuple(power) if isinstance(power, list) and len(power) == 2 and all(type(x) is bool for x in power) else None
            scope = switches.get('scope') if switches.get('scope') in ('default', 'custom') else None
            judge = downgrade.LiveJudge(snap, tp, cp, load_config(None), rulepool.PROTECTED_RULES, power, scope)
            state = downgrade.state_line(tp, cp, info.get('runId', ''), payload.get('generated', ''), (power or then) if then else None)
            pending = []
        error = review.relevel_sheet(workbook, stored, judge, state) if judge is not None else ''
        if error:
            # With the set: the desktop's sentence. A copy that cannot follow the settings is not handed out as if it did.
            raise ValueError(f'下載的 Excel 沒辦法照目前的設定重寫（{error}），請重新比對一次。' if 'ruleProfile' in payload else error)
        if pending:
            # Said in the copy itself: its 審核開關 line reads "rewritten by the current settings", and these two were not.
            about = workbook['版本資訊']
            line = about.max_row + 1
            about.cell(line, 1, NOT_FOLLOWED)
            about.cell(line, 2, ''.join(pending))
    _fill_workbook(workbook, payload.get('replies') or {}, aliases, payload.get('earlierReplies'), hidden)
    _safe_workbook(workbook)
    day = datetime.datetime.now().strftime('%Y%m%d')
    out = root / f'AutoCheck_tracker_{a_label}_vs_{b_label}_回覆_{day}.xlsx'
    workbook.save(out)
    return _artifact(out, 'xlsx')


# Results saved before the web adapter kept the desktop's second pass.
_STATE_NOT_KEPT = '網站沒有保存另一種設定的結果，要重新比對'
NOT_FOLLOWED = '尚未套用的設定'      # 版本資訊 of the downloaded copy: the switches of today it does not show


def _not_followed(view):
    """Only mention switches the stored comparison really cannot follow."""
    lines = []
    for sw, option in livestate.OPTION.items():
        then, now = livestate.was(view.snap, sw), bool(view.opts[option])
        if then is not None and then != now and sw not in view.flip:
            lines.append(f'{livestate.NAME[sw]}：這份 Excel 還是比對當時的「{livestate.TEXT[sw][then]}」，'
                         f'目前設定是「{livestate.TEXT[sw][now]}」，重新比對後才會換過來。')
    return lines


def _live_view(payload, info, stored):
    """Merge the supplied rows exactly as review.sync_run does before evaluating the requested profile."""
    profile = _review_profile(payload)
    cfg = load_config(None)
    if info.get('powerParts'):
        cfg['compare']['power_parts'] = info['powerParts']
    then = rulepool.options_of(info.get('settings'))
    # What the compare really ran with, where the result says so (a config file may have set either one without the set):
    # the -GP run record exists only when those rows were graded (cli._gp_snap); 輸入辨識摘要 opens with the PC capacitor line.
    said = (info.get('inputNotes') or {}).get('lines') or []
    pc = next((x for x in (True, False) if input_notes.pc_line(x) in said), then['pc_decouple'])
    on = {'gp': False if info.get('gpSuffix') else then['gp_keep_warn'], 'pc': pc}
    states = {sw: {'on': on[sw], 'ok': False, 'why': _STATE_NOT_KEPT} for sw in livestate.OPTION}
    for sw, rules in livestate.RULES.items():
        variant = (info.get('liveVariants') or {}).get(sw)
        if not isinstance(variant, dict) or type(variant.get('on')) is not bool:
            continue
        states[sw]['on'] = variant['on']
        rows = variant.get('rows')
        if variant.get('ok') is not True or not isinstance(rows, list):
            continue
        if len(rows) > 100000 or any(not isinstance(r, dict) or r.get('rule') not in rules for r in rows):
            raise ValueError('另一種設定的追蹤列格式或數量無效')
        other = {'on': not variant['on'], 'rows': _review_rows(rows)}
        livestate.merge(stored, {sw: other}, review_store.fingerprint)
        states[sw].update(ok=True, why='')
    snap = dict(info.get('downgradeSnapshot') or {}, rule_pool=info.get('rulePool'), rulefile=info.get('ruleFile'),
                live_state=states)
    return livestate.LiveView(snap, profile, cfg)


def _sku_value(value):
    """'auto' unless the page sent a column (or '' = not specified) chosen by hand."""
    return value if isinstance(value, str) else stuffing.AUTO


SKU_OPEN_LIMIT = 500


def _mark_inputs(payload, root):
    """Use the same YAML and profile spellings for the SKU picker, DNP check and comparison."""
    files = {'dsn': Path(payload['dsn'])}
    for key in ('pstxprt', 'bom'):
        if payload.get(key):
            files[key] = Path(payload[key])
    options = payload.get('options') or {}
    config = root / 'sku-effective.yaml'
    config.write_text(yaml.safe_dump(_web_config(options), allow_unicode=True), encoding='utf-8')
    profile = _profile(options.get('ruleProfile'), options.get('isAdmin') is True)
    cfg = stuffing.with_list(load_config(config), rulepool.options_of(profile)['not_populated'])
    stuffing.spec(cfg)
    return files, cfg


def _dnp(payload, root):
    """Desktop ui_sku.ask_growth, including general marks on boards with no SKU columns."""
    files, cfg = _mark_inputs(payload, root)
    peek = stuffing.peek
    design = None

    def read_side(files, cfg):
        nonlocal design
        if 'pstxprt' in files:
            design = peek(files, cfg)
        else:
            # DSN-only compares include all placed parts, even those without a PCB Footprint.
            parts = dsn_placed_parts(files['dsn'])
            design = stuffing.Design(label='', parts=parts)
            design.dsn_props = {ref: part.props for ref, part in parts.items()}
        return design

    with _override(stuffing, peek=read_side):
        growth = stuffing.to_confirm(files, cfg, _sku_value(payload.get('choice')))
    if not growth:
        return {'growth': None}
    return {'growth': dict(sku=design.sku, **{key: growth[key] for key in ('default', 'now', 'added', 'more')})}


def _sku(payload, root):
    """The 上件組合（SKU） picker of one side before a compare: ui_sku.choice() + block() of the desktop tool, without Streamlit.
    {'available': False} = no picker, the compare runs with the engine's own choice."""
    try:
        files, cfg = _mark_inputs(payload, root)
    except Exception:  # noqa: BLE001
        return {'available': False}
    try:
        if not stuffing.has_sku(files, cfg):
            return {'available': False}
        d = stuffing.peek(files, cfg)
        if d is None or not d.sku_cols:
            return {'available': False}
        choice = payload.get('choice')
        # As the desktop: a remembered choice counts only when it is '' or a column this DSN still has.
        stuffing.apply(d, cfg, choice if isinstance(choice, str) and (choice == '' or choice in d.sku_cols) else stuffing.AUTO)
        bom = stuffing.bom_decides(files, cfg)
    except stuffing.StuffingError:
        return {'available': False}                        # the compare stops with the reason
    except Exception as error:  # noqa: BLE001  (an unreadable DSN: the compare reports it in full)
        message = str(error)
        for folder in {str(root / 'sku') + os.sep, (root / 'sku').as_posix() + '/'}:
            message = message.replace(folder, '')
        return {'available': False, 'error': f'讀不到 DSN 的 SKU 欄位（{type(error).__name__}: {message}）。'}
    sp, got = stuffing.spec(cfg), {}
    for props in d.dsn_props.values():                     # ui_sku._general: the general columns this board uses
        for name, _value, _kind in stuffing.general(props, sp):
            got[stuffing.norm(name)] = name
        if len(got) == len(sp.props):
            break
    missing = sum(1 for x in d.sku_open if x['why'] == 'missing')
    return {'available': True,
            'columns': [{'name': name, **{k: c[k] for k in ('ni', 'on', 'blank', 'unknown', 'missing')}} for name, c in d.sku_cols.items()],
            'general': [got[p] for p in sp.props if p in got], 'sku': d.sku, 'how': d.sku_how, 'why': d.sku_why, 'bomDecides': bom,
            'open': [{'refdes': x['refdes'], 'why': x['why'], 'raw': x['raw']} for x in d.sku_open[:SKU_OPEN_LIMIT]],
            'openCount': len(d.sku_open), 'openMissing': missing, 'openOdd': len(d.sku_open) - missing,
            'conflicts': list(d.mark_conflict)[:10], 'conflictCount': len(d.mark_conflict)}


def autocheck_dispatch(request_json, progress):
    request = json.loads(request_json)
    kind, payload = request['type'], request['payload']
    root = Path(payload['root'])
    # browser_compat reports each schematic page while a drawing is annotated (the longest step of a large board).
    annotation_progress = globals().get('ANNOTATION_PROGRESS')
    if kind == 'classify':
        result = _classify(root)
    elif kind in ('run', 'single'):
        progress = _Progress(progress, payload.get('structuredProgress') is True)
        if annotation_progress is not None:
            annotation_progress['report'] = progress
        try:
            result = (_run if kind == 'run' else _single)(payload, root, progress)
            progress.percent = 100
            progress.step(5, '比對完成')
        finally:
            if annotation_progress is not None:
                annotation_progress['report'] = None
    elif kind == 'sku':
        result = _sku(payload, root)
    elif kind == 'dnp':
        result = _dnp(payload, root)
    elif kind == 'rulepool':
        result = _rulepool(payload, root)
    elif kind == 'bom_export':
        result = _bom_export(payload, root)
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


def _input_notes(notes):
    """lines / alerts / skuAlert of the page. Since 0.5.4 the engine's boxes carry a level: only the warnings are
    alerts, and skuAlert joins exactly those; an info box stays a line of the summary and is no warning."""
    boxes = notes.get('boxes')
    if not isinstance(boxes, list):
        return {'lines': notes.get('lines', []), 'alerts': notes.get('alerts', []), 'skuAlert': notes.get('sku_alert', '')}
    warnings = [f"{box['title']}：{box['text']}" for box in boxes if box.get('level') != 'info']
    return {'lines': notes.get('lines', []), 'alerts': warnings, 'skuAlert': '；'.join(warnings)}


def _snapshots(result, output, profile):
    cov = result.coverage
    notes = cov.get('INPUT_NOTES') or {}
    run_id = output['runId']
    info = {'runId': run_id, 'manifest': {s: {'files': result.manifest.get(s, {}).get('files', {})} for s in 'ab'},
            'refdes': {'a': sorted(result.a.parts), 'b': sorted(result.b.parts)},
            'inputNotes': _input_notes(notes),
            'downgradeSnapshot': output['snapshot'], 'gpSuffix': cov.get('GP_SUFFIX'),
            'rulePool': cov.get('RULE_POOL') or rulepool.summary(result.cfg, profile),
            'settings': profile, 'powerParts': result.cfg['compare']['power_parts']}
    # The engine has already run the affected checks both ways. Keep the exact expanded rows and
    # corresponding grouped findings. An empty successful pass is different from an unavailable one.
    if getattr(result, 'live_state', None):
        variants = info['liveVariants'] = {}
        for sw, state in result.live_state.items():
            variant = variants[sw] = dict(state)
            other = output.get('other', {}).get(sw)
            if not state['ok'] or not other or other['on'] == state['on']:
                variant['ok'] = False
                continue
            try:
                findings = result.other[sw]['findings']
                variant.update(rows=[_track_data(r, result.cfg) for r in other['rows']],
                               findings=[_fd(f) for f in findings], findingWording=_finding_text(findings, result.cfg))
            except Exception as error:
                variant.update(ok=False, why=f'{type(error).__name__}: {error}')
                result.warnings.append(f'{livestate.NAME[sw]} 的另一種設定沒有存下來，切換後請重新比對。')
    if rf := cli._rulefile_snap(result):
        from autocheck.rulefile import host
        info['ruleFile'] = dict(rf, tunes=host.catalog_then(rf).tune)
    if result.compare_params.get('rulefile_skip'):
        info['ruleFileSkip'] = True
    extra = {'engine051': info, 'heldRows': [_track_data(r, result.cfg) for r in output['held']]}
    if (result.bom_compare or {}).get('parts'):
        extra['bomLookup'] = lookup.build(result, output['rows'], output['held'], run_id, f'{result.a.label}_vs_{result.b.label}')
    return extra


@contextmanager
def _override(module, **replacements):
    original = {name: getattr(module, name) for name in replacements}
    try:
        for name, replacement in replacements.items():
            setattr(module, name, replacement)
        yield
    finally:
        for name, value in original.items():
            setattr(module, name, value)


@contextmanager
def _capture_outputs(output, progress):
    from autocheck.report import viewer_data, xlsx_tracker
    original, hide, viewer, tracker = cli._downgrade, downgrade.hide_rows, viewer_data.write, xlsx_tracker.write_tracker
    expand_other = cli._other_rows

    def capture_other(res, expand):
        output['other'] = expand_other(res, expand)
        return output['other']

    def capture(res, rows, held, run_id):
        snapshot = original(res, rows, held, run_id)
        output.update(rows=rows, held=held, runId=run_id, snapshot=snapshot)
        progress.step(2, '產生 PDF 報告')
        return snapshot

    def hide_rows(findings, rows):
        # Since 0.5.5 this runs after _downgrade. Store the exact visible row order of the PDF and Excel,
        # while retaining all hidden rows for the live switches in the review workspace.
        result = hide(findings, rows)
        output.update(rows=result[2], held=[*output['held'], *result[3]])
        return result

    def write_viewer(*args, **kwargs):
        progress.step(4, '整理雙圖與接腳位置')
        return viewer(*args, **kwargs)

    def write_tracker(*args, **kwargs):
        progress.step(5, '產生 Excel 追蹤表與儲存結果')
        return tracker(*args, **kwargs)

    with _override(cli, _downgrade=capture, _other_rows=capture_other), _override(downgrade, hide_rows=hide_rows), _override(viewer_data, write=write_viewer), \
            _override(xlsx_tracker, write_tracker=write_tracker):
        yield


class _Progress:
    def __init__(self, report, structured):
        self.report, self.structured = report, structured
        self.number, self.sides, self.percent = 1, {}, 0

    def step(self, number, message):
        self.number = max(number, self.number)
        self.percent = max(self.percent, (1, 20, 30, 80, 90)[self.number - 1])
        self(message)

    def __call__(self, message):
        if not self.structured:
            self.report(message)
            return
        if message.startswith('標註 '):
            self.number = 3
            label = message.split()[1]
            phase = 'read' if '讀取文字' in message else 'check'
            nums = [int(n) for n in re.findall(r'\d+', message)]
            page = nums[0]
            pages = nums[1] if len(nums) > 1 else self.sides.get(label, {}).get('pages', page)
            self.sides[label] = dict(label=label, page=page, pages=pages, phase=phase)
            self.percent = max(self.percent, 30 + 24 * (len(self.sides) - 1) + (12 if phase == 'check' else 0)
                               + int(12 * page / max(pages, page, 1)))
        self.report(dict(step=self.number, percent=self.percent, sides=list(self.sides.values()), message=message))


def _profile(raw, admin=False):
    if raw is None:
        return None
    profile = rulepool.validate(raw)
    if not admin and profile['options']['dev_unlock']:
        raise ValueError('只有網站管理員可變更不可停用的規則或強制開啟設定檔開關。')
    return profile


def _review_profile(payload):
    """Live pages pass the effective profile. Keep the non-destructive holds which validate() drops."""
    raw = payload.get('ruleProfile')
    profile = _profile(raw, payload.get('isAdmin') is True)
    if profile:
        for key in ('_no_replace', '_no_cut', '_as_on'):
            if isinstance(raw.get(key), list):
                profile[key] = raw[key]
    return profile


def _rule_bytes(text):
    if not isinstance(text, str):
        raise ValueError('請選擇 UTF-8 JSON 規則檔。')
    return text.encode('utf-8')


def _checked_file(text, cfg):
    from autocheck.rulefile import host, store
    from autocheck.rulefile.parse import LoadError
    try:
        return store.check(_rule_bytes(text), host.env(cfg, load_config(None)))
    except LoadError as error:
        raise ValueError(error.message) from None


def _file_catalog(checked):
    from autocheck.rulefile import host
    return host.catalog_of(checked.loaded) if checked else host.Catalog()


def _pending_lines(items):
    return [line for fn in (rulepool.as_on_line, rulepool.hold_line, rulepool.cut_line) if (line := fn(items))]


def _confirmed(root, cfg, profile, usr, previous, ids):
    """Return only actions requested by this page. Preserve older combinations for the same gap."""
    path = root / 'confirmed.json'
    path.write_text(json.dumps(previous), encoding='utf-8')
    records = rulepool.confirm(path, cfg, profile or rulepool.all_on(), only=ids, usr=usr)
    return {k: v for k, v in records.items() if v != previous.get(k)}


def _preview(payload, root, cfg, profile, current, previous):
    """Let the upstream preview compare against the active bytes in this job only. The browser owns version storage."""
    from autocheck.rulefile import host, store
    from autocheck.rulefile.parse import LoadError
    if current:
        # A worker job has an isolated directory and no desktop file locks. Recreate the read-only
        # portion of the version index that preview needs, using only names generated by the loader.
        path = store._file(root, current.name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(current.data)
        index = dict(store._empty(), active=current.name, versions=[current.entry])
        (store.folder(root) / 'index.json').write_text(json.dumps(index), encoding='utf-8')
    try:
        result = store.preview(root, _rule_bytes(payload.get('candidate')), host.env(cfg, load_config(None)))
    except (LoadError, store.StoreError) as error:
        raise ValueError(str(error)) from None
    usr = result['catalog']
    result['tunes'] = usr.tune
    result['tuneEffects'] = [host.effect(t, cfg)[1] for t in usr.tune]
    # Import authorizes only the reductions shown in this preview. A profile's unconfirmed
    # disabled ERROR rules and other coverage gaps stay open until explicitly accepted there.
    # As on the desktop, an edit which would empty this list leaves it unchanged. Never record
    # a confirmation for it here (it could have an effect with a different YAML later).
    retained = {effect['key'] for effect in result['tuneEffects'] if effect.get('last')}
    takes = [g for g in rulepool.unconfirmed(cfg, profile, previous, usr) if g.get('kind') in rulepool.TAKES
             and not (g.get('kind') == 'tune' and g['rules'][0] in retained)]
    result['must_confirm'].extend(g['gap'] for g in takes)
    result['confirmations'] = (_confirmed(root, cfg, profile, usr, previous, [g['id'] for g in takes])
                               if result['can_apply'] and takes else {})
    return result


def _usr_reasons(rule):
    return ['關掉後，這條規則查出的 ERROR 不會列入審查。'] if rule['severity'] == 'ERROR' else []


def _saved_catalog(profile, usr):
    """Mirror rulepool.save for profiles stored in the browser instead of a local Python file."""
    seen = (rulepool.beside(profile) or set()) | {r['id'] for r in usr}
    profile['catalog_version'] = rulepool.CATALOG_VERSION + (';usr=' + ','.join(sorted(seen)) if seen else '')


def _rulepool(payload, root):
    from autocheck.rulefile import host
    from autocheck.report.xlsx_tracker import CAT_ZH
    rp, action = rulepool, payload.get('action')
    cfg = load_config(None)
    if payload.get('config'):
        from autocheck.config import _merge
        _merge(cfg, _yaml_doc(payload['config']))
    admin = payload.get('isAdmin') is True
    previous = payload.get('confirmations') or {}
    if not isinstance(previous, dict):
        raise ValueError('規則確認紀錄格式錯誤。')
    # Historical review uses the catalogue of that run, even after the active file was changed.
    if action in ('evaluate', 'validate') and isinstance(payload.get('catalog'), list):
        usr = host.Catalog(payload['catalog'], payload.get('tunes') or [])
    else:
        current = _checked_file(payload['ruleFile'], cfg) if payload.get('ruleFile') is not None else None
        usr = _file_catalog(current)
        if action == 'preview':
            return _preview(payload, root, cfg, _profile(payload.get('profile'), admin), current, previous)
    if action == 'describe':
        rules = [dict(id=r, category=cat, level=lvl, name=name, help=help_text,
                      policy=rp.policy(r), switch=rp.switch_of(r), needs_confirm=rp.needs_confirm(r, cfg))
                 for r, (cat, lvl, name, help_text) in rp.RULES.items()]
        categories = {r['category']: CAT_ZH.get(r['category'], r['category']) for r in rules}
        if usr:
            categories['USR'] = '規則檔'
            rules.extend(dict(id=r['id'], name=r['name'] or r['id'], help=r['help'], category='USR', level=r['severity'],
                              policy='free', switch='', needs_confirm=_usr_reasons(r)) for r in usr)
        return dict(rules=rules, categories=categories,
                    switches={s: dict(rules=rp.switch_rules(s), state=rp.switch_state(cfg, s)) for s in rp.FORCE_SWITCHES},
                    defaults=rp.OPTIONS_DEFAULT, builtin=rp.validate(rp.all_on()), catalogVersion=rp.CATALOG_VERSION,
                    lockedOptions={}, powerParts=cfg['compare']['power_parts'], notPopulated=stuffing.not_populated(cfg))
    if action == 'import':
        raw = payload.get('profile')
        if isinstance(raw, str):
            raw = json.loads(raw.lstrip('\ufeff'))
        if isinstance(raw, dict) and 'rules' in raw and 'profile_id' not in raw and 'disabled_rule_ids' not in raw:
            raise ValueError('這是規則檔。請按「匯入規則檔」，設定組只用來記住規則開關。')
        # Desktop import_copy creates a new personal profile and strips force_on before validation.
        p = rp.import_copy(raw, payload.get('existingNames', []))
        seen = rp.beside(raw) or set()
        fresh = [r['name'] or r['id'] for r in usr if r['id'] not in seen and r['id'] not in p['disabled_rule_ids']]
        ask = rp.import_asks(cfg, p, usr)
        ids = [g['id'] for g in rp.asks(cfg, p, usr) if g.get('kind') not in rp.TAKES] if ask else []
        _saved_catalog(p, usr)
        return dict(profile=p, note=p.pop('_force_note', ''), content_sha=rp.content_sha(p),
                    newRules=fresh, importChecks=ask, importConfirmIds=ids)
    profile = _profile(payload.get('profile'), admin)
    if action == 'evaluate':
        summary = rp.summary(cfg, profile, cross=payload.get('cross'), usr=usr)
        applied, pending = rp.as_on(cfg, profile, previous, usr=usr)
        effective = rp.effective(cfg, profile)
        reasons = {r: rp.needs_confirm(r, cfg) for r in rp.RULES}
        off = set((profile or {}).get('disabled_rule_ids') or [])
        for r in usr:
            setting = rp.HIDDEN if r['id'] in off else rp.ENABLED
            by = profile['name'] if setting == rp.HIDDEN else ''
            if not r.get('runs'):
                setting, by = rp.YAML_OFF, '這版引擎無法執行這條規則'
            reasons[r['id']] = _usr_reasons(r)
            effective[r['id']] = dict(category='USR', policy='free', setting=setting, by=by)
        marks = stuffing.with_list(cfg, rp.options_of(applied)['not_populated'])
        custom_dnp = set(stuffing.not_populated(marks)) != {stuffing.norm(v) for v in stuffing.DEFAULT_MAP['not_populated']}
        return dict(effective=effective, summary=summary, gaps=summary['gaps'], appliedProfile=applied, customDnp=custom_dnp,
                    unconfirmed=[dict(g, message=''.join(_pending_lines([g]))) for g in pending], needs_confirm=reasons)
    if action == 'validate':
        rp.check_spellings(rp.options_of(profile)['not_populated'], cfg)
        if payload.get('save') and profile:
            _saved_catalog(profile, usr)
        ids = payload.get('confirmIds')
        if ids is not None and (not isinstance(ids, list) or any(not isinstance(x, str) for x in ids)):
            raise ValueError('請選擇要確認的規則。')
        return dict(profile=profile, content_sha=rp.content_sha(profile or rp.all_on()),
                    confirmations=_confirmed(root, cfg, profile, usr, previous, ids) if payload.get('confirm') is True else {})
    if not profile:
        raise ValueError('請先選擇設定組。')
    if action == 'export':
        _saved_catalog(profile, usr)
        return dict(profile=rp._plain(profile), content_sha=rp.content_sha(profile))
    if action in ('force_step', 'force_cancel'):
        hidden, force, note = set(profile['disabled_rule_ids']), rp.force_list(profile), ''
        if action == 'force_step':
            r = payload.get('rule')
            imported = any(x['id'] == r and x['runs'] for x in usr)
            if (r not in rp.RULES and not imported) or type(payload.get('turnOn')) is not bool:
                raise ValueError('請選擇規則與開關狀態。')
            if not imported and rp.switch_locked(rp.effective(cfg, profile)[r], admin):
                raise ValueError('只有網站管理員可操作這個開關。')
            hidden, force, note = rp.force_step(cfg, hidden, force, r, payload['turnOn'])
        else:
            if not admin or payload.get('switch') not in rp.FORCE_SWITCHES:
                raise ValueError('只有網站管理員可取消強制開啟的設定。')
            hidden, force = rp.force_cancel(cfg, hidden, force, payload['switch'])
        profile['options']['dev_unlock'] = bool(hidden & rp.PROTECTED_RULES or force)
        p = rp.validate(dict(profile, disabled_rule_ids=sorted(hidden), force_on=force))
        return dict(profile=p, note=note, content_sha=rp.content_sha(p))
    raise ValueError('不支援這項設定組操作。')


def _review_rows(rows):
    data = []
    for n, raw in enumerate(rows, 1):
        row = TrackRow(**{key: value for key, value in raw.items() if key in TrackRow.__dataclass_fields__})
        row.refdes_all = raw.get('refdesAll', [])
        if raw.get('links'):
            row.links = raw['links']
        row.dg_reason = raw.get('dgReason', '')
        row.tool_severity = raw.get('toolSeverity', row.severity)
        data.append(review.row_dict(row, n, None))
    return data


def _bom_export(payload, root):
    from collections import Counter
    from autocheck.report import bom_xlsx
    data = payload['bomLookup']
    cfg = load_config(None)
    info = payload.get('engine051') or {}
    if info.get('powerParts'):
        cfg['compare']['power_parts'] = info['powerParts']
    profile = _review_profile(payload)
    stored = _review_rows(payload['rows'])
    live = _live_view(payload, info, stored)
    rows = [dict(d, **{'說明 (工具)': d['說明 (無標記)']}) for d in live.rows(stored)]
    hidden = {d['追蹤 Key']: (d[livestate.HID] or 'state') if d[livestate.OFF] else '' for d in rows}
    view = lookup.view(data, rows, lambda d: hidden[d['追蹤 Key']])
    per = Counter(d['規則'] for d in rows if hidden[d['追蹤 Key']] == 'rule')
    other = Counter(hidden.values())
    summary = rulepool.summary(cfg, profile, dict(per), data['cross_design'])
    rev, sha = summary['profile']['revision'], summary['profile']['sha256'][:12]
    settings = {'name': payload.get('name') or summary['profile']['name'],
                'revision': f'第 {rev} 版（{sha}）' if profile else f'內建（{sha}）',
                'hidden_rules': [dict(rule=x['rule'], name=x['name'], rows=x['findings']) for x in summary['hidden_rules']],
                'other_hidden': [(t, other[k]) for k, t in (('power', 'Power 料開關（0.5.2 以前的比對）'),
                                 ('tp', '測試點（TP）開關'), ('coupon', 'Coupon 開關'), ('replaced', '被規則檔取代'),
                                 ('yaml_off', '設定檔已關閉、目前設定組沒有強制開啟的規則'),
                                 ('state', '-GP / PC 電容目前的設定下沒有的項目')) if other[k]],
                'gaps': [g['gap'] for g in summary['gaps']]}
    name = bom_xlsx.file_name(data['sides']['A']['label'], data['sides']['B']['label'], data['generated'])
    path = root / name
    try:
        path.write_bytes(bom_xlsx.make(bom_xlsx.freeze(data, view, settings)))
    except bom_xlsx.ExportRefused as error:
        raise ValueError(str(error)) from error
    return _artifact(path, 'bom_xlsx')
