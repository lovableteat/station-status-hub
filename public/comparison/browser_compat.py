"""Browser-only compatibility fixes; the supplied AutoCheck engine stays intact."""
import hashlib
import io
import json
import math
import re


BOM_LEGACY_RULES = {'BOM_REF_UNRESOLVED', 'BOM_ALT_ORPHAN'}
# The bridge sets 'report' to its progress callback for one run; annotation pages are reported through it.
ANNOTATION_PROGRESS = {'report': None, 'side': '', 'documents': [], 'checked': set()}


def bom_tracking_key(rule, finding_key, detail, refs, pins):
    identity = finding_key or f'{rule}|{detail}'
    if rule == 'BOM_ALT_ORPHAN':
        identity = re.sub(r'\s*\(row\s+\d+\)\s*$', '', identity, flags=re.I)
    subject = json.dumps([identity, refs, pins], ensure_ascii=False, separators=(',', ':'))
    return f'{rule}|{hashlib.sha256(subject.encode("utf-8")).hexdigest()[:24]}'


def _compat_tracking_rows(original):
    def expand_rows(findings, cap_rows=None, design=None):
        findings = list(findings)
        identities = {}
        for finding in findings:
            if finding.rule in BOM_LEGACY_RULES:
                identities[(finding.id, finding.rule, finding.detail)] = finding.key or ''
        rows = original(findings, cap_rows, design)
        seen = {}
        for row in rows:
            identity = identities.get((row.gid, row.rule, row.detail))
            if identity is None:
                continue
            key = bom_tracking_key(row.rule, identity, row.detail, row.refdes, row.pins)
            occurrence = seen.get(key, 0)
            seen[key] = occurrence + 1
            row.key = key if occurrence == 0 else f'{key}#{occurrence}'
        return rows
    expand_rows._autocheck_browser_compat = True
    return expand_rows


def _compat_pdf_normalizer(original, pdf_module):
    def normalize_pdf(pdf_path):
        from pypdf import PdfReader, PdfWriter, Transformation
        from pypdf.errors import PdfReadError
        from pypdf.generic import NameObject, RectangleObject

        units = []
        try:
            source = PdfReader(str(pdf_path))
            for index, page in enumerate(source.pages):
                try:
                    unit = float(page.get('/UserUnit', 1))
                except (TypeError, ValueError, OverflowError) as error:
                    raise ValueError(f'PDF 第 {index + 1} 頁 UserUnit 必須是有限正數') from error
                if not math.isfinite(unit) or unit <= 0:
                    raise ValueError(f'PDF 第 {index + 1} 頁 UserUnit 必須是有限正數')
                units.append(unit)
        except PdfReadError as error:
            if 'exceeds maximum allowed length' in str(error):
                raise ValueError('頁面資料超過 PDF 讀取上限，請檢查尺寸與縮放比例（UserUnit）') from error
            raise
        buffer, notes = original(pdf_path)
        if all(unit == 1 for unit in units):
            return buffer, notes
        writer = PdfWriter()
        buffer.seek(0)
        writer.append(PdfReader(buffer))
        if len(writer.pages) != len(units):
            raise ValueError('PDF 正規化前後頁數不符')
        notes = list(notes)
        for index, (page, unit) in enumerate(zip(writer.pages, units)):
            if unit == 1:
                continue
            boxes = {}
            for name in ('/MediaBox', '/CropBox', '/BleedBox', '/TrimBox', '/ArtBox'):
                if name not in page:
                    continue
                values = tuple(float(value) * unit for value in page[name])
                if len(values) != 4 or not all(math.isfinite(value) for value in values):
                    raise ValueError(f'PDF 第 {index + 1} 頁 UserUnit 縮放後尺寸無效')
                boxes[name] = RectangleObject(values)
            page.add_transformation(Transformation((unit, 0, 0, unit, 0, 0)))
            for name, box in boxes.items():
                page[NameObject(name)] = box
            # pypdf.scale_by already transforms Rect but omits QuadPoints. Use
            # one shared transform for both instead, so neither is scaled twice.
            pdf_module._transform_annots(page, (unit, 0, 0, unit, 0, 0))
            prefix = f'page {index + 1}:'
            detail = f'UserUnit {unit:g} scaled into physical page, content and annotation coordinates'
            existing = next((i for i, note in enumerate(notes) if note.startswith(prefix)), None)
            if existing is None:
                notes.append(f'{prefix} {detail}')
            else:
                notes[existing] += f'; {detail}'
        output = io.BytesIO()
        writer.write(output)
        output.seek(0)
        return output, notes
    normalize_pdf._autocheck_browser_compat = True
    return normalize_pdf


