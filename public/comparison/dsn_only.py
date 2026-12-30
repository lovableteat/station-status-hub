"""DSN-only comparison adapter, executed before browser_bridge in both runtimes."""
import re
import struct
from contextlib import contextmanager
from types import SimpleNamespace

from autocheck import cli, findings, pipeline, rulepool, rules_zh, stuffing, tracking, wording_zh
from autocheck.checks import capv, diff
from autocheck.loader import load_bom
from autocheck.model import Design, Part, Primitive, natkey
from autocheck.parsers import dsn
from autocheck.report import pdf_report, xlsx_tracker

DSN_RULE = 'DSN_PROP_CHANGED'
# Library maintenance dates do not describe the placed component.
DSN_LIBRARY_DATES = {'database_update', 'modify_data'}
DSN_NOT_CHECKED = ['線路連接', '基本 DRC', '電容耐壓', '短路／開路', 'BOM 與線路的一致性',
                   'Power Tree', 'I²C Map', '控制訊號 PU／PD']

# The Excel dictionary is also a list of all rules printed for a full run.
# Keep its original list; expose the extended dictionary to the other rule lookups.
# Load rulepool first so the desktop profile catalog stays independent of the web-only DSN rule.
rules_zh.RULES = rules_zh.RULES.copy()
rules_zh.RULES[DSN_RULE] = ('PART', 'part', '零件屬性變更（DSN）',
    '抓什麼：同一個位號在兩版 DSN 裡的零件屬性不一樣（例如 Part Number、PCB Footprint、Optional）。'
    '為什麼要看：料號、封裝或上件與否改了，可能沒有列在 change list。怎麼處理：對照 change list 逐項確認。這一項只在沒有 Netlist、只用 DSN 比對時出現。')
findings.RULE_HELP[DSN_RULE] = 'Compare the changed placed-part properties with the declared change list.'
tracking.RULE_LEVEL[DSN_RULE] = 'part'
wording_zh.TAG_ONLY[DSN_RULE] = wording_zh.ASK


def _placed_properties(buf, end, previous, strings):
    """Match the engine's nearest valid block first, then check its owning object type."""
    lo = max(previous, end - 1500)
    while (tag := buf.rfind(dsn._PROP_TAG, lo, end)) >= 0:
        end = tag
        for count in range(1, 100):
            start = tag - 8 * count - 2
            if start < lo:
                break
            if struct.unpack_from('<H', buf, start)[0] != count:
                continue
            pairs = list(struct.iter_unpack('<II', buf[start + 2:tag]))
            if all(0 < key < len(strings) and value < len(strings) for key, value in pairs):
                if start > 0 and buf[start - 1] == 0x0d:
                    return {strings[key]: strings[value] for key, value in pairs}
                return None


def dsn_placed_parts(path):
    import olefile
    parts = {}
    with olefile.OleFileIO(str(path)) as ole:
        strings = dsn._string_table(ole.openstream('Library').read())
        if not strings:
            return parts
        for entry in ole.listdir():
            if len(entry) < 4 or entry[0] != 'Views' or entry[2] != 'Pages':
                continue
            page = re.match(r'\s*(\d+)\s*[.\-_ ]', entry[3].replace('\x02', '/'))
            buf = ole.openstream(entry).read()
            previous = 0
            for match in dsn._REFDES.finditer(buf):
                ref = match[1].decode('ascii')
                if match.start() < 1 or struct.unpack_from('<H', buf, match.start() - 1)[0] != len(ref):
                    continue
                props = _placed_properties(buf, match.start(), previous, strings)
                previous = match.end()
                if props:
                    part = parts.setdefault(ref, Part(ref, ref))
                    part.props.update(props)
                    if page and int(page[1]) not in part.pages:
                        part.pages.append(int(page[1]))
    return parts


