"""「匯出 Excel」 of the BOM page (v0.5.0, spec 20.5 F29).    2026-12

freeze() runs in the page's own script run and packs everything the file needs into ONE bytes object: a deep copy nothing can change
any more. make(blob) runs in Streamlit's download thread, which has no session_state and must not read the database, the config or
the snapshot files: it only unpacks that object, so the file always equals the page the button was drawn on, also when the reader
has switched to another compare or another tab has changed the Rule pool since.

Always the whole compare, never the page's filter. No judgement here: every text comes from the snapshot or from lookup.view().

Cells: counts and row numbers are numbers, everything else is written as TEXT (type s + quotePrefix), so '=1+1' stays a text and a
company part number keeps its leading zeros. Columns marked FREE (texts copied from the BOM file) may hold what Excel refuses: a
control character becomes U+FFFD and a text over Excel's limits is cut, both counted in 摘要. Every other column is strict: content
that cannot be written stops the file (ExportRefused), it is never altered silently. A new column is strict until it is listed."""
from __future__ import annotations

import datetime as _dt
import io
import pickle
import re

from openpyxl import Workbook
from openpyxl.cell.cell import Cell
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter

from .. import __version__, lookup
from ..model import natkey
from . import xlsx_safe
from .xlsx_tracker import BODY, BORDER, FONT, HDR_FILL, HDR_FONT

MAX_CHARS, MAX_LINES = 32767, 253                          # Excel: UTF-16 units of one cell, line breaks of one cell
CUT, BAD_CHAR = "…（已截斷）", "�"
BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff￾￿]")     # what XML / Excel cannot hold
READ_ONLY = "本檔只供閱讀，回覆請在審查頁填，填在這裡不會匯回"
NO_ROW_NOTE = "沒有審查項次不等於沒有問題"
CROSS_LINE = "跨設計比對：依 RefDes 對照，不保證兩版是同一功能的零件"
PN_NOTE = "（僅供參考，不參與判定）"
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
STRICT, FREE, NUM = "strict", "free", "num"

PART_COLS = [("位號", 11, STRICT), ("類別", 13, STRICT), ("異常", 6, STRICT), ("結果", 22, STRICT), ("審查項次", 20, STRICT),
             ("A 版 MPN", 28, FREE), ("B 版 MPN", 28, FREE), ("A 值", 10, STRICT), ("B 值", 10, STRICT), ("A 尺寸", 8, STRICT), ("B 尺寸", 8, STRICT),
             ("A 耐壓", 8, STRICT), ("B 耐壓", 8, STRICT), ("來源矛盾", 40, STRICT), ("A 在 BOM", 9, STRICT), ("B 在 BOM", 9, STRICT),
             ("A 在 netlist", 11, STRICT), ("B 在 netlist", 11, STRICT), ("A BOM 列號", 11, NUM), ("B BOM 列號", 11, NUM),
             ("A 公司料號" + PN_NOTE, 20, STRICT), ("B 公司料號" + PN_NOTE, 20, STRICT)]
RAW_COLS = [("版別", 14, STRICT), ("位號", 11, STRICT), ("列號", 7, NUM), ("引擎採用", 9, STRICT), ("公司料號", 22, STRICT), ("描述", 40, FREE),
            ("廠商與 MPN 原字串", 44, FREE), ("替代料", 22, FREE), ("備註", 30, FREE), ("上件狀態", 10, STRICT), ("其他欄位", 60, FREE)]
NB_CAT = "零件歸類"                                         # P2-5 2026-12-15: 類別 on 全部零件 means 主動件／電阻…, this one 機構件／測試點…
NB_COLS = [("位號", 11, STRICT), ("圖面分類", 28, STRICT), (NB_CAT, 10, STRICT), ("A 版圖面標示", 34, FREE), ("B 版圖面標示", 34, FREE),
           ("A 版值", 22, FREE), ("B 版值", 22, FREE), ("其他異常", 9, STRICT), ("其他結果", 22, STRICT), ("審查項次", 20, STRICT)]
NB_SHEET = "兩版 BOM 都沒有"
ONE_LINE = {"其他欄位"}                                      # holds the RefDes list of the whole BOM line: wrapped it would fill the screen


class ExportRefused(Exception):
    """The file could not be written without changing a field that must not be changed. Nothing is handed out."""