class _FirstPositions(list):
    """pdfplumber's dedupe_chars orders the kept characters with chars.index: a search through the whole page for every
    kept character, quadratic on a schematic page with thousands of characters (most of an annotation's time, enough to
    pass the browser's time limit on a large board). It always keeps the first of identical copies, so a kept
    character's index is its own position: build the positions once. The result is the same list in the same order."""

    def __init__(self, chars):
        super().__init__(chars)
        self._positions = {}
        for position, char in enumerate(self):
            self._positions.setdefault(id(char), position)

    def index(self, value, *args):
        position = self._positions.get(id(value))
        if position is None or args:
            return super().index(value, *args)
        return position


def _compat_dedupe_chars(original):
    def dedupe_chars(chars, *args, **kwargs):
        return original(_FirstPositions(chars), *args, **kwargs)
    dedupe_chars._autocheck_browser_compat = True
    return dedupe_chars


def _report_annotation_page(page):
    state = ANNOTATION_PROGRESS
    report = state['report']
    if report is None or not state['side']:
        return
    documents = state['documents']
    if not any(document is page.pdf for document in documents):
        documents.append(page.pdf)
    # The engine reads the drawing's text first, then re-reads its own output to check where each box landed.
    if documents[0] is page.pdf:
        report(f'標註 {state["side"]} 版線路圖：讀取文字，第 {page.page_number}／{len(page.pdf.pages)} 頁')
    elif page.page_number not in state['checked']:
        state['checked'].add(page.page_number)
        report(f'標註 {state["side"]} 版線路圖：核對框選位置，已核對 {len(state["checked"])} 頁')


def _compat_page_dedupe(original):
    def dedupe_chars(self, *args, **kwargs):
        _report_annotation_page(self)
        return original(self, *args, **kwargs)
    dedupe_chars._autocheck_browser_compat = True
    return dedupe_chars


def _compat_page_annots(original):
    # The box check reads the page's comments once per row; a page's comments do not change while it is open.
    def annots(self):
        cached = self.__dict__.get('_autocheck_annots')
        if cached is None:
            cached = self.__dict__['_autocheck_annots'] = original.fget(self)
        return list(cached)
    annots._autocheck_browser_compat = True
    return property(annots)


def _annotation_failure(error):
    """(what went wrong, what to do) for an annotation that failed, in the user's words. Only the last case, a failure
    nobody has classified, also needs the original exception text: it is the only lead to the cause."""
    text = str(error)
    chain = [error]
    while chain[-1].__cause__ is not None and len(chain) < 5:
        chain.append(chain[-1].__cause__)
    if 'UserUnit' in text:
        return '頁面尺寸或縮放比例（UserUnit）無法讀取', '請重新匯出 PDF 再比對'
    if 'encrypt' in text.lower() or 'decrypt' in text.lower():
        return '檔案受密碼保護', '請匯出沒有密碼的 PDF 再比對'
    if any(isinstance(item, MemoryError) for item in chain):
        return '這台電腦的瀏覽器記憶體不夠，放不下這份圖面', '關掉其他分頁後再比對一次，或改用比對伺服器'
    if isinstance(error, ValueError) and re.search(r'[㐀-鿿]', text):
        return text.rstrip('。'), '請重新匯出 PDF 再比對'
    if any(type(item).__module__.split('.')[0] in ('pypdf', 'pdfminer', 'pdfplumber') for item in chain):
        return '圖面內容不完整或頁面格式無法讀取', '請重新匯出 PDF 再比對'
    if isinstance(error, OSError):
        return '無法讀寫圖面檔案', '請再比對一次'
    return UNCLASSIFIED_ANNOTATION_FAILURE, '請把這段訊息回報給管理員'


