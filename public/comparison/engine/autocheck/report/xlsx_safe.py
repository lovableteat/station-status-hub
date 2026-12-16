"""Excel refuses some control characters in a cell (2026-12-14, owner's base board: a schematic page title in the DSN
holds U+0003, and openpyxl stopped the whole compare with IllegalCharacterError).

ONE place decides what Excel gets: every workbook the tool writes goes through this module.

  * Importing it replaces openpyxl's Cell.check_string by safe_check_string: a string with characters of openpyxl's own
    ILLEGAL_CHARACTERS_RE (U+0000..U+0008, U+000B, U+000C, U+000E..U+001F; tab, line feed and carriage return are legal)
    is written WITHOUT them instead of raising. Nothing else of the text changes. The replacement covers ws.cell(),
    cell.value = ..., ws.append() and a workbook read back with load_workbook, in every module of the process.
  * save(wb, target) is the only way a workbook is saved (tests/test_xlsx_safe.py greps for a bare wb.save). It also
    cleans cell comments and sheet names, and when anything was removed it adds the sheet SHEET. One row per TEXT (v0.5.0:
    the base board's 136 cleaned cells are 4 page titles), with the removed code points, how many cells hold it, where they
    are, the RefDes / Net of those rows and a check code of the text. Nothing removed = no extra sheet. A stored workbook that
    is saved again (review page download) keeps a place only while that cell still holds the same text.
  * key_text(key) is how a tracking key is written and looked up: a refused character is spelled out ("<U+0003>") instead of
    removed, so a key stays unique and the review page finds the row again.

Only the Excel layer is touched: findings, the web page, PDF and JSON outputs keep the text as read.
"""
from __future__ import annotations

import hashlib
import re

from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE, Cell
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter, range_boundaries

from ..downgrade import strip_prefix

SHEET = "Excel 字元處理"
_LOG = "_autocheck_cleaned"            # workbook attribute: {id(cell): (cell, [code points], text written)}, filled while cells are written
_TITLE_CELL, _NOTE_CELL = "（工作表名稱）", "（註解）"
_REF_HEADERS = ("RefDes", "位號")
_NET_HEADERS = ("Net", "net")
_OLD_TEXT = "（舊版清單沒有記下文字）"     # a list written before 2026-12-14 r11 has no check code, so the text cannot be confirmed
_NAMES = 10                            # RefDes / Net shown per text
_PLACES = 20000                        # characters of one 出現位置 cell (Excel holds 32767): longer = another row of the same text
_original_check_string = Cell.check_string


def clean(text: str) -> str:
    """text without the characters Excel refuses."""
    return ILLEGAL_CHARACTERS_RE.sub("", text)


def key_text(key: str) -> str:
    """A tracking key as Excel can hold it: each refused character as <U+XXXX>, the rest unchanged."""
    return ILLEGAL_CHARACTERS_RE.sub(lambda m: f"<U+{ord(m.group()):04X}>", key) if isinstance(key, str) else key


def removed(text: str) -> list[str]:
    """The refused characters of text as code points, in order of appearance ('U+0003')."""
    return [f"U+{ord(c):04X}" for c in ILLEGAL_CHARACTERS_RE.findall(text)]


def _note(wb, cell, codes: list[str], written: str) -> None:
    if wb is None or not codes:
        return
    log = getattr(wb, _LOG, None)
    if log is None:
        log = {}
        setattr(wb, _LOG, log)
    log[id(cell)] = (cell, codes, written)


def safe_check_string(self, value):
    if isinstance(value, bytes):
        value = str(value, self.encoding)
    if isinstance(value, str) and ILLEGAL_CHARACTERS_RE.search(value):
        codes = removed(value)
        value = clean(value)
        _note(getattr(getattr(self, "parent", None), "parent", None), self, codes, value[:32767])
    else:                              # clean text written over a cleaned one: that cell is no longer on the list
        log = getattr(getattr(getattr(self, "parent", None), "parent", None), _LOG, None)
        if log:
            log.pop(id(self), None)
    return _original_check_string(self, value)


Cell.check_string = safe_check_string


def _head_cols(ws) -> tuple[int, list[int]]:
    """(header row, its RefDes / Net columns): the first of the first 15 rows that names such a column; (0, []) when none does.
    One pass over the cells that exist (ws.max_row / ws[row] would walk or create cells each time)."""
    heads: dict[int, dict[str, int]] = {}
    for (r, c), cell in getattr(ws, "_cells", {}).items():
        if r <= 15 and isinstance(cell.value, str) and cell.value in _REF_HEADERS + _NET_HEADERS:
            heads.setdefault(r, {})[cell.value] = c
    for r in sorted(heads):
        return r, [heads[r][h] for h in _REF_HEADERS + _NET_HEADERS if h in heads[r]]
    return 0, []


