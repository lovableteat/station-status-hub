"""Excel tracker: one row per tracking row (see tracking.py), RD fills disposition columns.

Sheets: 版本資訊 (inputs, legend, PDF base URL cell), 追蹤表, 統計 (formulas), 規則說明, 電容耐壓表, 待討論.
The PDF column is =HYPERLINK(base_url & "#nameddest=" & dest): base_url lives in ONE cell on 版本資訊,
so moving the PDF (laptop -> web site) means editing one cell, not regenerating the file.
"""
from __future__ import annotations

import re
from copy import copy
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

from .. import wording_zh
from . import xlsx_safe          # also makes every cell write drop the characters Excel refuses (read its docstring)
from ..rules_zh import DISPOSITIONS, LEVEL_ZH, RULES
from ..severity import RULEFILE
from ..tracking import TrackRow

CAT_ZH = {"DRC": "基礎 DRC", "CAPV": "電容耐壓", "CONN": "連線變更", "PART": "零件變更",
          "BOM": "BOM 變更", "BOMCHK": "BOM 一致性", "NAMING": "命名規則", "NETRULE": "線路規則",
          "I2C": "I2C map"}
FONT = "Arial"
_thin = Side(style="thin", color="BFBFBF")
BORDER = Border(left=_thin, right=_thin, top=_thin, bottom=_thin)
HDR_FILL = PatternFill("solid", fgColor="1F3864")
HDR_FONT = Font(name=FONT, bold=True, color="FFFFFF", size=10)
BODY = Font(name=FONT, size=9)
INPUT_FILL = PatternFill("solid", fgColor="FFF2CC")
SEV_FILL = {"ERROR": PatternFill("solid", fgColor="F8CBAD"), "WARN": PatternFill("solid", fgColor="FFE699"),
            "INFO": PatternFill("solid", fgColor="E2EFDA")}

# 2026-10-27 B-full: 父項 column after 狀態 (= #n of the root-cause row this row is a consequence of; blank = top level).
# Every column position below is derived from HEADERS by NAME (COL): never hard-code a column letter or number here,
# review.fill_replies reads the sheet's own header row so older workbooks stay correct.
HEADERS = ["項次", "追蹤 Key", "群組 ID", "類別", "規則", "嚴重度", "狀態", "父項", "頁", "頁名", "RefDes", "Pin", "Net",
           "說明 (工具)", "細節 (工具)", "關聯 ID", "PDF", "PDF 頁", "處置", "負責人", "預計版次", "備註", "填寫日期",
           "PDF 目的地"]
WIDTHS = [6, 30, 14, 10, 20, 9, 10, 7, 5, 22, 10, 12, 26, 48, 60, 22, 6, 7, 10, 10, 10, 30, 11, 30]
assert len(WIDTHS) == len(HEADERS)
COL = {h: i + 1 for i, h in enumerate(HEADERS)}
INPUT_COLS = {COL[h] for h in ("處置", "負責人", "預計版次", "備註", "填寫日期")}
WRAP_COLS = {COL[h] for h in ("Net", "說明 (工具)", "細節 (工具)", "備註")}
WEAK_LINE = "其中標〔證據不足〕的列數"                    # sheet 統計: rows whose title says what is missing (stuffstate.why and others)
UP_LINE = "級別比回覆當時高，要重新確認（筆）"          # sheet 統計; which rows: the note on 嚴重度 (review.mark_raised)
HIDDEN_LINES = {"TP": ("tp_review", "TP 已隱藏（筆）"), "Coupon": ("coupon_review", "Coupon 已隱藏（筆）")}      # sheet 統計, each only while its switch is off
PARENT_PREFIX = "同根因 → #{n}："      # rendered in front of a child row's 說明 (Excel + web); TrackRow.title itself is untouched


def _letter(h: str) -> str:
    return get_column_letter(COL[h])
BASE_URL_CELL = "$B$5"      # on 版本資訊


def _hdr(ws, row, headers, widths=None):
    for i, h in enumerate(headers, 1):
        c = ws.cell(row, i, h)
        c.font = HDR_FONT; c.fill = HDR_FILL; c.border = BORDER
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        if widths:
            ws.column_dimensions[get_column_letter(i)].width = widths[i - 1]


def rulefile_lines(res) -> list[tuple[str, str, bool]]:
    """What 版本資訊 says about the rule file of a compare, for a reader who has nothing but the Excel (v0.6.0, design v1.5 section 5; QA
    2026-12-23 S-7): [(title, text, results are missing)]. [] = there was no rule file and nobody left one out: the sheet is what it was."""
    from ..rulefile import host, store
    from ..rulefile.engine import HIT, UNDET
    rf, f = getattr(res, "rulefile", None) or {}, (getattr(res, "rulefile", None) or {}).get("file") or {}
    why = "".join(map(str, (getattr(res, "compare_params", None) or {}).get("rulefile_lines") or []))      # another version, none usable, left out
    if not f:
        return [("規則檔", f"沒有規則檔的結果。{why}", True)] if why else []
    if not f.get("loaded"):
        return [("規則檔", f"{store.called(f)} 沒有跑成，沒有規則檔的結果，內建規則照常執行。{store.refusal(f)}。{why}", True)]
    cat, rules, total, did = {c["id"]: c for c in rf.get("catalog") or []}, rf.get("rules") or [], rf.get("total") or {}, rf.get("builtin") or {}

    def named(items: list[tuple[str, str]]) -> tuple[str, str]:
        """(「N 條（其中 ERROR k 條）」, the rules with their name, level and what goes with them, ERROR first)."""
        items = sorted(((cat.get(r) or {"severity": "等級不明"}, r, more) for r, more in items), key=lambda x: x[0]["severity"] != "ERROR")
        return f"{len(items)} 條{store.errors_of([c for c, _, _ in items])}", "、".join(
            f"{r} {c.get('name') or ''}（{c['severity']}，{more}）" for c, r, more in items[:20]) + (f" 等 {len(items)} 條" if len(items) > 20 else "")
    lost, simple = sum(r.get("row") in ("1", "2", "3") for r in rules), sum(r.get("run") == "fallback" for r in rules)
    low, gone = (sum(len(e.get(k) or []) for e in did.get(what) or []) for what, k in (("exceptions", "covered"), ("replaces", "superseded")))
    out = [("規則檔", f"{f['version']}（sha256 {f['sha256'][:8]}，引擎 v{f['engine']}，字典 v{f['dict']}）：檔內 {f['rules']} 條規則，這次執行 {len(rules)} 條"
            + (f"，其中 {simple} 條用簡化版" if simple else "") + (f"，{lost} 條找不到對象" if lost else "")
            + f"；抓到 {total.get(HIT, 0)} 筆、無法判定 {total.get(UNDET, 0)} 筆" + (f"；例外把內建規則的 {low} 筆降為 INFO" if low else "")
            + (f"；取代了內建規則的 {gone} 筆舊結果，不在追蹤表" if gone else "") + f"。{why}", bool(why))]
    if tune := did.get("tune"):         # coordinator 2026-12-24: which words went is said here too, the reader of the Excel has no first page
        out.append(("規則檔的微調", "".join(host.tune_lines(tune)), any(t["removed"] for t in tune)))
    quiet = {**{r: f"執行失敗：{e}" for r, e in (rf.get("failed") or {}).items()}, **dict.fromkeys(rf.get("not_run") or [], "需要較新的引擎")}
    if quiet:
        n, said = named(list(quiet.items()))
        out.append(("規則檔沒有跑的規則", f"{n}，它們抓得到的問題這裡沒有：{said}。", True))
    pool = (getattr(res, "coverage", None) or {}).get("RULE_POOL") or {}
    if off := [(h["rule"], f"{h['findings']} 筆") for h in pool.get("hidden_usr") or [] if h["rule"] in cat and h["rule"] not in quiet]:
        n, said = named(off)
        out.append(("設定組關掉的規則檔規則", f"比對當時的設定組「{pool['profile']['name']}」關掉 {n}，規則照常執行，結果不在追蹤表：{said}。", "ERROR" in n))
    return out