def _dsn_design(side, label, files, cfg, sku='auto', sku_how=''):
    path = files['dsn']
    message = (f'{side} 版 DSN（{path.name}）讀不到放在圖上的零件。'
               '請確認這是 OrCAD Capture 存檔的設計原檔（.DSN），或改放 Netlist 三份。')
    try:
        parts = dsn_placed_parts(path)
    except Exception as error:  # OleFileIO can raise several exceptions for malformed storage chains.
        raise ValueError(message) from error
    if not parts:
        raise ValueError(message)
    design = Design(label=label, parts=parts)
    for ref, part in parts.items():
        value = next((part.props[k] for k in ('Value', 'Component_Name', 'Device') if part.props.get(k, '').strip()), '')
        design.primitives[ref] = Primitive(ref, props={'VALUE': value, 'JEDEC_TYPE': part.props.get('PCB Footprint', '')})
    # load_dsn owns provenance, page titles, history and dsn_props. Reuse the
    # typed pass so a title block with the same text cannot overwrite a part.
    def placed_props(_path, wanted=None):
        return {ref: part.props for ref, part in parts.items() if wanted is None or ref in wanted}
    with _override(dsn, read_part_props=placed_props):
        warnings = dsn.load_dsn(design, path)
    if 'bom' in files:
        load_bom(design, files['bom'])
    # 0.5.4: the install marks (general properties and the chosen SKU column) are read by one engine function.
    stuffing.apply(design, cfg, sku, sku_how)
    return design, [w if w.startswith(label) else f'{label}: {w}' for w in warnings]


def _dsn_diff(a, b, cfg, stats=None, rail_map=None):
    # The property row describes DSN NI. Keep STUFF_CHANGED for an actual
    # BOM membership change when both BOMs exist, independently of DSN NI.
    with _override(a, ni_applies=False), _override(b, ni_applies=False):
        results = diff.diff_designs(a, b, cfg, stats, rail_map)
    for item in results:
        if item.rule == 'PART_ADDED':
            item.detail += '沒有 Netlist，接到哪裡沒有檢查'
        elif item.rule == 'PART_REMOVED':
            item.detail += '沒有 Netlist，原本接到哪裡沒有檢查'
    ni_names = cfg.get('dnp', {}).get('dsn_property', stuffing.DEFAULT_PROPS)
    ni_names = [ni_names] if isinstance(ni_names, str) else list(ni_names)
    ni_values = set(stuffing.not_populated(cfg))
    for ref in sorted(a.parts.keys() & b.parts.keys(), key=natkey):
        old, new = a.parts[ref].props, b.parts[ref].props
        changes = sorted((k for k in old.keys() | new.keys() if k.casefold() not in DSN_LIBRARY_DATES
                          and old.get(k, '') != new.get(k, '')), key=lambda k: (k.casefold(), k))
        if not changes:
            continue
        lines = ['請對照 change list 確認。']
        for name in changes:
            before, after = old.get(name, ''), new.get(name, '')
            line = f'{name}：{before or "（空白）"} → {after or "（空白）"}'
            if name in ni_names and (ref in a.ni) != (ref in b.ni):
                if (after.strip().upper() in ni_values) != (before.strip().upper() in ni_values):
                    line += '（改成不上件）' if ref in b.ni else '（改成上件）'
            lines.append(line)
        page = b.page_of(ref)
        results.append(findings.Finding(category='PART', rule=DSN_RULE, severity='WARN', refdes=[ref],
                       title=f'{ref} 的零件屬性有變更：{"、".join(changes)}', detail='\n'.join(lines),
                       page=page, page_title=b.page_title(page)).finalize())
    return results