def _row_names(ws, row: int, heads: dict) -> str:
    """RefDes / Net of that row. heads: sheet -> _head_cols, filled once per sheet and save."""
    if id(ws) not in heads:
        heads[id(ws)] = _head_cols(ws)
    hr, cols = heads[id(ws)]
    if not cols or row <= hr:
        return ""
    vals = [ws._cells[(row, c)].value for c in cols if (row, c) in ws._cells]
    return " / ".join(str(v) for v in vals if v not in (None, ""))


def _code(text) -> str:
    """Check code of the text a cell holds, without the 〔TP / Coupon 開關關閉，原 X〕 mark the review page download adds and removes."""
    return hashlib.sha256(strip_prefix(str(text or "")).encode("utf-8")).hexdigest()[:12]


def _still_there(wb, sheet: str, where: str, code: str) -> bool:
    """Does the cell of an entry of an earlier save still hold the text that was written then? An entry without a check code
    (written before 2026-12-14 r11) is kept as long as its sheet exists."""
    if sheet not in wb.sheetnames:
        return False
    if not code or where == _TITLE_CELL:
        return True
    note = where.endswith(_NOTE_CELL)
    try:
        cell = wb[sheet][where[:-len(_NOTE_CELL)] if note else where]
    except (ValueError, KeyError):
        return False
    return _code((cell.comment.text if cell.comment else "") if note else cell.value) == code


def _counted(codes: list[str]) -> str:
    seen: dict[str, int] = {}
    for c in codes:
        seen[c] = seen.get(c, 0) + 1
    return "、".join(f"{c} × {n}" for c, n in seen.items())


def _places(cells: list[tuple[str, str]]) -> list[str]:
    """[(sheet, cell)] -> lines '工作表：A1、J10:J36、D5（註解）': cells of one column that follow each other become a range.
    A line never grows over _PLACES characters."""
    by: dict[str, dict] = {}
    for sheet, where in cells:
        note = where.endswith(_NOTE_CELL)
        m = re.fullmatch(r"([A-Z]+)(\d+)", where[:-len(_NOTE_CELL)] if note else where)
        g = by.setdefault(sheet, {})
        if m:
            g.setdefault((len(m.group(1)), m.group(1), note), set()).add(int(m.group(2)))
        else:
            g.setdefault((0, where, False), set())
    out = []
    for sheet, g in by.items():
        parts = []
        for (n, col, note), nums in sorted(g.items()):
            if not n:
                parts.append(col)                       # （工作表名稱）
                continue
            run: list[int] = []
            for x in [*sorted(nums), None]:
                if run and x != run[-1] + 1:
                    a, b = f"{col}{run[0]}", f"{col}{run[-1]}"
                    parts.append((a if a == b else f"{a}:{b}") + (_NOTE_CELL if note else ""))
                    run = []
                run.append(x)
        line = ""
        for x in parts:
            if line and len(line) + len(x) > _PLACES:
                out.append(line)
                line = ""
            line = f"{line}、{x}" if line else f"{sheet}：{x}"
        out.append(line)
    return out


def _cells_of(line: str) -> list[tuple[str, str]]:
    """The inverse of _places for one line."""
    sheet, sep, places = line.rpartition("：")
    out = []
    for x in places.split("、") if sep else []:
        note = _NOTE_CELL if x.endswith(_NOTE_CELL) else ""
        core = x[:-len(note)] if note else x
        if x == _TITLE_CELL or not re.fullmatch(r"[A-Z]+\d+(?::[A-Z]+\d+)?", core):
            out.append((sheet, x))
            continue
        c1, r1, _c2, r2 = range_boundaries(core)
        out += [(sheet, f"{get_column_letter(c1)}{r}{note}") for r in range(r1, r2 + 1)]
    return out


def listed(wb) -> dict[tuple[str, str], tuple[str, str]]:
    """The list sheet of a workbook, one entry per place: (sheet, cell) -> (removed code points, check code). Reads the sheet
    of this version and the one-row-per-cell sheet written up to v0.4.0."""
    out: dict[tuple[str, str], tuple[str, str]] = {}
    if SHEET not in wb.sheetnames:
        return out
    ws = wb[SHEET]
    old = ws.cell(3, 1).value == "工作表"
    for r in ws.iter_rows(min_row=4, values_only=True):
        t = ["" if v is None else str(v) for v in (*r[:6], *[None] * (6 - len(r[:6])))]
        if old and any(t):
            out[(t[0], t[1])] = (t[3], t[4])
        elif not old:
            for line in t[3].split("\n"):
                out.update({c: (t[1], t[5]) for c in _cells_of(line)})
    return out


def _text_at(wb, sheet: str, where: str) -> str:
    """What the place holds now, without the mark of the TP / Coupon switch."""
    if where == _TITLE_CELL:
        return sheet
    note = where.endswith(_NOTE_CELL)
    cell = wb[sheet][where[:-len(_NOTE_CELL)] if note else where]
    return strip_prefix(str(((cell.comment.text if cell.comment else "") if note else cell.value) or ""))


