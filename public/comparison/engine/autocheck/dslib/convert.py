"""Excel master <-> JSON, lossless (design v0.2 §1, DR15).

JSON layout:
  {"format": "autocheck-datasheet-lib", "format_version": 1,
   "notes": ["說明 line", ...],
   "sheets": [{"name": "PART", "columns": [...header as written...], "rows": [{"part_id": "P0001", ...}, ...]}, ...]}
Every value is a string; an empty cell is "". Column order and sheet order are kept, unknown columns / sheets too,
so Excel -> JSON -> Excel -> JSON gives the same JSON. Trailing empty rows are dropped, empty rows between data rows
are kept as {} (a row an RD left blank on purpose stays where it was).
A cell that is not text in Excel (a number typed into a general cell) is read as text and reported: 0x50 or pin A1
must never be turned into a number by Excel.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

from .schema import ENUMS, FORMAT, FORMAT_VERSION, NOTES_SHEET, SHEET_ORDER, SHEETS


def _cell_text(v) -> tuple[str, bool]:
    """(text, was_text). Numbers / dates typed into a non-text cell come back as text plus a warning."""
    if v is None:
        return "", True
    if isinstance(v, str):
        return v, True
    if isinstance(v, bool):
        return ("TRUE" if v else "FALSE"), False
    if isinstance(v, int):
        return str(v), False
    if isinstance(v, float):
        return (str(int(v)) if v.is_integer() else format(v, ".15g")), False
    if isinstance(v, (dt.datetime, dt.date)):
        return (v.date() if isinstance(v, dt.datetime) and not (v.hour or v.minute or v.second) else v).isoformat(), False
    return str(v), False


def read_xlsx(path: str | Path) -> tuple[dict, list[str]]:
    """Excel file -> (JSON document, warnings)."""
    import openpyxl
    wb = openpyxl.load_workbook(path)            # not data_only: a formula has no cached value until Excel saved it
    warns: list[str] = []
    doc = {"format": FORMAT, "format_version": FORMAT_VERSION, "notes": [], "sheets": []}
    for ws in wb.worksheets:
        rows = []
        for r in ws.iter_rows(values_only=False):
            vals = []
            for c in r:
                t, ok = _cell_text(c.value)
                if c.data_type == "f":
                    warns.append(f"{ws.title}!{c.coordinate}: 是公式，讀成公式原文 {str(c.value)[:40]!r}，請貼成值")
                    t = str(getattr(c.value, "text", c.value) or "")
                elif not ok:
                    warns.append(f"{ws.title}!{c.coordinate}: 不是文字格子（讀成 {t!r}），請把欄位設成文字")
                vals.append(t)
            while vals and vals[-1] == "":
                vals.pop()
            rows.append(vals)
        while rows and not rows[-1]:
            rows.pop()
        if ws.title == NOTES_SHEET:
            doc["notes"] = [" ".join(x for x in r if x) for r in rows]
            continue
        if not rows:
            doc["sheets"].append({"name": ws.title, "columns": [], "rows": []})
            continue
        cols = rows[0]
        for i, c in enumerate(cols):
            if c == "":
                cols[i] = f"_col{i + 1}"
        dup = {c for c in cols if cols.count(c) > 1}
        if dup:
            raise ValueError(f"{ws.title}: 欄名重複 {sorted(dup)}，讀進來會掉一欄，請先改欄名")
        out = []
        for r in rows[1:]:
            if len(r) > len(cols):
                raise ValueError(f"{ws.title}: 有一列資料超出欄名範圍（{len(r)} 欄 > {len(cols)}），請補欄名或清掉多的格子")
            out.append({c: (r[i] if i < len(r) else "") for i, c in enumerate(cols) if i < len(r) and r[i] != ""})
        doc["sheets"].append({"name": ws.title, "columns": cols, "rows": out})
    return doc, warns


def write_xlsx(doc: dict, path: str | Path) -> None:
    """JSON document -> Excel file: text cells, drop-down lists for the controlled columns, notes sheet first."""
    import openpyxl
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.datavalidation import DataValidation

    # first: importing it guards every cell written below against control characters, and it is the one place a workbook
    # is saved (tests/test_xlsx_safe.py)
    from ..report.xlsx_safe import save

    def put(cell, text) -> None:
        cell.value = text
        cell.number_format = "@"
        if isinstance(text, str) and text.startswith("="):
            cell.data_type = "s"                 # quoted datasheet text, not a formula

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    ws = wb.create_sheet(NOTES_SHEET)
    for i, line in enumerate(doc.get("notes") or [], 1):
        put(ws.cell(row=i, column=1), line)
    ws.column_dimensions["A"].width = 120
    for sh in doc.get("sheets") or []:
        ws = wb.create_sheet(sh["name"])
        cols = list(sh.get("columns") or [])
        for j, c in enumerate(cols, 1):
            cell = ws.cell(row=1, column=j, value=None if c.startswith("_col") else c)
            cell.font = Font(bold=True)
            cell.number_format = "@"
        n = len(sh.get("rows") or [])
        for i, row in enumerate(sh.get("rows") or [], 2):
            for j, c in enumerate(cols, 1):
                v = row.get(c, "")
                put(ws.cell(row=i, column=j), v if v != "" else None)
        last = max(n + 1, 500)
        for j, c in enumerate(cols, 1):
            L = get_column_letter(j)
            ws.column_dimensions[L].width = max(10, min(40, len(c) * 2 + 2))
            for r in range(n + 2, last + 1):          # empty rows stay text formatted for the next entry
                ws.cell(row=r, column=j).number_format = "@"
            vals = ENUMS.get(c)
            if vals and sh["name"] in SHEETS:
                dv = DataValidation(type="list", formula1='"' + ",".join(vals) + '"', allow_blank=True)
                dv.add(f"{L}2:{L}5000")
                ws.add_data_validation(dv)
        if sh["name"] == "PARAM" and "param_id" in cols:
            L = get_column_letter(cols.index("param_id") + 1)
            dv = DataValidation(type="list", formula1="=DICT!$A$2:$A$200", allow_blank=True)
            dv.add(f"{L}2:{L}5000")
            ws.add_data_validation(dv)
    p = Path(path)
    tmp = p.with_name(p.name + ".tmp")
    save(wb, tmp)
    tmp.replace(p)


def read_json(path: str | Path) -> dict:
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    return normalize(doc)


def write_json(doc: dict, path: str | Path) -> None:
    p = Path(path)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(p)


def normalize(doc: dict) -> dict:
    """Any JSON (AI output included) -> the canonical shape: strings only, every row key in `columns`."""
    out = {"format": FORMAT, "format_version": int(doc.get("format_version") or FORMAT_VERSION),
           "notes": [str(x) for x in (doc.get("notes") or [])], "sheets": []}
    for sh in doc.get("sheets") or []:
        cols = [str(c) for c in (sh.get("columns") or [])]
        rows = []
        for r in sh.get("rows") or []:
            row = {}
            for k, v in (r or {}).items():
                k = str(k)
                if k not in cols:
                    cols.append(k)
                t = _cell_text(v)[0]
                if t != "":
                    row[k] = t
            rows.append(row)
        out["sheets"].append({"name": str(sh.get("name", "")), "columns": cols, "rows": rows})
    return out


def sheet(doc: dict, name: str) -> list[dict]:
    for sh in doc.get("sheets") or []:
        if sh["name"] == name:
            return sh["rows"]
    return []


def empty_doc(notes: list[str] | None = None) -> dict:
    """A document with every schema sheet and no rows (the 'blank library')."""
    return {"format": FORMAT, "format_version": FORMAT_VERSION, "notes": list(notes or []),
            "sheets": [{"name": n, "columns": list(SHEETS[n]["cols"]), "rows": []} for n in SHEET_ORDER
                       if n != NOTES_SHEET]}


# template v0.2 wording that phase 1 changed (owner 12-22: the receiver VIL is collected now)
_TEXT_V02 = (
    ("DICT", "VIL", "吃它的規則", "IO 相容(第二期)", "A2 上拉太強（接收端）"),
    ("DICT", "VIL", "必填類別", "第二期", "接在開汲線上的輸入腳"),
    ("CONSUMER", "PARAM.VOL+IOL+VCC 同列", "檢查目標/選列規則", "同列完整組合，取最保守；不明則不採用",
     "同列完整組合；驅動端電源下限選列，VOL max 對每個接收端的 VIL"),
    ("CONSUMER", "PARAM.VOL+IOL+VCC 同列", "支援條件", "VCC 條件與實際上拉電壓對得上",
     "驅動端、所有接收端、替代料、上拉都已簽核且確定"),
    ("CONSUMER", "PARAM.VOL+IOL+VCC 同列", "不支援時行為", "用全域 0.4V/3mA，並標條件不明", "保留全域 0.4V/3mA 的警報，並標條件不明"),
)


_WEAK = "上拉太弱（下一期）"
_TEXT_V02 += (
    ("DICT", "VIH", "吃它的規則", "IO 相容(第二期)", _WEAK),
    ("DICT", "VIH", "必填類別", "第二期", "接在開汲線上的輸入腳"),
    ("DICT", "RPU_INTERNAL", "吃它的規則", "選填", _WEAK),
    ("DICT", "RPU_INTERNAL", "必填類別", "—", "有內建上拉的腳"),
    ("DICT", "RPD_INTERNAL", "吃它的規則", "選填", _WEAK),
    ("DICT", "RPD_INTERNAL", "必填類別", "—", "有內建下拉的腳"),
)
# parameters the template does not have (owner 12-22 10:47: collect them when the datasheet is imported)
_NEW_DICT = (
    ("II_MAX", "通電輸入漏電流", "µA", "接在開汲線上的輸入腳"),
    ("IOZ_MAX", "輸出關斷漏電流", "µA", "有 OD／三態輸出的腳"),
    ("CI", "每腳電容", "pF", "I2C 腳"),
)
_NEW_CONSUMER = {"Fact": "PARAM.VIH / II_MAX / IOZ_MAX / CI / RPU_INTERNAL / RPD_INTERNAL ＋ PIN.內建上下拉",
                 "目標 YAML 欄位": "part_params、part_pins.internal_pull（收錄）", "Rule ID": _WEAK,
                 "檢查目標/選列規則": "—", "支援條件": "—", "不支援時行為": "已收錄未生效"}
# free text of the template -> the menu; the old words are kept in the evidence column
_PULL_V02 = {"PD 內建（強）": "PD 固定"}


def _phase1_facts(doc: dict, notes: list[str]) -> None:
    rows = sheet(doc, "DICT")
    if rows:                                            # a blank library gets no DICT rows of its own
        have = {r.get("param_id") for r in rows}
        for pid, name, unit, who in _NEW_DICT:
            if pid not in have:
                rows.append({"param_id": pid, "中文名": name, "標準單位": unit, "吃它的規則": _WEAK, "必填類別": who, "dict版本": "1"})
                notes.append(f"DICT 加參數 {pid}（{name}）")
        cons = sheet(doc, "CONSUMER")
        if _NEW_CONSUMER["Fact"] not in {r.get("Fact") for r in cons}:
            cons.append(dict(_NEW_CONSUMER))
            notes.append("CONSUMER 加一列：上拉太弱要的資料，已收錄未生效")
    for r in sheet(doc, "PIN"):
        old = (r.get("內建上下拉") or "").strip()
        if old in _PULL_V02:
            r["內建上下拉"] = _PULL_V02[old]
            r["頁碼/證據"] = "；".join(x for x in (r.get("頁碼/證據"), f"內建上下拉原寫「{old}」") if x)
            notes.append(f"PIN {r.get('part_id')} 腳 {r.get('腳號')}：內建上下拉改用選單 {_PULL_V02[old]}")


def migrate(doc: dict) -> tuple[dict, list[str]]:
    """Template v0.2 -> phase-1 columns: add missing schema columns at their schema place; package_id of
    POWER_DOMAIN / STRAP rows is filled only when the part has exactly one package (else left empty = validator error)."""
    notes: list[str] = []
    pk: dict[str, list[str]] = {}
    for r in sheet(doc, "PACKAGE"):
        pk.setdefault(r.get("part_id", ""), []).append(r.get("package_id", ""))
    have = {sh["name"] for sh in doc["sheets"]}
    for n in SHEET_ORDER:
        if n != NOTES_SHEET and n not in have:
            doc["sheets"].append({"name": n, "columns": list(SHEETS[n]["cols"]), "rows": []})
            notes.append(f"加分頁 {n}")
    for sh, key, col, old, new in _TEXT_V02:
        for r in sheet(doc, sh):
            if r.get(SHEETS[sh]["cols"][0]) == key and r.get(col) == old:
                r[col] = new
                notes.append(f"{sh} {key}：{col} 更新成第一期做法")
    _phase1_facts(doc, notes)
    for sh in doc["sheets"]:
        spec = SHEETS.get(sh["name"])
        if not spec:
            continue
        missing = [c for c in spec["cols"] if c not in sh["columns"]]
        if not missing:
            continue
        extra = [c for c in sh["columns"] if c not in spec["cols"]]
        sh["columns"] = list(spec["cols"]) + extra
        notes.append(f"{sh['name']} 加欄 {', '.join(missing)}")
        if "package_id" in missing:
            for r in sh["rows"]:
                ps = pk.get(r.get("part_id", ""), [])
                if r and len(ps) == 1:
                    r["package_id"] = ps[0]
    return doc, notes