def rulefile_rule_rows(rf: dict | None, off=()) -> list[list]:
    """The rows of sheet 規則說明 for the rules of a rule file (v0.6.0): [規則, 類別, 追蹤粒度, 中文名稱, 為什麼 / 怎麼查], one per
    rule of the file whether it ran or not. 本次筆數 (added by the caller) counts the 追蹤表, that is the caught results; the other
    states are written out in the text because they are not rows of that sheet. off = the rules the profile of this compare turned off."""
    if not (rf or {}).get("catalog"):
        return []
    ver = (rf.get("file") or {}).get("version", "")
    ran = {r["id"]: r for r in rf.get("rules") or []}
    out = []
    for c in rf["catalog"]:
        r = ran.get(c["id"])
        if c["id"] in (rf.get("failed") or {}):
            how = f"這次執行失敗（{rf['failed'][c['id']]}），沒有結果"
        elif r is None:
            how = "這次沒有執行（需要較新的引擎，原因見報告首頁）"
        else:
            n = r.get("counts") or {}
            how = ("這次用簡化版執行" if r.get("run") == "fallback" else "這次有執行") + "：" + (
                r["summary"] if r.get("row") in ("0a", "0b", "1", "2", "3", "4") and r.get("summary") else
                "、".join(f"{k} {v} 筆" for k, v in n.items()) or "沒有任何結果")
        text = (c["help"] + "\n" if c["help"] else "") + f"［規則檔 {ver}，等級 {c['severity']}；{how}。" + (
            f"取代內建規則 {'、'.join(c['replaces'])}。" if c["replaces"] else "") + (
            "比對當時的設定組把這條關掉，結果不在這份 Excel。］" if c["id"] in off else "無法判定的結果在「無法判定」頁。］")
        out.append([c["id"], "經驗規則（規則檔）" + (f"／{c['group']}" if c["group"] else ""), "逐筆結果", c["name"], text])
    return out