UNCLASSIFIED_ANNOTATION_FAILURE = '比對程式處理這份圖面時遇到沒有處理到的情況'


def apply_browser_compat():
    global ANNOTATION_PROGRESS
    import pdfplumber.page
    import pdfplumber.utils
    from autocheck import pipeline, tracking
    from autocheck.report import pdf_annotate

    # Multiple API instances reuse the installed Page/annotate_pdf wrappers. They must also reuse
    # the same progress state, even when the bridge is evaluated in another Python namespace.
    ANNOTATION_PROGRESS = vars(pdf_annotate).setdefault('_autocheck_progress_state', ANNOTATION_PROGRESS)

    if not getattr(pdfplumber.utils.dedupe_chars, '_autocheck_browser_compat', False):
        pdfplumber.utils.dedupe_chars = _compat_dedupe_chars(pdfplumber.utils.dedupe_chars)
    if not getattr(pdfplumber.page.Page.dedupe_chars, '_autocheck_browser_compat', False):
        pdfplumber.page.Page.dedupe_chars = _compat_page_dedupe(pdfplumber.page.Page.dedupe_chars)
    if not getattr(pdfplumber.page.Page.annots.fget, '_autocheck_browser_compat', False):
        pdfplumber.page.Page.annots = _compat_page_annots(pdfplumber.page.Page.annots)

    if not getattr(tracking.expand_rows, '_autocheck_browser_compat', False):
        tracking.expand_rows = _compat_tracking_rows(tracking.expand_rows)
    if not getattr(pdf_annotate.normalize_pdf, '_autocheck_browser_compat', False):
        pdf_annotate.normalize_pdf = _compat_pdf_normalizer(pdf_annotate.normalize_pdf, pdf_annotate)
    if not getattr(pdf_annotate.annotate_pdf, '_autocheck_browser_compat', False):
        write_annotation = pdf_annotate.annotate_pdf

        def annotate_pdf(schematic_pdf, rows, sch_pages, out_pdf, *args, **kwargs):
            side = kwargs.get('side', 'B')
            ANNOTATION_PROGRESS.update(side=side, documents=[], checked=set())
            try:
                return write_annotation(schematic_pdf, rows, sch_pages, out_pdf, *args, **kwargs)
            except Exception as error:
                # A failed verification may leave a complete-looking PDF or index on disk.
                out_pdf.unlink(missing_ok=True)
                out_pdf.with_suffix('.annotations.json').unlink(missing_ok=True)
                reason, advice = _annotation_failure(error)
                message = f'{side} 版電路圖 PDF（{schematic_pdf.name}）無法標註：{reason}。其他報表照常產生；{advice}'
                if reason == UNCLASSIFIED_ANNOTATION_FAILURE:
                    technical = re.sub(r'\s+', ' ', f'{type(error).__name__}: {error}' if str(error) else type(error).__name__).strip()
                    message += f'。（技術訊息：{technical if len(technical) <= 200 else technical[:199] + "…"}）'
                raise ValueError(message) from error
            finally:
                ANNOTATION_PROGRESS.update(side='', documents=[], checked=set())

        annotate_pdf._autocheck_browser_compat = True
        pdf_annotate.annotate_pdf = annotate_pdf
    if not getattr(pipeline.ctrl_pull_out, '_autocheck_browser_compat', False):
        original = pipeline.ctrl_pull_out

        def ctrl_pull_out(graph, findings, status=""):
            # run() keeps the B design but drops its graph. Carry the already computed
            # list on that design so it belongs to this run, even in a shared process.
            if not status:
                graph.d._browser_ctrl_list = getattr(graph, "ctrl_pull_list_rows", None)
            return original(graph, findings, status)

        ctrl_pull_out._autocheck_browser_compat = True
        pipeline.ctrl_pull_out = ctrl_pull_out


apply_browser_compat()