def dsn_compare(a, b, labels, config, **options):
    sides = dict(zip(labels, ('A', 'B')))
    def build(label, files, cfg, sku='auto', sku_how=''):
        return _dsn_design(sides[label], label, files, cfg, sku, sku_how)

    def empty(*args, **kwargs):
        return []

    def config_for_parts(path):
        cfg = original_config(path)
        cfg['netrules'] = dict(cfg['netrules'], enabled=[])
        cfg['i2c'] = dict(cfg['i2c'], enabled=False)
        return cfg

    original_config = pipeline.load_config
    # run() unconditionally calls the single-board and graph stages. Supply their
    # neutral return shapes without creating graphs, calculating checks or raising skip errors.
    consistency = SimpleNamespace(classify=lambda *_: {'stats': {}}, findings=empty, covered_refdes=empty)
    # 0.6.0 reads datasheet match warnings even with all net checks disabled.
    empty_graph = SimpleNamespace(ds=SimpleNamespace(warnings=empty, parts={}))
    # 0.5.4 asks every SKU rail for its voltage over the net graph; a DSN-only run has no nets, so there is no rail to ask about.
    with _override(diff, _diff_connectivity=empty), _override(capv, sku_rails=empty), _override(
        pipeline, build_design=build, load_config=config_for_parts, diff_designs=_dsn_diff,
        cap_check=lambda *_: ([], [], []), drc=empty, short_open=empty, bom_checks=empty,
        bom_consistency=consistency, NetGraph=lambda *_: empty_graph, netrules=empty, domain_rows=empty,
        power_tree=lambda *_: {}, resolve_bom_tokens=empty, input_issues=empty, page_overview=empty
    ):
        result = pipeline.run(a, b, *labels, config, **options)
    result.coverage = {k: v for k, v in result.coverage.items() if k in ("INPUT_NOTES", "DOWNGRADE", "GP_SUFFIX", "RULE_POOL", "BOM_COMPARE")}
    result.bom_check.clear()
    counts = {'a': len(result.a.parts), 'b': len(result.b.parts)}
    issue = (f'沒有 Netlist：這次只比兩版 DSN 裡的零件與零件屬性（{labels[0]} {counts["a"]} 顆、'
             f'{labels[1]} {counts["b"]} 顆）。{"、".join(DSN_NOT_CHECKED)} 都沒有檢查。')
    result.input_issues.append(('ERROR', issue))
    return result, {'kind': 'dsn', 'parts': counts, 'notChecked': DSN_NOT_CHECKED}


@contextmanager
def dsn_report_rules(result):
    categories = {'PART'}
    if result.a.bom is not None and result.b.bom is not None:
        categories.add('BOM')
    rules = {'PART_ADDED', 'PART_REMOVED', DSN_RULE}
    if 'BOM' in categories:
        rules.update(('STUFF_CHANGED', 'BOM_PN_CHANGED', 'BOM_ALT_CHANGED'))
    class PartsReport(pdf_report.SimpleDocTemplate):
        def build(self, story, **kwargs):
            # The stock report always appends capacitor and rail tables, even
            # without data. Keep its original findings, links and page index.
            for index, item in enumerate(story):
                if isinstance(item, pdf_report.Bookmark) and item.key == 'app_caps':
                    del story[index - 1:]  # preceding PageBreak and the two net-only appendices
                    break
                if isinstance(item, pdf_report.Paragraph) and item.style.name == 'h2':
                    title = item.getPlainText()
                    if title.startswith('Introduced in ') or title.endswith('新增的錯誤 / 警告：0 筆'):
                        summary = (f'本次改版差異：{len(result.findings)} 筆' if pdf_report._zh(result)
                                   else f'Revision changes: {len(result.findings)}')
                        story[index] = pdf_report.Paragraph(summary, item.style)
            super().build(story, **kwargs)

    build_pdf = pdf_report.build_pdf
    def report(res, path):
        if pdf_report._FONT['cjk']:
            if pdf_report._FONT['name'] == 'CJK':  # the engine's own TrueType font
                return build_pdf(res, path)
            # The fallback face (browser, slim server image) has no superscript two: 「I²C」 would print as 「IC」.
            level, issue = res.input_issues[0]
            with _override(res, input_issues=[(level, issue.replace('²', '2')), *res.input_issues[1:]]):
                return build_pdf(res, path)
        english = (f'No Netlist. Compared placed parts and properties in both DSNs '
                   f'(A: {len(res.a.parts)} parts, B: {len(res.b.parts)} parts). Not checked: connectivity, basic DRC, '
                   'capacitor voltage, shorts/opens, BOM-to-netlist consistency, Power Tree, I2C Map, control-signal PU/PD.')
        with _override(res, input_issues=[('ERROR', english), *res.input_issues[1:]]):
            return build_pdf(res, path)

    with _override(xlsx_tracker, CAT_ZH={k: v for k, v in xlsx_tracker.CAT_ZH.items() if k in categories},
                        RULES={k: v for k, v in rules_zh.RULES.items() if k in rules}), \
         _override(pdf_report, build_pdf=report, SimpleDocTemplate=PartsReport, _RULES_ZH=rules_zh.RULES), \
         _override(cli, write_diagrams=lambda *args, **kwargs: {}):
        yield