def write_tracker(res, rows: list[TrackRow], out: Path, base_url: str = "", pdf_name: str = "",
                  sidecar: dict | None = None, questions: list[tuple[str, str]] | None = None,
                  replies: dict[str, dict] | None = None, raised: dict[str, tuple[str, str]] | None = None,
                  earlier: dict[str, str] | None = None) -> Path:
    """replies: tracking key -> {處置, 負責人, 預計版次, 備註, 填寫日期} already given on the web page. raised: review.raised().
    earlier: review.earlier_of(), the earlier replies of the rule-file rows (v0.6.0; sheet 無法判定)."""
    meta_a, meta_b = res.a, res.b
    pdf_pages = {k: v.get("pdf_page") for k, v in (sidecar or {}).get("rows", {}).items()}
    box_bad = {k for k, v in (sidecar or {}).get("rows", {}).items() if v.get("box_check") == "mismatch"}
    wb = Workbook()

    # ---- 版本資訊 ----
    ws = wb.active; ws.title = "版本資訊"
    ws.column_dimensions["A"].width = 26; ws.column_dimensions["B"].width = 100

    def kv(r, k, v, fill=None):
        ws.cell(r, 1, k).font = Font(name=FONT, bold=True, size=10)
        c = ws.cell(r, 2, v); c.font = Font(name=FONT, size=10); c.alignment = Alignment(wrap_text=True, vertical="top")
        if fill:
            c.fill = fill
    ws.cell(1, 1, f"AutoCheck 追蹤表  {meta_a.label} -> {meta_b.label}").font = Font(name=FONT, bold=True, size=14)
    kv(2, "產生時間", res.generated)
    kv(3, "工具 / 規則版本", f"tool {res.tool_version} | rules {res.cfg.get('rules_version')} | config {res.cfg.get('_hash')}"
       + (f" | datasheet 庫 {res.cfg['_dslib'].get('lib_version')}" if res.cfg.get("_dslib") else "")
       + (f"（{res.ds_use}）" if getattr(res, "ds_use", "") else ""))
    kv(4, "標註 PDF 檔名", pdf_name or "(本次未產生標註 PDF)")
    kv(5, "PDF base URL (可改)", base_url, INPUT_FILL)
    ws.cell(5, 2).comment = Comment("追蹤表 PDF 欄的連結 = 這格 + #nameddest=目的地。搬到網站後只改這格。", "AutoCheck")
    _dgs = getattr(res, "downgrade", None) or {}
    if _dgs:                    # owner 2026-12-11: every output file says which TP / Coupon / Power state it was written with
        from ..downgrade import state_line
        kv(6, "審核開關", state_line(_dgs.get("tp_review", True), _dgs.get("coupon_review", True), _dgs.get("run_id", ""),
                                 res.generated, _dgs.get("power"), hidden=_dgs.get("rows")))
    r = 7
    for d in (meta_a, meta_b):
        for s in d.sources:
            kv(r, f"{d.label} {s.role}", f"{Path(s.path).name}  |  SHA-256 {s.sha256[:12]}  |  {s.stamp}"); r += 1
    g0 = getattr(res, "bom_check", None) or {}
    for side, d in (("A", meta_a), ("B", meta_b)):      # G0 BOM / netlist consistency, both sides (owner 2026-10-22)
        line = _g0_line((g0.get(side) or {}).get("stats"), d.bom is not None)
        if line:
            bad = ((g0.get(side) or {}).get("stats") or {}).get("strong")
            kv(r, f"{d.label} BOM vs netlist", line, PatternFill("solid", fgColor="FCE4D6") if bad else None); r += 1
    for k, v, lost in rulefile_lines(res):              # v0.6.0: no row for a compare that has nothing to do with a rule file
        kv(r, k, v, PatternFill("solid", fgColor="FCE4D6") if lost else None); r += 1
    r += 1
    ws.cell(r, 1, "填寫說明").font = Font(name=FONT, bold=True, size=12); r += 1
    for k, v in [
        ("黃底欄位", "RD 填寫：處置、負責人、預計版次、備註、填寫日期。其他欄位由工具產生，不要改。"),
        ("處置選項", "修改 = 真 bug，下版改；刻意設計 = 現況正確，下版重跑自動標「已確認」；誤報 = 工具規則要調；待討論；N/A = 不適用。"),
        ("追蹤 Key", "工具回讀 waiver 的唯一鍵 = 規則 | RefDes (或 pin / 具名 net)。不含自動命名 net 與群組 ID，改版重匯 netlist 後仍穩定。"),
        ("項次 #", "與標註 PDF 上框框旁的 #n、索引頁的 # 相同。"),
        ("群組 ID", "PDF 報告中的 finding ID，同一根因的多顆零件共用；成員一變 ID 就變，只拿來對照報告，不能當追蹤鍵。"),
        ("PDF 欄", "點「PDF」跳到標註 PDF 的該筆位置 (需 base URL 正確且瀏覽器開啟)。「PDF 頁」是標註 PDF 的頁碼 (含索引頁)。"),
        ("狀態", "NEW 本版新增 / EXISTING 舊版已存在 / CHANGE 改版差異 (A->B)。"),
        ("父項", "同根因的根源列 #n (例：短路 NET_SHORTED 底下的 NET_SPLIT / PIN_MOVED / 單腳 net)。子項說明前加「同根因 → #n」，"
                "PDF 上不另外框 (嚴重度高於父項者與 PIN_ISOLATED 例外)；處置各列獨立填，統計表進度不含子項。篩「父項 = 空白」只看根源列。"),
        ("嚴重度", "ERROR 疑似缺陷 / WARN 需審查 / INFO 備查 (預設可不處置)。"),
        ("〔Power 件〕", "只涉及電源區零件 (位號 PC、PR、PL、PU、PQ 等) 的列：一律列為 INFO，不需回覆，「原 ERROR / WARN」是工具原本判的嚴重度。"
                        "「BOM 有、線路圖沒有的位置號」例外，電源件也照原本的嚴重度。要全部照原本的嚴重度審查，到 Rule pool 打開 Power 料。"),
        ("說明開頭的標籤", "【請修改】證據充分，請改圖或說明例外；【請確認】工具無法判定，請 RD 確認後回覆；【備查】看過即可。"
                           "標籤是「要不要動作」，嚴重度是「影響多大」，兩者分開看。工具的原始英文訊息保留在 findings json。"),
    ]:
        kv(r, k, v); r += 1

    # ---- 追蹤表 ----
    wt = wb.create_sheet("追蹤表")
    _hdr(wt, 1, HEADERS, WIDTHS)
    wt.row_dimensions[1].height = 30
    wt.cell(1, COL["追蹤 Key"]).comment = Comment("waiver 回讀用的穩定鍵。", "AutoCheck")
    wt.cell(1, COL["處置"]).comment = Comment("下拉選單：" + " / ".join(DISPOSITIONS), "AutoCheck")
    rowno = {r.key: i for i, r in enumerate(rows, 1)}
    _wz = wording_zh.enabled(res.cfg)
    wt.cell(1, COL["父項"]).comment = Comment("同根因的根源列 #n；空白 = 最上層。子項不在 PDF 上另外框 (嚴重度高於父項者除外)。", "AutoCheck")
    # 2026-12-09 rule fix D04 4.4: rows the tool could not judge go to their own sheet (same 項次, same key) and are
    # left out of this sheet, so every 統計 formula excludes them. No such row = this sheet is unchanged.
    unknown = [(n, r) for n, r in enumerate(rows, 1) if getattr(r, "verdict", "")]
    i = 1
    for n, row in enumerate(rows, 1):
        if getattr(row, "verdict", ""):
            continue
        i += 1
        pn = rowno.get(row.parent) if getattr(row, "parent", "") else None
        # display wording only (owner 2026-12-03): row.title / row.detail stay untouched, see wording_zh.py
        zt, zd = wording_zh.render(row, tag=_wz[1]) if _wz[0] else (row.title, row.detail)
        title = (PARENT_PREFIX.format(n=pn) + zt) if pn else zt
        if getattr(row, "dg_reason", ""):        # power parts: 〔Power 件，原 WARN〕 in front (rows of the TP / Coupon switch are not here)
            from ..downgrade import prefix as _dg_prefix
            title = _dg_prefix(row.dg_reason, getattr(row, "tool_severity", "")) + title
        vals = [n, xlsx_safe.key_text(row.key), row.gid, row.category, row.rule, row.severity, row.status, f"#{pn}" if pn else "",
                row.page, row.page_title, ", ".join(row.refdes), ", ".join(row.pins), ", ".join(row.nets), title,
                zd, ", ".join(row.related), None, pdf_pages.get(row.key), "", "", "", "", "", row.dest]
        assert len(vals) == len(HEADERS)
        for j, v in enumerate(vals, 1):
            c = wt.cell(i, j, v); c.font = BODY; c.border = BORDER
            c.alignment = Alignment(wrap_text=(j in WRAP_COLS), vertical="top")
            if j in INPUT_COLS:
                c.fill = INPUT_FILL
        wt.cell(i, COL["嚴重度"]).fill = SEV_FILL.get(row.severity, SEV_FILL["INFO"])
        d = get_column_letter(COL["PDF 目的地"])
        c = wt.cell(i, COL["PDF"], f'=IF(OR(版本資訊!{BASE_URL_CELL}="",{d}{i}=""),"",'
                                  f'HYPERLINK(版本資訊!{BASE_URL_CELL}&"#nameddest="&{d}{i},"PDF"))')
        c.font = Font(name=FONT, size=9, color="0563C1", underline="single")
        if row.key in box_bad:          # annotate self-check failed: mark, never block
            pc = wt.cell(i, COL["PDF 頁"])
            pc.fill = PatternFill("solid", fgColor="FFC7CE")
            pc.comment = Comment("框位置自檢未通過：標註 PDF 上的框可能沒落在零件旁，請以頁碼人工找零件。", "AutoCheck")
    last = len(rows) - len(unknown) + 1
    dv = DataValidation(type="list", formula1='"' + ",".join(DISPOSITIONS) + '"', allow_blank=True)
    wt.add_data_validation(dv)
    dv.add(f"{get_column_letter(COL['處置'])}2:{get_column_letter(COL['處置'])}{max(last, 2000)}")
    wt.freeze_panes = f"{_letter('Pin')}2"          # frozen through RefDes: Pin is the first scrolling column (was "K2")
    wt.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}{max(last, 2)}"
    wt.column_dimensions[get_column_letter(COL["PDF 目的地"])].hidden = True
    if replies:
        from ..review import fill_replies
        fill_replies(wt, replies)

    # ---- 統計 ----
    wsum = wb.create_sheet("統計")
    wsum.column_dimensions["A"].width = 22
    for col in "BCDEFG":
        wsum.column_dimensions[col].width = 14
    _inp = (getattr(res, "coverage", {}) or {}).get("INPUT_NOTES") or {}
    top = 0
    for _b in _inp.get("boxes") or []:    # backup QA 2026-12-15: first rows, every number below depends on them
        top += 1
        c = wsum.cell(top, 1, f"{_b['title']}：{_b['text']}")
        c.font = Font(name=FONT, bold=True, size=10, color="C00000" if _b["level"] == "warning" else "1F4E79")
        c.alignment = Alignment(wrap_text=True, vertical="top"); c.fill = INPUT_FILL
        wsum.merge_cells(start_row=top, start_column=1, end_row=top, end_column=7); wsum.row_dimensions[top].height = 45
    top += bool(top)
    wsum.cell(top + 1, 1, "發現數 (追蹤表列數，群組已展開)").font = Font(name=FONT, bold=True, size=12)
    _hdr(wsum, top + 2, ["類別", "ERROR", "WARN", "INFO", "小計", "NEW (ERROR+WARN)"])
    lo, hi = 2, max(last, 2)
    def rng(h: str) -> str:
        return f"追蹤表!${_letter(h)}${lo}:${_letter(h)}${hi}"
    T, S, ST, P, PA = rng("類別"), rng("嚴重度"), rng("狀態"), rng("處置"), rng("父項")
    r = top + 3
    for cat, zh in CAT_ZH.items():
        wsum.cell(r, 1, f"{cat} {zh}")
        for j, sev in enumerate(("ERROR", "WARN", "INFO"), 2):
            wsum.cell(r, j, f'=COUNTIFS({T},"{cat}",{S},"{sev}")')
        wsum.cell(r, 5, f"=SUM(B{r}:D{r})")
        wsum.cell(r, 6, f'=COUNTIFS({T},"{cat}",{ST},"NEW",{S},"ERROR")+COUNTIFS({T},"{cat}",{ST},"NEW",{S},"WARN")')
        for j in range(1, 7):
            wsum.cell(r, j).border = BORDER; wsum.cell(r, j).font = BODY
        r += 1
    wsum.cell(r, 1, "合計").font = Font(name=FONT, bold=True, size=9); wsum.cell(r, 1).border = BORDER
    for j in range(2, 7):
        col = get_column_letter(j)
        c = wsum.cell(r, j, f"=SUM({col}{top + 3}:{col}{r - 1})"); c.font = Font(name=FONT, bold=True, size=9); c.border = BORDER
    r += 2
    wsum.cell(r, 1, "處置進度 (不含子項：父項欄非空白的列，同根因只算根源那一列)").font = Font(name=FONT, bold=True, size=12); r += 1
    _hdr(wsum, r, ["處置", "列數", "其中 ERROR", "其中 WARN"]); r += 1
    for disp in DISPOSITIONS + ["(未填)"]:
        q = '""' if disp == "(未填)" else f'"{disp}"'
        wsum.cell(r, 1, disp)
        wsum.cell(r, 2, f'=COUNTIFS({P},{q},{PA},"")')
        wsum.cell(r, 3, f'=COUNTIFS({S},"ERROR",{P},{q},{PA},"")')
        wsum.cell(r, 4, f'=COUNTIFS({S},"WARN",{P},{q},{PA},"")')
        for j in range(1, 5):
            wsum.cell(r, j).border = BORDER; wsum.cell(r, j).font = BODY
        r += 1
    wsum.cell(r, 1, "總列數").font = BODY; wsum.cell(r, 2, f"=COUNTA(追蹤表!$A${lo}:$A${hi})").font = BODY
    r += 1
    wsum.cell(r, 1, "其中子項列數").font = BODY; wsum.cell(r, 2, f'=COUNTIF({PA},"#*")').font = BODY
    if any("〔證據不足" in str(wt.cell(i, COL["說明 (工具)"]).value or "") for i in range(2, last + 1)):          # v0.5.5, proposal section 1
        r += 1
        wsum.cell(r, 1, WEAK_LINE).font = BODY; wsum.cell(r, 2, f'=COUNTIF({rng("說明 (工具)")},"*〔證據不足*")').font = BODY
    if raised:                                          # v0.5.5, proposal section 10
        r += 1
        wsum.cell(r, 1, UP_LINE).font = BODY; wsum.cell(r, 2).font = BODY
    for why, (opt, line) in HIDDEN_LINES.items():       # owner 2026-12-23: not listed, one line says how many
        if _dgs and not _dgs.get(opt, True):
            r += 1
            wsum.cell(r, 1, line).font = BODY; wsum.cell(r, 2, (_dgs.get("rows") or {}).get(why, 0)).font = BODY
    r = _input_block(wb, wsum, r, res, unknown, replies or {}, _wz, earlier or {})
    _notes = _inp.get("lines") or []
    if _notes:                            # v0.5.1 DC07
        r += 2
        wsum.cell(r, 1, "輸入辨識摘要 (比對當下)").font = Font(name=FONT, bold=True, size=12); r += 1
        for _ln in _notes:
            wsum.cell(r, 1, _ln).font = Font(name=FONT, size=9, bold=True, color="C00000") if _ln in (_inp.get("alerts") or []) else BODY
            wsum.cell(r, 1).alignment = Alignment(wrap_text=True, vertical="top")
            wsum.merge_cells(start_row=r, start_column=1, end_row=r, end_column=7)
            wsum.row_dimensions[r].height = 15 * (1 + len(_ln) // 45)
            r += 1
    cov = (getattr(res, "coverage", {}) or {}).get("DECOUPLE")
    if cov:   # C1 coverage (QA 2026-10-20): what the rule looked at, so 0 finding is not mistaken for 100 % checked
        r += 2
        wsum.cell(r, 1, f"規則覆蓋率 DECOUPLE ({meta_b.label})").font = Font(name=FONT, bold=True, size=12); r += 1
        _hdr(wsum, r, ["項目", "數量", "說明"]); r += 1
        for lab, key, note in (("檢查的電源 net 數", "supply_nets", "餵上件 IC 的電源 net (排除 ground / NC / 自動命名)"),
                               ("認到的 IC 電源腳數", "supply_pins", "pin 角色在 config netrules.decouple_roles 的上件 IC 腳"),
                               ("電源腳接自動命名 net (未檢查)", "supply_pins_unnamed_net", "net 沒取名 (Nxxxxx)，C1 跳過；見下列"),
                               ("上件 IC 數", "ics_built", "BOM 有的 U*"),
                               ("沒認到任何電源腳的上件 IC 數", "ics_no_supply_pin", "這些 IC 的 #14 沒檢查到，見下列")):
            wsum.cell(r, 1, lab); wsum.cell(r, 2, cov.get(key, 0)); wsum.cell(r, 3, note)
            for j in range(1, 4):
                wsum.cell(r, j).border = BORDER; wsum.cell(r, j).font = BODY
            r += 1
        for lab, key in (("未覆蓋 IC", "ics_no_supply_pin_list"), ("電源腳在自動命名 net", "supply_pins_unnamed_list")):
            lst = cov.get(key) or []
            if not lst:
                continue
            wsum.cell(r, 1, lab).font = BODY
            # 20 per row: one cell holds at most 32767 chars (QA #13)
            for i in range(0, len(lst), 20):
                wsum.cell(r, 2, ", ".join(lst[i:i + 20])).font = BODY
                wsum.cell(r, 2).alignment = Alignment(wrap_text=True, vertical="top")
                wsum.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
                r += 1
    cov = (getattr(res, "coverage", {}) or {}).get("FET")
    if cov:   # C3 FET_GATE_LEVEL coverage (QA 2026-10-21 L2): which FETs got a row, which were skipped
        r += 2
        wsum.cell(r, 1, f"規則覆蓋率 FET_GATE_LEVEL ({meta_b.label})").font = Font(name=FONT, bold=True, size=12); r += 1
        _hdr(wsum, r, ["項目", "數量", "說明"]); r += 1
        for lab, key, note in (("上件 Q* 零件數", "fets_built", "RefDes 前綴在 config netrules.fet_prefixes 的上件零件 (含 BJT)"),
                               ("列出的電晶體數", "transistors_listed", "每顆 FET (dual 每半顆) 一列 Vg / Vs / Vgs"),
                               ("沒拆出 gate / source 的零件數", "fets_skipped", "BJT、無後綴的 dual (G/S/D x2)、腳名不在 pin_roles：未列，見下列")):
            wsum.cell(r, 1, lab); wsum.cell(r, 2, cov.get(key, 0)); wsum.cell(r, 3, note)
            for j in range(1, 4):
                wsum.cell(r, j).border = BORDER; wsum.cell(r, j).font = BODY
            r += 1
        lst = cov.get("fets_skipped_list") or []
        if lst:
            wsum.cell(r, 1, "未列的零件").font = BODY
            for i in range(0, len(lst), 20):
                wsum.cell(r, 2, ", ".join(lst[i:i + 20])).font = BODY
                wsum.cell(r, 2).alignment = Alignment(wrap_text=True, vertical="top")
                wsum.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
                r += 1
    cov = (getattr(res, "coverage", {}) or {}).get("CTRL_PULL")
    if cov:   # 乙 CTRL_PULL (2026-12-02): how many control nodes were looked at and how they were classified
        r = ctrl_pull_stats_block(wsum, r + 2, meta_b.label, cov)

    # ---- 規則說明 ----
    wr = wb.create_sheet("規則說明")
    _hdr(wr, 1, ["規則", "類別", "追蹤粒度", "中文名稱", "為什麼 / 怎麼查", "本次筆數"], [24, 10, 10, 22, 90, 10])
    for i, (rule, (cat, level, zh, why)) in enumerate(RULES.items(), 2):
        for j, v in enumerate([rule, cat, LEVEL_ZH[level], zh, why, f'=COUNTIF({rng("規則")},A{i})'], 1):
            c = wr.cell(i, j, v); c.font = BODY; c.border = BORDER; c.alignment = Alignment(wrap_text=True, vertical="top")
    # v0.6.0 stage C: the rules of the rule file this compare was given, after the built-in ones. No rule file = no row here.
    off = {h["rule"] for h in ((getattr(res, "coverage", {}) or {}).get("RULE_POOL") or {}).get("hidden_usr") or []}
    for i, row in enumerate(rulefile_rule_rows(getattr(res, "rulefile", None), off), len(RULES) + 2):
        for j, v in enumerate([*row, f'=COUNTIF({rng("規則")},A{i})'], 1):
            c = wr.cell(i, j, v); c.font = BODY; c.border = BORDER; c.alignment = Alignment(wrap_text=True, vertical="top")

    # ---- 電容耐壓表 ----
    if res.cap_rows:
        wc = wb.create_sheet(f"電容耐壓表 ({meta_b.label})")
        fields = list(res.cap_rows[0])
        _hdr(wc, 1, fields, [13] * len(fields))
        for ri, row in enumerate(res.cap_rows, 2):
            for ci, k in enumerate(fields, 1):
                c = wc.cell(ri, ci, row.get(k)); c.font = BODY; c.border = BORDER
        wc.freeze_panes = "B2"; wc.auto_filter.ref = f"A1:{get_column_letter(len(fields))}{len(res.cap_rows) + 1}"

    # ---- 電壓來源表 (v0.5.4 design 2.5): every ground-word / weak net and every net the NI_ rule changed ----
    vrows = getattr(res, "volt_rows", None) or []
    if vrows:
        from ..checks.voltsrc import SOURCE_FIELDS
        heads = {"net": "net", "class": "類別", "candidate": "名稱候選值 V", "voltage": "採用值 V", "upper_bound": "上界",
                 "step": "步驟", "source": "來源 net", "path": "路徑", "unknown_reason": "不明原因",
                 "voltage_netlist_rules": "netlist 規則採用值（不同時才填）", "differs": "候選值與採用值"}
        wv = wb.create_sheet(f"電壓來源表 ({meta_b.label})"[:31])
        _hdr(wv, 1, [heads[k] for k in SOURCE_FIELDS], [28, 10, 10, 9, 6, 9, 26, 60, 26, 14, 18])
        for ri, row in enumerate(vrows, 2):
            for ci, k in enumerate(SOURCE_FIELDS, 1):
                c = wv.cell(ri, ci, row.get(k)); c.font = BODY; c.border = BORDER
                c.alignment = Alignment(vertical="top", wrap_text=k == "path")
        wv.freeze_panes = "B2"; wv.auto_filter.ref = f"A1:{get_column_letter(len(SOURCE_FIELDS))}{len(vrows) + 1}"

    # ---- BOM 一致性 (G0, 2026-10-22): every part whose BOM line and netlist disagree, A and B ----
    _g0_sheet(wb, [(meta_a.label, (g0.get("A") or {})), (meta_b.label, (g0.get("B") or {}))])

    # ---- Power tree (B1) ----
    pt = getattr(res, "power_tree", None) or {}
    # v0.5.4 (Codex r2 #27): a board with orphan rails only still gets the table sheet (member detail); the box
    # diagram stays as before (rows only)
    if pt.get("rows") or pt.get("orphans"):
        wp = wb.create_sheet(f"Power tree ({meta_b.label})")
        cols = [("level", "層級", 6), ("tree", "樹狀 (下游 rail)", 30), ("rail_in", "上游 rail", 22), ("v_in", "上游 V", 8),
                ("conv", "轉換元件", 9), ("mpn", "料號", 20), ("kind", "類型", 18), ("built", "上件", 6),
                ("v_out", "下游 V", 8), ("v_src", "V 來源", 9), ("en", "EN net", 26), ("pg", "PG net", 22), ("via", "經過 (電感 / FET)", 26),
                ("page", "頁", 5), ("out_members", "下游 rail 同組 net (經 0R / fuse / 串阻)", 60),
                ("v_in_pins", "轉換器輸入腳電壓", 34), ("rail_note", "下游 rail 備註", 26)]
        wp.cell(1, 1, "從 netlist pin 名稱自動串出的 power tree (B1)。請拿線路圖裡的 power tree 圖對照；"
                      "工具認不出來源的 rail 列在最下面。").font = Font(name=FONT, bold=True, size=10)
        _hdr(wp, 2, [c[1] for c in cols], [c[2] for c in cols])
        r = 3
        for row in pt["rows"]:
            for j, (k, _, _) in enumerate(cols, 1):
                c = wp.cell(r, j, row.get(k)); c.font = BODY; c.border = BORDER
                c.alignment = Alignment(vertical="top", wrap_text=k in ("out_members", "via", "en", "v_in_pins", "rail_note"))
                if row.get("built") == "DNP":
                    c.font = Font(name=FONT, size=9, color="808080")
            r += 1
        if pt.get("orphans"):
            r += 1
            wp.cell(r, 1, "有負載但工具認不出來源的 rail (含 converter 內部 net：工具判斷欄寫 internal net 的，方框圖預設不畫)").font = Font(name=FONT, bold=True, size=10); r += 1
            ocols = [("rail", "rail"), ("voltage", "V"), ("v_src", "V 來源"), ("loads", "負載 IC (電源腳)"), ("source", "工具判斷"),
                     ("members", "同組 net"), ("rail_note", "備註")]
            _hdr(wp, r, [c[1] for c in ocols]); r += 1
            for o in pt["orphans"]:
                for j, (k, _) in enumerate(ocols, 1):
                    c = wp.cell(r, j, o.get(k)); c.font = BODY; c.border = BORDER
                    c.alignment = Alignment(vertical="top", wrap_text=True)
                r += 1
        # v0.5.4 (design 2.6 iii): every rail member with its own voltage, source and upper-bound mark, not cut at 8
        mrows = [(rn, m) for rn, info in sorted((pt.get("rails") or {}).items()) for m in info.get("member_volts") or []]
        if mrows:
            r += 1
            wp.cell(r, 1, "成員電壓明細（每條 rail 的每個成員 net：採用電壓、來源、是否為經電阻追到的上界值）").font = Font(
                name=FONT, bold=True, size=10); r += 1
            _hdr(wp, r, ["rail", "成員 net", "V", "種類", "來源 / 路徑"]); r += 1
            kz = {"ind": "獨立來源", "eq": "等電位傳遞", "upper": "上界", "unknown": "不明"}
            for rn, m in mrows:
                for j, v in enumerate([rn, m["net"], m["v"], kz.get(m["kind"], m["kind"]), m["src"]], 1):
                    c = wp.cell(r, j, v); c.font = BODY; c.border = BORDER
                    c.alignment = Alignment(vertical="top", wrap_text=j == 5)
                r += 1
        wp.freeze_panes = "C3"

        # ---- Power tree 圖: the same data as boxes (owner request 2026-10-12) ----
        if pt.get("rows") and pt.get("edges") is not None:
            from .power_tree_diagram import layout, render_xlsx
            pt_a = getattr(res, "power_tree_a", None) or None
            diff = "edges" in (pt_a or {})
            # converter-internal nets hidden (owner 2026-10-13): listed in the converter box comment and in the
            # "Power tree" table sheet; the web page has the toggle
            boxes = layout(pt, pt_a, meta_a.label, meta_b.label, show_internal=False)
            pmap = (sidecar or {}).get("page_map", {})
            link = None
            if pmap:
                def link(page, text):
                    n = pmap.get(str(page))
                    if not n:
                        return None
                    t = text.replace('"', '""')
                    # same guard as the 追蹤表 PDF column: empty base URL cell -> plain text, no dead link
                    return (f'=IF(版本資訊!{BASE_URL_CELL}="","{t}",'
                            f'HYPERLINK(版本資訊!{BASE_URL_CELL}&"#page={n}","{t}"))')
            wg = wb.create_sheet(f"Power tree 圖 ({meta_b.label})"[:31])     # Excel sheet names: max 31 chars
            render_xlsx(wg, boxes, f"Power tree 方框圖 ({meta_b.label})" + (
                f"，顏色 = {meta_a.label} -> {meta_b.label} 變更" if diff else ""), link, meta_a.label, meta_b.label,
                diff=diff, banner=(pt.get("bom_check") or {}).get("banner", ""))

    # ---- I2C map (2026-10-12, test state) ----
    im = getattr(res, "i2c_map", None) or {}
    if im.get("buses"):
        from ..checks.i2c_map import table_rows
        wi = wb.create_sheet(f"I2C map ({meta_b.label})"[:31])
        wi.cell(1, 1, "從 netlist + BOM + config/i2c_devices.yaml 推出的 I2C map (測試狀態，規則全部 INFO)。strap 狀態："
                      "0 = GND、1 = 接到 rail、Z = 空接、SDA / SCL = 接自己的 SDA / SCL、X = 上下拉都上件、? = rail 電壓不明；"
                      "→ 後面是算出的 7-bit 位址，strap 電阻欄列每支位址腳實際上件 / DNP 的電阻。"
                      "方框圖：輸出資料夾 i2c_map_<版>.html / UI「I2C map」頁。").font = Font(name=FONT, bold=True, size=10)
        cols = [("bus", "bus", 18), ("speed", "速度 (標示)", 14), ("refdes", "RefDes", 8), ("symbol", "symbol 料號", 20),
                ("bom", "BOM 主料", 30), ("built", "上件", 6), ("addr7", "7-bit", 9), ("addr8", "8-bit W / R", 12),
                ("addr_line", "strap 狀態 → 位址", 30), ("strap", "strap 電阻 (上件)", 40),
                ("strap_dnp", "strap 電阻 (DNP)", 36), ("note", "位址備註", 16), ("lib", "I2C 庫", 24), ("series", "分支串接件", 26),
                ("sda", "SDA pin", 20), ("scl", "SCL pin", 16), ("scope", "位址空間", 16), ("page", "頁", 5),
                ("change", "變更", 40)]
        _hdr(wi, 2, [c[1] for c in cols], [c[2] for c in cols])
        r = 3
        for row in table_rows(im, meta_a.label):
            for j, (k, _, _) in enumerate(cols, 1):
                v = row.get(k)
                if k in ("strap", "strap_dnp") and v:
                    v = v.replace("; ", "\n")               # one address pin per line in the cell
                c = wi.cell(r, j, v); c.font = BODY; c.border = BORDER
                c.alignment = Alignment(vertical="top", wrap_text=k in ("addr_line", "strap", "strap_dnp", "series", "sda", "bom", "change"))
                if row.get("built") == "DNP":
                    c.font = Font(name=FONT, size=9, color="808080")
            r += 1
        if im.get("removed"):
            r += 1
            wi.cell(r, 1, f"{meta_a.label} 有、本版沒有的 I2C 裝置: {', '.join(im['removed'])}").font = Font(
                name=FONT, size=9, color="C00000")
        # pull-ups: own sheet (column widths of the device table do not fit it)
        wu = wb.create_sheet(f"I2C pull-up ({meta_b.label})"[:31])
        wu.cell(1, 1, "I2C pull-up，每條 segment (上件的 0R / 串阻連在一起的 nets) 每條線。同一條線上件超過一顆 = 紅底 "
                      "(I2C_PU_DUPLICATE)。DNP 不算。").font = Font(name=FONT, bold=True, size=10)
        _hdr(wu, 2, ["bus", "segment", "線", "上件 pull-up", "DNP pull-up", "連接器 (出板，net name 為主)", "裝置", "nets",
                     "上升時間預算 (I2C_RISE_BUDGET)"], [20, 24, 6, 34, 34, 34, 30, 60, 44])
        from ..checks.i2c_rise import by_segment, cell_text
        rise = by_segment(im.get("rise") or [])
        _rr = im.get("rise") or []
        if _rr:      # QA P2-W2: the lines that pass only by the SMBus figure the net name chose are counted on their own
            _n = sum(1 for x in _rr if x["judged"] and not x["fail"] and x.get("rem_i2c") is not None and x["rem_i2c"] < x["margin"])
            wu.cell(1, 9, f"上升時間預算：判了 {sum(1 for x in _rr if x['judged'])} 段，不過 {sum(1 for x in _rr if x['judged'] and x['fail'])} 段，"
                          f"靠 net 名用 SMBus 係數才過 {_n} 段（照 I2C 係數不過），不判 {sum(1 for x in _rr if not x['judged'])} 段。"
                    ).font = Font(name=FONT, bold=True, size=10)

        def _conn_txt(b, sg) -> str:
            # owner 2026-10-12: connector judged by net name; the symbol pin name (PETN0 on a gold finger) is a note only
            out = [f"{net} ({pin.split(' ', 1)[0]}" + (f"，pin 名 {pin.split(' ', 1)[1]} 僅附註)" if " " in pin else ")")
                   for ln, net, pin in getattr(b, "conn_pins", []) if net in sg.nets]
            return "\n".join(out) if out else ", ".join(sg.connectors)
        r = 3
        for b in im["buses"]:
            for sg in b.segments:
                vals = [b.bid, sg.sid.split(":", 1)[1], sg.line, "; ".join(sg.built_pullups) or "(無)",
                        "; ".join(sg.dnp_pullups), _conn_txt(b, sg), ", ".join(sg.devices), ", ".join(sg.nets),
                        cell_text(rise.get(sg.sid))]
                for j, v in enumerate(vals, 1):
                    c = wu.cell(r, j, v); c.font = BODY; c.border = BORDER
                    c.alignment = Alignment(vertical="top", wrap_text=True)
                if len(sg.built_pullups) > 1:
                    wu.cell(r, 4).fill = PatternFill("solid", fgColor="FFC7CE")
                r += 1
        wu.freeze_panes = "C3"
        # I2C Block Diagram comparison: own sheet
        decl = im.get("declared") or []
        wd = wb.create_sheet(f"I2C 圖對照 ({meta_b.label})"[:31])
        if decl:
            n_bad = sum(1 for x in decl if x["verdict"] == "不符")
            wd.cell(1, 1, f"線路圖 I2C Block Diagram (轉錄檔 {Path(im.get('declared_file', '')).name}) 逐列對照 netlist / BOM："
                          f"{len(decl)} 列，不符 {n_bad} 列 (紅)，無法驗證 = 黃").font = Font(name=FONT, bold=True, size=10)
            dcols = [("no", "#", 4), ("kind", "類型", 9), ("label", "圖上名稱", 16), ("refdes", "圖上 RefDes", 9),
                     ("mpn", "圖上料號", 16), ("addr7", "圖上 7-bit", 8), ("net", "net", 34), ("value", "值", 7),
                     ("dnp", "圖上 DNP", 7), ("actual", "netlist 實際", 12), ("verdict", "結果", 9), ("why", "說明", 90)]
            _hdr(wd, 2, [c[1] for c in dcols], [c[2] for c in dcols])
            r = 3
            for row in decl:
                for j, (k, _, _) in enumerate(dcols, 1):
                    c = wd.cell(r, j, row.get(k)); c.font = BODY; c.border = BORDER
                    c.alignment = Alignment(vertical="top", wrap_text=k in ("why", "net"))
                if row["verdict"] == "不符":
                    wd.cell(r, 11).fill = PatternFill("solid", fgColor="FFC7CE")
                elif row["verdict"] == "無法驗證":
                    wd.cell(r, 11).fill = PatternFill("solid", fgColor="FFEB9C")
                r += 1
            wd.freeze_panes = "D3"
        else:
            wd.cell(1, 1, "沒有 I2C Block Diagram 對照檔：把簽核過的 i2c_map_declared*.csv 放進新版資料夾 (或 --i2c-declared / UI 欄位)。"
                    ).font = Font(name=FONT, size=10, color="C00000")
        wi.freeze_panes = "D3"

    # ---- 控制訊號 PU_PD (乙 CTRL_PULL, 2026-12-02) ----
    cov = (getattr(res, "coverage", {}) or {}).get("CTRL_PULL")
    if cov:
        ctrl_pull_sheet(wb, meta_b.label, getattr(res, "ctrl_pull", None) or [], cov, res.cfg)

    # ---- 待討論 ----
    if questions:
        wq = wb.create_sheet("待討論")
        _hdr(wq, 1, ["#", "議題", "草稿立場 / 選項", "結論"], [5, 40, 90, 30])
        for i, (t, s) in enumerate(questions, 2):
            for j, v in enumerate([i - 1, t, s, ""], 1):
                c = wq.cell(i, j, v); c.font = BODY; c.border = BORDER; c.alignment = Alignment(wrap_text=True, vertical="top")
            wq.cell(i, 4).fill = INPUT_FILL

    if raised:
        from ..review import mark_raised
        mark_raised(wb, raised)
    out.parent.mkdir(parents=True, exist_ok=True)
    xlsx_safe.save(wb, out)
    return out


def _input_block(wb, wsum, r: int, res, unknown: list, replies: dict, wz, earlier: dict | None = None) -> int:
    """統計: input quality + "cannot judge" counts; sheet 無法判定 with one line per row (rule fix D04 4.4).
    Writes nothing when both sides are clean and there is no such row."""
    from ..checks.coverage import REASON_ZH, STATE_ZH
    inp = (getattr(res, "coverage", None) or {}).get("INPUT") or {}
    bad = [s for s in "AB" if (inp.get(s) or {}).get("state") in ("MISSING", "SOURCE_MISMATCH", "DSN_ERROR")]
    if not bad and not unknown:
        return r
    r += 2
    wsum.cell(r, 1, "輸入品質 (零件以「顆」計，結果以「筆」計，兩者不相加)").font = Font(name=FONT, bold=True, size=12); r += 1
    _hdr(wsum, r, ["版本", "狀態", "DSN 零件 (顆)", "netlist 零件 (顆)", "不在 netlist (顆)", "不在 DSN (顆)"]); r += 1
    for s in "AB":
        c = inp.get(s) or {}
        for j, v in enumerate([c.get("label", s), STATE_ZH.get(c.get("state"), c.get("state", "")), c.get("n_dsn"),
                               c.get("n_netlist"), len(c.get("missing") or []), len(c.get("extra") or [])], 1):
            wsum.cell(r, j, v).font = BODY; wsum.cell(r, j).border = BORDER
        r += 1
    for s in bad:
        lst = (inp[s].get("missing") or []) + (inp[s].get("extra") or [])
        wsum.cell(r, 1, f"{inp[s].get('label')} 缺少 / 多出的零件").font = BODY
        for k in range(0, len(lst), 20):
            wsum.cell(r, 2, ", ".join(lst[k:k + 20])).font = BODY
            wsum.merge_cells(start_row=r, start_column=2, end_row=r, end_column=7)
            r += 1
    if not unknown:
        tot = (inp.get("unknown") or {}).get("total")
        if tot:
            wsum.cell(r, 1, "受影響的結果 (筆，分組前)").font = BODY; wsum.cell(r, 2, tot).font = BODY
            wsum.cell(r, 3, "這一版尚未分開列出，仍在追蹤表內").font = BODY
            r += 1
        return r
    r += 1
    wsum.cell(r, 1, "無法判定 (列數，不計入上方各表)").font = Font(name=FONT, bold=True, size=12); r += 1
    wsum.cell(r, 1, "總列數").font = BODY; wsum.cell(r, 2, len(unknown)).font = BODY; r += 1
    _hdr(wsum, r, ["原因", "列數", "說明"]); r += 1
    cnt: dict[str, int] = {}
    for _, row in unknown:
        for code in {w.get("code") for w in row.verdict_reasons}:
            cnt[code] = cnt.get(code, 0) + 1
    for code, k in sorted(cnt.items()):
        wsum.cell(r, 1, REASON_ZH.get(code, code)).font = BODY; wsum.cell(r, 2, k).font = BODY
        wsum.cell(r, 3, "一列可有多個原因，小計不可相加").font = BODY
        r += 1
    wu = wb.create_sheet("無法判定")
    _hdr(wu, 1, ["項次", "追蹤 Key", "規則", "原嚴重度", "狀態", "頁", "RefDes", "Pin", "Net", "說明", "細節", "原因", "側別",
                 "舊回覆：處置", "舊回覆：備註"], [6, 40, 22, 9, 9, 5, 18, 18, 24, 60, 70, 34, 8, 14, 30])
    wu.cell(1, 14).comment = Comment("判定改變之前寫的回覆，只供參考，不計入已處理。", "AutoCheck")
    for i, (n, row) in enumerate(unknown, 2):
        zt, zd = wording_zh.render(row, tag=wz[1]) if wz[0] else (row.title, row.detail)
        why = "；".join(dict.fromkeys(REASON_ZH.get(w.get("code"), w.get("code")) + (f"：{w['note']}" if w.get("note") else "")
                                     for w in row.verdict_reasons))
        # a rule-file row is on the review page and its reply is a current one: it goes into the reply columns added below,
        # not into 舊回覆 (a reply typed before the verdict changed)
        old = {} if row.rule.startswith(RULEFILE) else replies.get(row.key) or {}
        vals = [n, xlsx_safe.key_text(row.key), row.rule, row.severity, row.status, row.page, ", ".join(row.refdes), ", ".join(row.pins),
                ", ".join(row.nets), zt, zd, why, " / ".join(sorted({str(w.get("side")) for w in row.verdict_reasons})),
                old.get("處置", ""), old.get("備註", "")]
        for j, v in enumerate(vals, 1):
            c = wu.cell(i, j, v); c.font = BODY; c.border = BORDER
            c.alignment = Alignment(wrap_text=j in (10, 11, 12), vertical="top")
    wu.freeze_panes = "C2"
    wu.auto_filter.ref = f"A1:O{max(len(unknown) + 1, 2)}"
    if any(row.rule.startswith(RULEFILE) for _, row in unknown):
        # v0.6.0 (coordinator 2026-12-23): the undetermined rows of a rule file are replied to on the review page, so this sheet
        # carries the same reply columns as 追蹤表 for them, and the earlier replies. Without such a row nothing is added.
        from ..review import DATE_FIELD, EARLIER, REPLY_FIELDS, fill_undetermined
        heads = [*REPLY_FIELDS, DATE_FIELD, EARLIER]
        for j, h in enumerate(heads, 16):
            c = wu.cell(1, j, h)
            src = wu.cell(1, 15)
            c.font, c.fill, c.border, c.alignment = copy(src.font), copy(src.fill), copy(src.border), copy(src.alignment)
            wu.column_dimensions[get_column_letter(j)].width = 40 if h == EARLIER else 30 if h == "備註" else 14
        wu.cell(1, 16).comment = Comment("規則檔的列在審查頁回覆，這幾欄是它目前的回覆；內建規則的列不填。", "AutoCheck")
        for i in range(2, len(unknown) + 2):
            for j in range(16, 16 + len(heads)):
                c = wu.cell(i, j); c.font = BODY; c.border = BORDER
                c.alignment = Alignment(wrap_text=True, vertical="top")
        fill_undetermined(wu, replies, earlier or {})
        wu.auto_filter.ref = f"A1:{get_column_letter(15 + len(heads))}{max(len(unknown) + 1, 2)}"
    return r

def _g0_line(st: dict | None, has_bom: bool) -> str:
    """One 版本資訊 line of G0 statistics ("" when the side has no BOM)."""
    if not st or not has_bom:
        return ""
    c = st.get("status") or {}
    px = ", ".join(f"{k} {v}" for k, v in (st.get("by_prefix") or {}).items())
    s = (f"比對 {st.get('compared', 0)} 顆 (BOM 與 netlist 都有)：料號相同 {c.get('OK_PN', 0)}、值相同 {c.get('OK_VALUE', 0)}、"
         f"同值換料號 {c.get('SAME_VALUE', 0)}、不符 {st.get('mismatch', 0)} (值不同 {c.get('VALUE_DIFF', 0)} / "
         f"類型不同 {c.get('TYPE_DIFF', 0)} / 料號不同 {c.get('PN_DIFF', 0)})、無法比對 {c.get('UNCHECKED', 0)}")
    if px:
        s += f"；不符依前綴 {px}"
    strong = st.get("strong") or []
    if strong:
        s += (f"；{'/'.join(st.get('strong_prefixes') or [])} 不符 {len(strong)} 顆 = power tree ⚠"
              f" ({', '.join(strong[:12])}{' …' if len(strong) > 12 else ''})")
    s += f"；netlist 有 BOM 無 (DNP) {st.get('netlist_not_in_bom', 0)}、BOM 有 netlist 無 {st.get('bom_not_in_netlist', 0)}"
    return s


def _g0_sheet(wb, sides: list[tuple[str, dict]]) -> None:
    from ..checks.bom_consistency import STATUS_ZH, sheet_rows
    rows = sheet_rows(sides)
    if not any((chk or {}).get("rows") for _, chk in sides):
        return
    ws = wb.create_sheet("BOM 一致性")
    ws.cell(1, 1, "BOM 與 netlist 逐顆比對 (G0)。只列不是「料號相同 / 值相同」的料；同值換料號只是統計，不進追蹤表。"
                  "比法：有 NV_PN 等料號屬性比 BOM 料號 + AML 替代料，沒有就比符號值 / MPN 文字。").font = Font(name=FONT, size=9)
    heads = ["板", "RefDes", "狀態", "差異", "比對方式", "netlist 料號", "netlist 值", "netlist 換算", "BOM 料號",
             "BOM 描述", "BOM 規格 / 廠牌", "BOM 換算", "AML 替代料", "BOM 列", "頁"]
    _hdr(ws, 2, heads, [8, 14, 12, 18, 9, 16, 22, 12, 16, 40, 28, 12, 22, 7, 5])
    for i, x in enumerate(rows, 3):
        vals = [x["side"], x["refdes"], STATUS_ZH.get(x["status"], x["status"]), x.get("what", ""),
                "料號" if x["mode"] == "pn" else "文字 / 值", x.get("netlist_pn", ""), x.get("netlist_value", ""),
                x.get("netlist_fmt", ""), x.get("bom_pn", ""), x.get("bom_desc", ""), x.get("bom_spec", ""),
                x.get("bom_fmt", ""), ", ".join(x.get("alternates") or []), x.get("bom_row"), x.get("page")]
        for j, v in enumerate(vals, 1):
            c = ws.cell(i, j, v); c.font = BODY; c.border = BORDER
    ws.freeze_panes = "C3"
    ws.auto_filter.ref = f"A2:{get_column_letter(len(heads))}{max(len(rows) + 2, 3)}"


# ---- 乙 CTRL_PULL 控制訊號 PU / PD (2026-12-02, spec v2 §6, §8 + §11) ----
CTRL_LIMITS = [
    "靠 net 名稱篩選，沒照命名的訊號抓不到 (前綴黏住的 PLTRST_N、SYSRST、SMBALERT_N、SERIRQ、PG1V8；不含 token 的 PWR_GOOD、"
    "PWR_OK、PRST_N、OE_N)。要加請改 config netrules.ctrl_pull.tokens；差一點命中的列在表尾。",
    "對接板的上下拉看不到：N1 是「請確認」，不是「一定錯」。本板驅動、對面接收的輸出腳也會落在 N1，工具不知道方向。",
    "IC 內建上下拉不算。",
    "經二極體、FET 開關的上下拉判成 NONE 並加註；電阻陣列 (RN) 與阻值讀不懂的判「無法判定」。",
    "connector 只認 config netrules.offboard_prefixes 與 offboard_refdes_regex (本次認到的列在上方)；JP、P 等其他前綴與另名的金手指不算。",
    "接收端 = 上件 IC 腳 (netrules.ic_prefixes)、FET gate、其他 active 零件腳；純輸出腳 (pin role open_drain / open_drain_maybe / "
    "reg_pg)、二極體 / LED、BJT base 不算；buffer / MUX 後面的接收端不追。",
    "DNP 0R 後面的上下拉不加註 (只看直接接在 node 上的 DNP 電阻)。",
    "名稱帶電壓 (例 P3V3_ENABLE) 或接 IC 電源腳而被判為電源的 net 不分類，列在表尾。",
]
CTRL_COLS = [("cls", "PU / PD", 9), ("grade", "NONE 分級", 7), ("severity", "嚴重度", 7), ("status", "狀態", 9),
             ("key_net", "Key net", 28), ("level", "電位", 9), ("pull_up", "上件上拉 (含經串阻)", 34),
             ("pull_down", "上件下拉 (含經串阻)", 34), ("dnp_pulls", "有畫未上件 (DNP)", 30), ("ic_pins", "IC 腳", 30),
             ("fet_gates", "FET gate", 16), ("connectors", "connector 腳", 24), ("receivers", "接收端", 26),
             ("outputs", "純輸出腳 (不算接收端)", 20), ("notes", "加註", 50), ("other_rules", "同 node 其他規則", 30),
             ("finding", "追蹤 Key", 30), ("hit_nets", "命中 net", 24), ("nets", "node 內 net", 40), ("page", "頁", 5),
             ("page_title", "頁名", 22)]
CTRL_WRAP = {"pull_up", "pull_down", "dnp_pulls", "ic_pins", "connectors", "receivers", "outputs", "notes",
             "other_rules", "nets"}
CTRL_ORDER = {"NONE": 0, "無法判定": 1, "DIVIDER": 2, "PU": 3, "PD": 4}


def _sheet_title(name: str) -> str:
    """Excel sheet name: no backslash, / ? * [ ] :, at most 31 characters."""
    return re.sub(r"[\\/?*\[\]:]", "_", name)[:31]


def ctrl_pull_stats_block(ws, r: int, label: str, st: dict) -> int:
    """統計 sheet block of 乙; returns the next free row."""
    ws.cell(r, 1, f"規則覆蓋率 CTRL_PULL 控制訊號 PU / PD ({label})").font = Font(name=FONT, bold=True, size=12); r += 1
    _hdr(ws, r, ["項目", "數量", "說明"]); r += 1
    for lab, v, note in (
            ("命中 node 數", st.get("hit_nodes", 0), "net 名命中 config netrules.ctrl_pull.tokens 的 node (rail 除外)"),
            ("PU", st.get("PU", 0), "上件電阻網路只到達正電壓 (或電壓未知) 的 rail"),
            ("PD", st.get("PD", 0), "只到達 GND"),
            ("DIVIDER", st.get("DIVIDER", 0), "同時到達 rail 與 GND"),
            ("NONE", st.get("NONE", 0), "沒有任何上件電阻路徑到 rail / GND"),
            ("NONE 中 N1 出板", st.get("N1", 0), "網路上有 connector 腳：WARN"),
            ("NONE 中 N2 板內", st.get("N2", 0), "沒有 connector、有接收端：INFO"),
            ("NONE 中 N3", st.get("N3", 0), "沒有接收端：只進表"),
            ("無法判定", st.get("無法判定", 0), "電阻陣列或阻值讀不懂，只進表"),
            ("CTRL_PULL_NONE 筆數", f"WARN {st.get('warn', 0)} / INFO {st.get('info', 0)}", "同一電阻網路只報一筆"),
            ("N1 / N2 只進表", st.get("table_only", 0), "已由 open-drain 規則報告，或同一電阻網路已報"),
            ("名稱命中但判為電源", len(st.get("rail_hits") or []), "未分類，見「控制訊號 PU_PD」表尾"),
            ("差一點命中", len(st.get("near_miss") or []), "只列，見「控制訊號 PU_PD」表尾")):
        ws.cell(r, 1, lab); ws.cell(r, 2, v); ws.cell(r, 3, note)
        for j in range(1, 4):
            ws.cell(r, j).border = BORDER; ws.cell(r, j).font = BODY
        r += 1
    return r


def ctrl_pull_sheet(wb, label: str, rows: list[dict], st: dict, cfg: dict | None = None, title: str = "",
                    grades: tuple[str, ...] = ()):
    """One row per control node (all of them, or only `grades`, e.g. ("N1",) for the single-board WARN list)."""
    from ..checks.netrules import ctrl_pull_summary
    ws = wb.create_sheet(_sheet_title(title or f"控制訊號 PU_PD ({label})"))
    bold = Font(name=FONT, bold=True, size=10)
    nr = ((cfg or {}).get("netrules", {}) or {})
    conn = ", ".join(f"{k} x{v}" for k, v in (st.get("connectors") or {}).items()) or "(無)"
    lines = [(f"控制訊號 PU / PD 現況 ({label})：net 名像控制訊號的 node 每個一列；PU / PD / DIVIDER / NONE / 無法判定 由上件電阻網路"
              f"的直流解決定 (IC 腳當高阻)，不判該拉高或拉低。", bold),
             ("NONE 分級：N1 網路上有 connector 腳 = WARN，請確認對接板有上件的上下拉；N2 沒有 connector、有接收端 = INFO，請確認驅動端"
              "為 push-pull；N3 沒有接收端 = 只進表。已被 open-drain 規則報過、或同一電阻網路已報的只進表。NONE / 無法判定列的腳位欄"
              "含同一電阻網路 (經大於 series_max_ohm 的電阻) 的 net。", BODY),
             (f"本次認到的 connector：{conn} (config netrules.offboard_prefixes {nr.get('offboard_prefixes', [])}，"
              f"offboard_refdes_regex {nr.get('offboard_refdes_regex', '')})", BODY),
             (ctrl_pull_summary(st), BODY), ("已知極限：", bold)] + [(f"・{x}", BODY) for x in CTRL_LIMITS]
    r = 1
    for text, font in lines:
        ws.cell(r, 1, text).font = font
        r += 1
    r += 1
    head = r
    _hdr(ws, r, [c[1] for c in CTRL_COLS], [c[2] for c in CTRL_COLS])
    r += 1
    data = sorted(rows, key=lambda x: (CTRL_ORDER.get(x.get("cls"), 9), x.get("grade") or "", x.get("key_net") or ""))
    if grades:
        data = [x for x in data if x.get("grade") in grades]
    for x in data:
        for j, (k, _, _) in enumerate(CTRL_COLS, 1):
            v = x.get(k)
            c = ws.cell(r, j, xlsx_safe.key_text(v) if k == "finding" and v else v); c.font = BODY; c.border = BORDER
            c.alignment = Alignment(vertical="top", wrap_text=k in CTRL_WRAP)
        if x.get("severity") in SEV_FILL:
            ws.cell(r, 3).fill = SEV_FILL[x["severity"]]
        r += 1
    ws.freeze_panes = ws.cell(head + 1, 6).coordinate
    ws.auto_filter.ref = f"A{head}:{get_column_letter(len(CTRL_COLS))}{max(r - 1, head + 1)}"
    if not grades:
        r += 1
        for lab, lst in (("差一點命中 (只列，不分類；要納入請把 token 加進 config netrules.ctrl_pull.tokens)", st.get("near_miss") or []),
                         ("名稱命中但被判為電源，未分類", st.get("rail_hits") or [])):
            ws.cell(r, 1, f"{lab}：{len(lst)} 條").font = bold
            r += 1
            for i in range(0, len(lst), 10):
                ws.cell(r, 1, ", ".join(lst[i:i + 10])).font = BODY
                r += 1
    return ws


def write_ctrl_pull(rows: list[dict], st: dict, label: str, out: Path, cfg: dict | None = None,
                    generated: str = "", tool_version: str = "") -> Path:
    """Single-board 乙 workbook ctrl_pull_<label>.xlsx: the full table + 「WARN 清單」 (N1 rows, also those an
    open-drain rule already covers: single-board mode prints no other finding)."""
    wb = Workbook()
    wb.remove(wb.active)
    ws = ctrl_pull_sheet(wb, label, rows, st, cfg)
    ws.cell(4, 1, f"{ws.cell(4, 1).value}　(單板模式，產生 {generated}，AutoCheck {tool_version})")
    ctrl_pull_sheet(wb, label, rows, st, cfg, title=f"WARN 清單 ({label})", grades=("N1",))
    out.parent.mkdir(parents=True, exist_ok=True)
    xlsx_safe.save(wb, out)
    return out