def finish(wb) -> int:
    """Clean comments and sheet names, then write the SHEET list. Returns how many places were cleaned."""
    found: dict[tuple[str, str], tuple[str, str]] = {}          # (sheet, cell) -> (code points, check code)
    for ws in wb.worksheets:
        if ws.title == SHEET:
            continue
        if ILLEGAL_CHARACTERS_RE.search(ws.title):
            codes = removed(ws.title)
            ws.title = clean(ws.title)
            found[(ws.title, _TITLE_CELL)] = (_counted(codes), "")
        for cell in list(getattr(ws, "_cells", {}).values()):
            cm = cell.comment
            if cm is not None and isinstance(cm.text, str) and ILLEGAL_CHARACTERS_RE.search(cm.text):
                codes = removed(cm.text)
                cm.text = clean(cm.text)
                found[(ws.title, cell.coordinate + _NOTE_CELL)] = (_counted(codes), _code(cm.text))
    for cell, codes, written in (getattr(wb, _LOG, None) or {}).values():
        ws = cell.parent
        if ws.title == SHEET or ws not in wb.worksheets or cell.value != written:     # overwritten later = not in the file
            continue
        found[(ws.title, cell.coordinate)] = (_counted(codes), _code(written))
    if SHEET in wb.sheetnames:         # a stored workbook that is saved again (review page download): keep what is still true
        for k, (codes, code) in listed(wb).items():
            if k not in found and _still_there(wb, *k, code):
                found[k] = (codes, code)
        wb.remove(wb[SHEET])
    if not found:
        return 0
    order = {n: i for i, n in enumerate(wb.sheetnames)}
    heads: dict[int, tuple[int, list[int]]] = {}
    groups: dict[tuple[str, str, str], dict] = {}               # (text, code points, check code) -> its places and row names
    for (sheet, where), (codes, code) in sorted(found.items(), key=lambda kv: (order.get(kv[0][0], 999), _cell_order(kv[0][1]))):
        text = _text_at(wb, sheet, where) if code or where == _TITLE_CELL else _OLD_TEXT
        g = groups.setdefault((text, codes, code), {"cells": [], "names": {}})
        g["cells"].append((sheet, where))
        m = re.match(r"[A-Z]+(\d+)", where)
        if m and (name := _row_names(wb[sheet], int(m.group(1)), heads)):
            g["names"][name] = None
    ws = wb.create_sheet(SHEET)
    ws.cell(1, 1, "Excel 不接受部分控制字元，寫入時已移除；其餘文字沒有更動。網頁、PDF、JSON 仍是原始文字。"
                  "追蹤 Key 內的這類字元改寫成 <U+XXXX>。核對碼是工具再次存檔時用來確認那一格沒有被改寫。").font = Font(name="Arial", size=9)
    ws.cell(2, 1, f"共 {len(groups)} 種文字，{len(found)} 處").font = Font(name="Arial", size=9)
    for j, (h, w) in enumerate((("文字（移除後）", 44), ("移除的字元碼位", 24), ("處數", 8), ("出現位置", 60), ("位號 / Net", 40),
                                ("內容核對碼", 16)), 1):
        c = ws.cell(3, j, h)
        c.font = Font(name="Arial", bold=True, size=10)
        ws.column_dimensions[c.column_letter].width = w
    i = 4
    for (text, codes, code), g in groups.items():
        names = list(g["names"])
        who = "、".join(names[:_NAMES]) + (f" 等 {len(names)} 項" if len(names) > _NAMES else "")
        chunks: list[str] = []
        for line in _places(g["cells"]):
            if chunks and len(chunks[-1]) + len(line) < _PLACES:
                chunks[-1] += "\n" + line
            else:
                chunks.append(line)
        for n, at in enumerate(chunks):
            for j, v in enumerate((text[:1000], codes, len(g["cells"]) if not n else None, at, who if not n else "", code), 1):
                c = ws.cell(i, j, v)
                if isinstance(v, str) and v.startswith("="):
                    c.data_type = "s"                           # a text that starts with '=' is no formula
                c.font = Font(name="Arial", size=9)
                c.alignment = Alignment(wrap_text=j in (1, 4, 5), vertical="top")
            i += 1
    if hasattr(wb, _LOG):
        delattr(wb, _LOG)
    return len(found)


def _cell_order(where: str) -> tuple:
    m = re.match(r"([A-Z]+)(\d+)", where)
    return (len(m.group(1)), m.group(1), int(m.group(2)), where) if m else (0, "", 0, where)


def save(wb, target) -> int:
    """Save wb to a path or a file object. The ONLY save of a workbook in the tool. Returns the number of cleaned places."""
    n = finish(wb)
    wb.save(target)
    return n