def file_name(a_label: str, b_label: str, compared: str) -> str:
    """BOM對照_<A>_vs_<B>_比對<YYYYMMDD_HHMM>.xlsx, at most 120 characters before .xlsx."""
    when = re.sub(r"\D", "", compared or "")[:12]
    when = f"{when[:8]}_{when[8:]}" if len(when) == 12 else when
    a, b = (re.sub(r'[<>:"/\\|?*\x00-\x1f\ud800-\udfff]', "_", x) for x in (a_label or "A", b_label or "B"))
    room = 120 - len(f"BOM對照__vs__比對{when}")
    if len(a) + len(b) > room:
        na = min(len(a), max(room // 2, room - len(b)))
        a, b = a[:na], b[:room - na]
    return f"BOM對照_{a}_vs_{b}_比對{when}.xlsx"


def freeze(data: dict, view, settings: dict) -> bytes:
    """data = the snapshot lookup.look() has verified; view = lookup.view() of the same script run; settings = {"name", "revision",
    "unsaved", "hidden_rules": [{"rule", "name", "rows"}], "other_hidden": [(text, rows)], "gaps": [text]}."""
    parts = [{k: v for k, v in p.items() if not k.startswith("_")} for p in data["parts"]]
    body = {"parts": parts, **{k: data[k] for k in ("run_id", "compare", "generated", "cross_design", "sides", "bom")}, "stats": lookup.stats(data),
            "odd": sorted(view.odd), "items": {r: [(i.n, i.title, i.hidden) for i in its] for r, its in view.items.items()},
            "dup": {r: [(i.n, i.title, i.hidden) for i in its] for r, its in view.dup.items()}, "settings": settings, "version": __version__,
            "schema": data.get("schema")}
    return pickle.dumps(body, protocol=pickle.HIGHEST_PROTOCOL)


# ---------------------------------------------------------------- cells
def _units(s: str) -> int:
    return len(s) + sum(1 for c in s if c > "￿") if not s.isascii() else len(s)


def cut(text: str) -> str:
    """Within Excel's limits; a text that was cut ends with the mark and is within the limits with it."""
    over = False
    if text.count("\n") > MAX_LINES:
        text, over = "\n".join(text.split("\n")[:MAX_LINES + 1]), True
    if _units(text) + (len(CUT) if over else 0) > MAX_CHARS:
        room, n, used = MAX_CHARS - len(CUT), 0, 0
        for c in text:
            used += 2 if c > "￿" else 1
            if used > room:
                break
            n += 1
        text, over = text[:n], True
    return text + CUT if over else text


class _Out:
    """Makes the cells of one workbook; counts what had to be changed."""

    def __init__(self):
        self.wb = Workbook(write_only=True)
        self.bad = self.cut = 0
        self._st: dict[tuple, object] = {}

    def drop(self) -> None:
        """Nothing was saved: openpyxl's working files (Windows temp folder) go now, not only when the server ends."""
        for ws in self.wb.worksheets:
            try:
                ws.close()
                ws._writer.cleanup()
            except Exception:  # noqa: BLE001  (a sheet without a row yet has none)
                pass

    def style(self, ws, font, wrap: bool, fill=None, text: bool = True, border: bool = True):
        k = (id(font), wrap, id(fill), text, border)
        if k not in self._st:
            c = Cell(ws, 1, 1)
            c.font = font
            c.alignment = Alignment(wrap_text=wrap, vertical="top")
            if border:
                c.border = BORDER
            if fill is not None:
                c.fill = fill
            if text:
                c._style.quotePrefix = 1
            self._st[k] = c._style
        return self._st[k]

    def cell(self, ws, v, kind: str, style, where: str = "") -> Cell:
        c = Cell(ws, 1, 1)
        c._style = style
        if v is None or v == "":
            return c
        if kind == NUM:
            if isinstance(v, bool) or not isinstance(v, int):
                raise ExportRefused(f"{where}：不是數字")
            c._value, c.data_type = v, "n"
            return c
        v = str(v)
        if kind == FREE:
            if BAD.search(v):
                v = BAD.sub(BAD_CHAR, v)
                self.bad += 1
            w = cut(v)
            self.cut += w is not v and w != v
            v = w
        elif BAD.search(v) or _units(v) > MAX_CHARS or v.count("\n") > MAX_LINES:
            raise ExportRefused(f"{where}：內容 Excel 放不下或不能寫")
        c._value, c.data_type = v, "s"                       # never a formula, whatever it starts with
        return c


def _sheet(out: _Out, title: str, cols: list, freeze_at: str, rows) -> None:
    ws = out.wb.create_sheet(title)
    ws.freeze_panes = freeze_at
    for j, (_h, w, _k) in enumerate(cols, 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    head = out.style(ws, HDR_FONT, True, HDR_FILL)
    ws.append([out.cell(ws, h, STRICT, head) for h, _w, _k in cols])
    kinds = [(k, out.style(ws, BODY, h not in ONE_LINE, None, k != NUM), h) for h, _w, k in cols]
    n = 1
    for row in rows:
        ws.append([out.cell(ws, v, k, st, f"{title} {row[0]} {h}") for v, (k, st, h) in zip(row, kinds)])
        n += 1
    ws.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{n}"


def yn(x) -> str:
    return "是" if x else "否"


def item_no(n: int, hidden: str) -> str:
    return f"#{n}（設定隱藏）" if hidden else f"#{n}"


def _part_row(p: dict, d: dict, odd: set) -> list:
    r, act, sp = p["refdes"], not p["kind"], lookup.spec_of
    items = sorted([*d["items"].get(r, ()), *d["dup"].get(r, ())])
    return [r, lookup.KIND_ZH[p["kind"]], yn(r in odd), "、".join(lookup.TAG_ZH.get(t, t) for t in p["results"]),
            "、".join(item_no(n, h) for n, _t, h in items), *("\n".join(lookup.mpns(p, s)) for s in "AB"),
            *(("" if act else sp(p, s, f)) for f in ("value", "size", "rating") for s in "AB"),
            "\n".join(lookup.conflict_text(p, {"A": "A", "B": "B"})), *(yn(p["in_bom"][s]) for s in "AB"),
            *(yn(p["in_netlist"][s]) for s in "AB"), *(p["side"][s]["row"] for s in "AB"), *(p["company_pn"][s] for s in "AB")]


def _nb_rows(d: dict, odd: set):
    """The sheet 兩版 BOM 都沒有: the same rows and texts as that page (lookup.no_bom_rows), every part in neither BOM."""
    for x in lookup.no_bom_rows(d["parts"], d["sides"], odd):
        r = x["refdes"]
        items = sorted([*d["items"].get(r, ()), *d["dup"].get(r, ())])
        yield [r, lookup.cls_text(x), lookup.CAT_ZH[x["cat"]], *(lookup.mark_text(x["marks"][s]) for s in "AB"), *(x["value"][s] for s in "AB"),
               "有" if x["odd"] else "無", "、".join(lookup.TAG_ZH.get(t, t) for t in x["other"]), "、".join(item_no(n, h) for n, _t, h in items)]


NB_OLD = "這次比對是舊版本存的查料資料，沒有線路圖標示，這張表省略；請重跑比對"


def nb_ok(d: dict) -> bool:
    """The frozen data carries the drawing reading of format 3 (lookup.look() lets nothing older through; this keeps an old copy from
    breaking the export all the same)."""
    return d.get("schema") == lookup.FORMAT and all("dnp" in d["sides"][s] for s in "AB")


def _raw_rows(d: dict):
    for p in d["parts"]:
        for s in "AB":
            x = p["side"][s]
            for r in lookup.raw_rows(d, p, s):
                yield [f'{s}（{d["sides"][s]["label"]}）', p["refdes"], r["row"], yn(r["used"]), r["pn"], r["desc"], r["maker"], r["alt"], r["remark"],
                       {True: "上件", False: "不上件"}.get(x["stuffed"], ""), "；".join(f"{h}＝{v}" for h, v in r["other"])]


def _summary(out: _Out, ws, d: dict) -> None:
    st, se, sides = d["stats"], d["settings"], d["sides"]
    bold, big = Font(name=FONT, size=10, bold=True), Font(name=FONT, size=14, bold=True)
    name, text, num, sec, top = (out.style(ws, f, w, fl, t, b) for f, w, fl, t, b in (
        (BODY, True, None, True, True), (BODY, True, None, True, True), (BODY, False, None, False, True), (bold, False, None, True, False),
        (big, False, None, True, False)))

    def line(k, v="", kind=STRICT):
        ws.append([out.cell(ws, k, STRICT, name, "摘要"), out.cell(ws, v, kind, num if kind == NUM else text, f"摘要 {k}")])

    def head(t, s=sec):
        ws.append([])
        ws.append([out.cell(ws, t, STRICT, s, "摘要")])

    ws.append([out.cell(ws, "BOM 對照", STRICT, top)])
    ws.append([out.cell(ws, READ_ONLY, STRICT, sec)])
    head("比對結果")
    line("比對名稱", d["compare"])
    for s in "AB":
        line(f"{s} 版", sides[s]["label"])
        line(f"{s} 版 BOM 檔名", sides[s]["bom_file"] or "（沒有 BOM）")
    line("比對時間", d["generated"])
    line("匯出時間", f"{_dt.datetime.now():%Y-%m-%d %H:%M:%S}")
    line("AutoCheck 版本", d["version"])
    line("比對識別碼（run id）", d["run_id"])
    if d["cross_design"]:
        line("跨設計", CROSS_LINE)
    for k, v in (("全部（顆）", st["all"]), ("兩份 BOM 都有", st["both"]), ("只在 A 版 BOM", st["ONLY_A"]), ("只在 B 版 BOM", st["ONLY_B"]),
                 ("兩版 BOM 都沒有", st["NO_BOM"]), ("異常（顆）", len(d["odd"])), ("主動件與其他（顆）", st["active"]), ("被動件 R／L／C（顆）", st["passive"])):
        line(k, v, NUM)
    if not nb_ok(d):                                          # P1-4: data stored before format 3 has no drawing reading
        head(NB_SHEET)
        line(f"「{NB_SHEET}」表", NB_OLD)
    else:
        nb = lookup.no_bom_counts(lookup.no_bom_rows(d["parts"], sides, set(d["odd"])))
        head(f"{NB_SHEET}（顆；五類不重複，加總＝{nb['all']}）")
        for c in lookup.NB_ORDER:
            line(lookup.NB_ZH[c], nb[c], NUM)
            if c == "one_side":
                line(f"　其中{lookup.M_OPEN}", nb["open"], NUM)
        line("其中也屬於異常零件（另計，不相加）", nb["odd"], NUM)
        line(f"其中圖面標上件（{lookup.M_INSTALL}；另計，不相加）", nb["install"], NUM)
        for s in "AB":
            line(f"{s} 版圖面標示依據", f"{lookup.dnp_line(sides[s].get('dnp') or {})}；"
                                   + (f"上件組合 {sides[s]['sku']}；" if sides[s].get("sku") else "")
                                   + ("有線路圖 DSN" if sides[s].get("dsn_given") else "沒有線路圖 DSN") + "（比對當時的設定與引擎的讀法）")
    head("各結果標籤（顆；一顆可以有多個標籤，不相加）")
    for t, zh in lookup.TAG_ZH.items():
        if st["tags"].get(t):
            line(zh, st["tags"][t], NUM)
    head("目前審查顯示設定（匯出當時畫面上的 Rule pool 設定，不影響上面的比對結果）")
    line("設定組", se["name"])
    line("設定版本", se["revision"])
    line("注意", NO_ROW_NOTE)
    if not se["hidden_rules"]:
        line("隱藏的規則", "（沒有）")
    for x in se["hidden_rules"]:
        line(f'隱藏的規則：{x["name"]}（{x["rule"]}）', f'這次比對有 {x["rows"]} 筆審查項次因此不列出')
    for t, n in se["other_hidden"]:
        line(t, f"這次比對有 {n} 筆審查項次因此不列出")
    for g in se["gaps"]:
        line("涵蓋缺口", g)
    head("工作表與儲存格")
    line("異常零件", "「全部零件」中異常＝是的列：結果不是「規格相同」或「MPN 相同」，或有一條沒有被設定隱藏的審查項次。"
         f"只是兩版 BOM 都沒有的零件不算異常，要看請到「{NB_SHEET}」表")
    line("全部零件", "這次比對的全部零件，不受畫面的分頁、篩選與搜尋影響")
    line(f"「{NB_SHEET}」表", NB_OLD if not nb_ok(d) else "線路圖上有、兩版 BOM 都沒有的全部零件，跟網頁「兩版 BOM 都沒有」同一套分類與文字。圖面標示取自線路圖原始屬性，僅供核對；"
         "依 BOM 是否列入零件收錄，不代表已確認零件不上件")
    line("BOM 原文", "每個位號關聯的全部 BOM 原始列，含引擎沒有採用的列；一個位號配一個原始列為一列，不合併。廠商列、替代料列跟著主料列出")
    line("MPN 後面的（線路圖）", "只在線路圖符號上看到、BOM 沒有列的名稱")
    line("不能寫入的控制字元換成 U+FFFD（格）", out.bad, NUM)
    line("超過 Excel 上限而截短（格）", out.cut, NUM)


def make(blob: bytes) -> bytes:
    """The workbook. Only reads blob."""
    d = pickle.loads(blob)                                    # written by freeze() in this very process
    d["parts"].sort(key=lambda p: natkey(p["refdes"]))
    out = _Out()
    try:
        return _write(out, d)
    except BaseException:
        out.drop()
        raise


def _write(out: _Out, d: dict) -> bytes:
    odd = set(d["odd"])
    top = out.wb.create_sheet("摘要")                         # first sheet; its rows are written last, when the cell counts are known
    top.column_dimensions["A"].width, top.column_dimensions["B"].width = 42, 90
    rows = [_part_row(p, d, odd) for p in d["parts"]]
    _sheet(out, "異常零件", PART_COLS, "B2", (r for r in rows if r[2] == "是"))
    _sheet(out, "全部零件", PART_COLS, "B2", rows)
    if nb_ok(d):
        _sheet(out, NB_SHEET, NB_COLS, "B2", _nb_rows(d, odd))
    _sheet(out, "BOM 原文", RAW_COLS, "C2", _raw_rows(d))
    _summary(out, top, d)
    buf = io.BytesIO()
    xlsx_safe.save(out.wb, buf)
    return buf.getvalue()
