"""Standalone PDF report with a clickable bookmark tree (Category > Severity > Finding).

Phase 1a output (no schematic PDF available). Phase 1b will add a second renderer that boxes
the same findings on the schematic PDF; both read the same Result.
"""
from __future__ import annotations

import os
import re
from collections import Counter
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (Flowable, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
                                Table, TableStyle)

from ..checks.drc import present
from .. import wording_zh as _W
from ..downgrade import power_mark
from ..findings import CATEGORIES, RULE_HELP, SEVERITIES
from ..rules_zh import RULES as _RULES_ZH

SEV_COLOR = {"ERROR": colors.HexColor("#C62828"), "WARN": colors.HexColor("#E08A00"),
             "INFO": colors.HexColor("#607D8B")}
STATUS_COLOR = {"NEW": colors.HexColor("#6A1B9A"), "EXISTING": colors.HexColor("#9E9E9E"),
                "CHANGE": colors.HexColor("#1565C0")}

# TrueType CJK fonts (reportlab cannot embed CFF/OTF). First hit wins.
_CJK_CANDIDATES = [
    (r"C:\Windows\Fonts\msjh.ttc", 0), (r"C:\Windows\Fonts\msjh.ttf", None),
    (r"C:\Windows\Fonts\mingliu.ttc", 0), (r"C:\Windows\Fonts\kaiu.ttf", None),
    ("/usr/share/fonts/truetype/arphic/uming.ttc", 0), ("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", 0),
]
_FONT = {"name": "Helvetica", "bold": "Helvetica-Bold", "cjk": False}


def _setup_font() -> None:
    if _FONT["cjk"]:
        return
    for path, idx in _CJK_CANDIDATES:
        if not os.path.exists(path):
            continue
        try:
            kw = {"subfontIndex": idx} if idx is not None else {}
            pdfmetrics.registerFont(TTFont("CJK", path, **kw))
            _FONT.update(name="CJK", bold="CJK", cjk=True)
            return
        except Exception:  # noqa: BLE001  (CFF outlines or unreadable font)
            continue


def _t(s) -> str:
    s = "" if s is None else str(s)
    if not _FONT["cjk"]:
        s = s.encode("latin-1", "replace").decode("latin-1")
    return escape(s).replace("\n", "<br/>")


class Bookmark(Flowable):
    """Zero-size flowable: named destination + outline entry at the current position."""

    def __init__(self, key: str, title: str, level: int, closed: bool = True):
        super().__init__()
        self.key, self.title, self.level, self.closed = key, title, level, closed
        self.width = self.height = 0

    def draw(self):
        self.canv.bookmarkPage(self.key)
        self.canv.addOutlineEntry(self.title, self.key, level=self.level, closed=self.closed)


def _styles():
    f, fb = _FONT["name"], _FONT["bold"]
    return {
        "h1": ParagraphStyle("h1", fontName=fb, fontSize=16, leading=20, spaceAfter=6),
        "h2": ParagraphStyle("h2", fontName=fb, fontSize=12.5, leading=16, spaceBefore=8, spaceAfter=4),
        "h3": ParagraphStyle("h3", fontName=fb, fontSize=10.5, leading=13, spaceBefore=6, spaceAfter=2),
        "b": ParagraphStyle("b", fontName=f, fontSize=8.5, leading=11, alignment=TA_LEFT),
        "small": ParagraphStyle("s", fontName=f, fontSize=7.2, leading=9),
        "cell": ParagraphStyle("c", fontName=f, fontSize=7.6, leading=9.4),
        "cellb": ParagraphStyle("cb", fontName=fb, fontSize=7.6, leading=9.4),
    }


def _grid(data, widths, header=True, zebra=False):
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    st = [("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#B0BEC5")),
          ("VALIGN", (0, 0), (-1, -1), "TOP"),
          ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3),
          ("TOPPADDING", (0, 0), (-1, -1), 1.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5)]
    if header:
        st.append(("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#ECEFF1")))
    if zebra:
        for i in range(2, len(data), 2):
            st.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#FAFAFA")))
    t.setStyle(TableStyle(st))
    return t


def _badge(sev: str, status: str) -> str:
    c = SEV_COLOR.get(sev, colors.black).hexval()[2:]
    s = f'<font color="#{c}"><b>[{sev}]</b></font>'
    if status:
        sc = STATUS_COLOR.get(status, colors.grey).hexval()[2:]
        s += f' <font color="#{sc}"><b>[{status}]</b></font>'
    return s


def _link(fid: str, text: str) -> str:
    return f'<a href="#{fid}" color="blue">{text}</a>'


def _net_members(res, net: str, max_pins: int = 24) -> str:
    for d in (res.b, res.a):
        if net in d.nets:
            pins = d.nets[net]
            if len(pins) > max_pins:
                return f"{net} ({d.label}): {len(pins)} pins (rail/ground, not listed)"
            items = []
            for k in sorted(pins, key=lambda k: (k[0], k[1])):
                nm = d.pin_name.get(k, "")
                tag = "" if present(d, k[0], res.cfg) else " DNP"
                items.append(f"{k[0]}.{k[1]}{'(' + nm + ')' if nm and nm != k[1] else ''} {d.value(k[0])}{tag}")
            return f"{net} ({d.label}): " + ", ".join(items)
    return ""


def _zh(res) -> bool:
    """RD wording (wording_zh, owner 2026-12-03 round 2) when config wording.mode is zh and a CJK font exists."""
    return _W.enabled(getattr(res, "cfg", None))[0] and bool(_FONT["cjk"])


def _ft(f, zh: bool) -> str:
    """Finding title for display: 【標籤】說明 in zh mode, the tool's own title otherwise; a power part carries its mark in front."""
    return power_mark(f) + (_W.render(f)[0] if zh else f.title)


def build_fallback_pdf(res, out: Path, error: str) -> None:
    """One-page PDF written when build_pdf failed (cli.write_outputs): says so in plain words, so nobody takes a missing or
    stale report for a clean one. Only short fixed paragraphs: nothing here can be too large for a page."""
    _setup_font()
    S = _styles()
    c = Counter((f.severity, f.status) for f in res.findings)
    lines = [f"AutoCheck: {res.a.label} -> {res.b.label}",
             "這份 PDF 報告沒有產生成功，這一頁只是說明，不是檢查結果。",
             "比對本身已完成，結果請看同一個資料夾的 Excel 追蹤表、findings json 與框選線路圖。",
             f"本次共 {len(res.findings)} 筆：新增 ERROR {c[('ERROR', 'NEW')]}、新增 WARN {c[('WARN', 'NEW')]}、"
             f"變更 {sum(v for (s, st), v in c.items() if st == 'CHANGE')}。",
             "請把同資料夾的 pdf_report_error.log 交給工具維護者。",
             f"錯誤：{error[:600]}"]
    if not _FONT["cjk"]:
        lines = [f"AutoCheck: {res.a.label} -> {res.b.label}",
                 "The PDF report could NOT be built. This page is a notice, not a check result.",
                 "The compare itself finished: see the Excel tracker, findings json and annotated schematic in this folder.",
                 f"{len(res.findings)} findings. Send pdf_report_error.log to the tool maintainer.", f"Error: {error[:600]}"]
    story = [Paragraph(_t(lines[0]), S["h1"])] + [Paragraph(_t(x), S["b"]) for x in lines[1:]]
    SimpleDocTemplate(str(out), pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm,
                      bottomMargin=12 * mm, title=f"AutoCheck {res.a.label} -> {res.b.label} (report failed)",
                      author="AutoCheck").build(story)


def build_pdf(res, out: Path) -> None:
    _setup_font()
    del _SHORTENED[:]
    zh = _zh(res)
    S = _styles()
    W = landscape(A4)[0] - 24 * mm
    story = []
    a, b = res.a, res.b
    by_id = {f.id: f for f in res.findings}
    # 2026-12-09 rule fix D04 4.4: results the tool could not judge (incomplete input) are kept out of the counts and
    # the body, and listed in their own section. No such result (always, while input_gate.apply_verdict is off) =
    # the report is unchanged.
    unknown = [f for f in res.findings if getattr(f, "verdict", "")]
    judged = [f for f in res.findings if not getattr(f, "verdict", "")]

    # ---------------------------------------------------------------- summary
    story += [Bookmark("summary", "摘要" if zh else "Summary", 0),
              Paragraph(_t(f"AutoCheck 改版檢查報告：{a.label} → {b.label}" if zh else
                           f"AutoCheck revision report: {a.label} -> {b.label}"), S["h1"]),
              Paragraph(_t(f"Generated {res.generated} | tool {res.tool_version} | rules "
                           f"{res.cfg.get('rules_version')} | config {res.cfg.get('_hash')}"), S["small"])]
    _dgs = getattr(res, "downgrade", None) or {}
    if _dgs:                    # owner 2026-12-11: which TP / Coupon / Power state this report was written with
        from ..downgrade import state_line
        story.append(Paragraph(_t(state_line(_dgs.get("tp_review", True), _dgs.get("coupon_review", True),
                                             _dgs.get("run_id", ""), res.generated, _dgs.get("power"),
                                             hidden=_dgs.get("rows"))), S["small"]))
    story.append(Spacer(1, 4))
    errs = [m for lv, m in res.input_issues if lv == "ERROR"]
    warns = [m for lv, m in res.input_issues if lv != "ERROR"]
    if errs or warns:
        box = [[Paragraph(f'<font color="#FFFFFF"><b>{"INPUT INCOMPLETE: RESULTS NOT RELIABLE" if errs else "Input warning"}'
                          f'</b><br/>{"<br/>".join(_t(m) for m in errs + warns)}</font>', S["b"])]]
        t = Table(box, colWidths=[W])
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), SEV_COLOR["ERROR"] if errs else SEV_COLOR["WARN"]),
                               ("LEFTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 5),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
        story += [t, Spacer(1, 6)]
    story += _install_boxes(res, S)
    story += _input_quality(res, unknown, S)
    if not _FONT["cjk"]:
        story.append(Paragraph("Note: no CJK TrueType font found on this machine; non-Latin text shown as '?'.",
                               S["small"]))

    # what this revision introduced
    hot = [f for f in judged if f.status == "NEW" and f.severity in ("ERROR", "WARN")]
    story.append(Paragraph(f"{_t(b.label)} 新增的錯誤 / 警告：{len(hot)} 筆" if zh else
                           f"Introduced in {_t(b.label)} (NEW, ERROR/WARN): {len(hot)}", S["h2"]))
    for f in hot:
        story.append(Paragraph(f'{_badge(f.severity, "")} {_link(f.id, f.id)} p{f.page or "?"} {_t(_ft(f, zh))}', S["b"]))

    # counts
    cnt = Counter((f.category, f.severity) for f in judged)
    new = Counter(f.category for f in judged if f.status == "NEW" and f.severity != "INFO")
    rows = [[Paragraph(f"<b>{h}</b>", S["cell"]) for h in ("Category", "ERROR", "WARN", "INFO", "NEW (ERROR+WARN)")]]
    for c, title in CATEGORIES.items():
        if any(k[0] == c for k in cnt):
            rows.append([Paragraph(_link(f"cat_{c}", _t(title)), S["cell"])]
                        + [Paragraph(str(cnt.get((c, s), 0)), S["cell"]) for s in SEVERITIES]
                        + [Paragraph(str(new.get(c, 0)) if c in ("DRC", "CAPV", "BOMCHK") else "-", S["cell"])])
    story += [Paragraph("Finding counts (after root-cause grouping)", S["h2"]),
              _grid(rows, [110 * mm, 22 * mm, 22 * mm, 22 * mm, 40 * mm])]

    # per-page overview + declared change history side by side
    if res.overview:
        hdr = ["Page", "Title", "Conn", "Symbol/value", "Stuffing", "BOM PN", "DRC NEW", "Cap FAIL"]
        rows = [[Paragraph(f"<b>{h}</b>", S["cell"]) for h in hdr]]
        for o in res.overview:
            pg = o["page"]
            rows.append([Paragraph(_link(f"page_{pg}", str(pg or "?")), S["cell"]), Paragraph(_t(o["title"]), S["cell"])]
                        + [Paragraph(str(o[k] or ""), S["cellb" if o[k] else "cell"])
                           for k in ("CONN", "SYMBOL", "STUFF", "BOM", "DRC_NEW", "CAP_FAIL")])
        story += [Paragraph("What changed, by schematic page (counts of parts / items)", S["h2"]),
                  _grid(rows, [14 * mm, 80 * mm, 18 * mm, 26 * mm, 22 * mm, 22 * mm, 22 * mm, 22 * mm], zebra=True)]
    if b.change_history or a.change_history:
        story.append(Paragraph("Declared change history (from DSN): compare with the table above", S["h2"]))
        for page, lines in (b.change_history or a.change_history):
            story.append(Paragraph(_t(f"{page}: " + (" | ".join(lines) or "(empty)")), S["b"]))

    # inputs
    rows = [[Paragraph(f"<b>{h}</b>", S["cell"]) for h in ("Rev", "Role", "File (relative to folder)", "SHA-256 (12)", "Stamp")]]
    for d in (a, b):
        base = res.folders.get(d.label, "")
        for s_ in d.sources:
            rel = Path(s_.path)
            try:
                rel = rel.relative_to(base)
            except ValueError:
                pass
            rows.append([Paragraph(_t(d.label), S["cell"]), Paragraph(s_.role, S["cell"]),
                         Paragraph(_t(str(rel)), S["cell"]), Paragraph(s_.sha256[:12], S["cell"]),
                         Paragraph(_t(s_.stamp), S["cell"])])
    story.append(Paragraph("Inputs (traceability)", S["h2"]))
    for lab, folder in res.folders.items():
        story.append(Paragraph(_t(f"{lab} folder: {folder}"), S["small"]))
    story.append(_grid(rows, [18 * mm, 20 * mm, 105 * mm, 30 * mm, W - 173 * mm]))

    pending = ["mechanical RefDes regex", "ground net regex", "net-tie prefixes", "test pads TP as always built",
               "MLCC detection for DNP caps", "net-name voltage blacklist"]
    story += [Paragraph("Rule defaults pending owner confirmation", S["h2"]),
              Paragraph(_t(", ".join(pending) + " (config/default.yaml, lines marked DEFAULT). Schematic PDF "
                           "annotation arrives in v0.2; page numbers are schematic page numbers (netlist P_PATH)."), S["b"])]
    if res.warnings:
        story.append(Paragraph("Parser warnings", S["h2"]))
        for w in res.warnings:
            story.append(Paragraph(_t(w), S["small"]))

    # ---------------------------------------------------------------- findings
    for c, title in CATEGORIES.items():
        fs = [f for f in judged if f.category == c]
        if not fs:
            continue
        story += [PageBreak(), Bookmark(f"cat_{c}", f"{title} ({len(fs)})", 0),
                  Paragraph(_t(f"{title}  ({len(fs)})"), S["h1"])]
        for sev in SEVERITIES:
            group = [f for f in fs if f.severity == sev]
            if not group:
                continue
            story += [Bookmark(f"cat_{c}_{sev}", f"{sev} ({len(group)})", 1),
                      Paragraph(_badge(sev, "") + f" {len(group)}", S["h2"])]
            for f in sorted(group, key=lambda x: (0 if x.status == "NEW" else 1, x.page or 999, x.title)):
                label = f"{'[NEW] ' if f.status == 'NEW' else ''}p{f.page or '?'} {_ft(f, zh)}"
                bm = Bookmark(f.id, label[:120], 2)
                if sev == "INFO":
                    det = _W.render(f)[1] if zh else f.detail
                    story += [bm, Paragraph(f'<b>{f.id}</b> p{f.page or "?"} {_t(_ft(f, zh))}'
                                            + (f' <font color="#607D8B">| {_t(det.splitlines()[0][:160])}</font>'
                                               if det else ""), S["small"])]
                else:
                    story += _finding_block(f, S, W, bm, res, by_id)

    if unknown:
        from ..checks.coverage import REASON_ZH
        story += [PageBreak(), Bookmark("unknown", f"無法判定 ({len(unknown)})", 0),
                  Paragraph(_t(f"無法判定  ({len(unknown)})"), S["h1"]),
                  Paragraph(_t("輸入資料不完整或證據不足，工具無法判定下列結果是否成立。這些結果不計入 ERROR / WARN，"
                               "線路圖上不畫框；括號內是原本的嚴重度。補齊輸入後重跑，工具會重新判定。"), S["b"])]
        for f in sorted(unknown, key=lambda x: (x.rule, x.page or 999, x.title)):
            why = "；".join(dict.fromkeys(f"{REASON_ZH.get(w.get('code'), w.get('code'))}（{w.get('side')}）"
                                         for w in f.verdict_reasons))
            story += [Bookmark(f.id, f"p{f.page or '?'} {_ft(f, zh)}"[:120], 1),
                      Paragraph(f'<b>{f.id}</b> ({f.severity}) p{f.page or "?"} {_t(_ft(f, zh))}'
                                f' <font color="#607D8B">| {_t(why)}</font>', S["small"])]

    # ---------------------------------------------------------------- index by page
    story += [PageBreak(), Bookmark("by_page", "依線路圖頁碼索引" if zh else "Index by schematic page", 0),
              Paragraph("依線路圖頁碼索引" if zh else "Index by schematic page", S["h1"]),
              Paragraph("照線路圖一頁一頁看；每一筆都可以點到它的說明。" if zh else
                        "Walk the schematic page by page; every entry links to its finding.", S["b"])]
    pages = sorted({f.page for f in res.findings} | {o["page"] for o in res.overview},
                   key=lambda p: (p is None, p or 0))
    for pg in pages:
        fs = [f for f in res.findings if f.page == pg]
        story += [Bookmark(f"page_{pg}", f"p{pg or '?'} {b.page_title(pg)} ({len(fs)})", 1),
                  Paragraph(_t(f"p{pg or '?'}  {b.page_title(pg)}  ({len(fs)})"), S["h3"])]
        if not fs:
            story.append(Paragraph("(only part of a grouped finding listed under another page; see "
                                   "Appendix A for per-capacitor rows)", S["small"]))
        for f in sorted(fs, key=lambda x: (SEVERITIES.index(x.severity), x.category)):
            story.append(Paragraph(f'{_badge(f.severity, f.status if f.status == "NEW" else "")} '
                                   f'{_link(f.id, f.id)} {_t(_ft(f, zh))}', S["small"]))

    # ---------------------------------------------------------------- appendices
    story += [PageBreak(), Bookmark("app_caps", "Appendix A: capacitor voltage table", 0),
              Paragraph(_t(f"Appendix A: capacitor voltage table ({b.label})"), S["h1"]),
              Paragraph(_t(RULE_HELP["MLCC_DERATING"] + " Non-MLCC: ratio only. Rated \"(DSN)\" = read from a schematic property, not confirmed by a BOM."), S["b"])]
    hdr = ["RefDes", "Value", "Built", "Type", "Net 1", "V1", "Net 2", "V2", "Stress", "Rated", "Req", "Verdict", "Pg"]
    rows = [[Paragraph(f"<b>{h}</b>", S["cell"]) for h in hdr]]
    for r in res.cap_rows:
        vc = {"FAIL": "#C62828", "PASS": "#2E7D32", "UNRESOLVED": "#E08A00", "依 BOM 通過（來源有衝突）": "#E08A00", "未定（來源衝突）": "#E08A00"}
        vc = vc.get(r["verdict"]) or vc.get(r["verdict"].split()[0], "#455A64")
        req = r.get("required")
        rows.append([Paragraph(_t(x), S["cell"]) for x in (
            r["refdes"], r["value"], "Y" if r["stuffed"] else "DNP", "MLCC" if r["mlcc"] else "other",
            r["net1"], "" if r["v1"] is None else f"{r['v1']:g}", r["net2"], "" if r["v2"] is None else f"{r['v2']:g}",
            "" if r["stress"] is None else f"{r['stress']:g}", "" if r["rated"] is None else f"{r['rated']:g}" + (" (DSN)" if r["耐壓來源"].startswith("DSN ") else ""),
            f"{req:g}" if (req and r["mlcc"]) else "")]
                    + [Paragraph(f'<font color="{vc}"><b>{_t(r["verdict"])}</b></font>', S["cell"]),
                       Paragraph(str(r["page"] or ""), S["cell"])])
    story.append(_grid(rows, [15 * mm, 25 * mm, 10 * mm, 12 * mm, 50 * mm, 10 * mm, 50 * mm, 10 * mm, 12 * mm,
                              12 * mm, 11 * mm, 22 * mm, 8 * mm], zebra=True))

    story += [PageBreak(), Bookmark("app_todo", "Appendix B: nets needing a voltage (rail_map_todo.csv)", 0),
              Paragraph("Appendix B: nets needing a voltage", S["h1"]),
              Paragraph("Fill the 'voltage' column in rail_map_todo.csv, save it as rail_map.csv and re-run. "
                        "Differential pairs at the same potential (e.g. sense +/-) get the same value.", S["b"])]
    rows = [[Paragraph("<b>Net</b>", S["cell"]), Paragraph("<b>Capacitors touching it</b>", S["cell"])]]
    for t_ in res.rail_todo:
        rows.append([Paragraph(_t(t_["net"]), S["cell"]), Paragraph(_t(t_["note"]), S["cell"])])
    story.append(_grid(rows, [80 * mm, W - 80 * mm], zebra=True))

    doc = SimpleDocTemplate(str(out), pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm,
                            topMargin=12 * mm, bottomMargin=12 * mm,
                            title=f"AutoCheck {a.label} -> {b.label}", author="AutoCheck")

    def _footer(canv, doc_):
        canv.saveState()
        canv.setFont(_FONT["name"], 7)
        canv.setFillColor(colors.grey)
        canv.drawString(12 * mm, 7 * mm, _plain(f"AutoCheck {res.tool_version} | {a.label} -> {b.label} | {res.generated}"
                                                + (" | INPUT INCOMPLETE" if errs else "")))
        canv.drawRightString(landscape(A4)[0] - 12 * mm, 7 * mm, f"page {doc_.page}")
        canv.restoreState()

    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    if _SHORTENED:        # after the build: the note goes to the CLI / UI, never into the report or the findings
        res.warnings.append(f"PDF 報告：{len(_SHORTENED)} 個過長欄位只列前段（{', '.join(_SHORTENED[:5])}"
                            f"{' ...' if len(_SHORTENED) > 5 else ''}）；完整內容在 Excel 追蹤表與 findings json。")


def _install_boxes(res, S) -> list:
    """What the install state (SKU, install marks) of this compare rests on: the same boxes as the review page (v0.5.2)."""
    n = (getattr(res, "coverage", None) or {}).get("INPUT_NOTES") or {}
    out = []
    for b in n.get("boxes") or []:
        warn = b["level"] == "warning"
        t = Table([[Paragraph(f"<b>{_t(b['title'])}</b><br/>{_t(b['text'])}", S["b"])]], colWidths=[landscape(A4)[0] - 24 * mm])
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FFF3CD" if warn else "#E7F1FB")),
                               ("BOX", (0, 0), (-1, -1), 0.6, SEV_COLOR["WARN"] if warn else SEV_COLOR["INFO"]),
                               ("LEFTPADDING", (0, 0), (-1, -1), 6), ("TOPPADDING", (0, 0), (-1, -1), 5),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
        out += [t, Spacer(1, 6)]
    from ..checks.input_notes import option_line
    line = option_line(n) if n.get("B") else ""
    return out + ([Paragraph(_t(line), S["b"]), Spacer(1, 4)] if line else [])


def _input_quality(res, unknown: list, S) -> list:
    """Top note on input quality (rule fix D04 4.4). Empty when both sides are clean and nothing is unknown."""
    from ..checks.coverage import STATE_ZH, coverage_warning
    inp = (getattr(res, "coverage", None) or {}).get("INPUT") or {}
    lines = []
    for side in "AB":
        c = inp.get(side) or {}
        if c.get("state") in ("MISSING", "SOURCE_MISMATCH", "DSN_ERROR"):
            lines.append(coverage_warning(c)[1] or f"{c.get('label')}: {STATE_ZH.get(c.get('state'), c.get('state'))}")
    bc = getattr(res, "bom_compare", None) or {}
    for side in "AB":
        s = (bc.get("sides") or {}).get(side) or {}
        if lines and s.get("rows"):
            lines.append(f"{s.get('label')} BOM：{s['rows']} 列，其中 {s['rows_with_mpn']} 列讀得到廠商料號。")
    if unknown:
        lines.append(f"無法判定 {len(unknown)} 筆：不計入下方 ERROR / WARN 統計，明細見「無法判定」一節。")
    elif lines and (inp.get("unknown") or {}).get("total"):
        lines.append(f"受影響的結果 {inp['unknown']['total']} 筆（分組前）仍列在下方清單內，這一版尚未分開列出，判讀時請留意。")
    if not lines:
        return []
    t = Table([[Paragraph("<b>輸入品質</b><br/>" + "<br/>".join(_t(x) for x in lines), S["b"])]],
              colWidths=[landscape(A4)[0] - 24 * mm])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FFF3CD")),
                           ("BOX", (0, 0), (-1, -1), 0.6, SEV_COLOR["WARN"]), ("LEFTPADDING", (0, 0), (-1, -1), 6),
                           ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
    return [t, Spacer(1, 6)]


def _plain(s: str) -> str:
    return s if _FONT["cjk"] else s.encode("latin-1", "replace").decode("latin-1")


# ---- long cells (2026-12-07, sample: one NET_SHORTED with 601 parts = a 1337 pt Evidence cell -> LayoutError, no outputs at all).
# A Table row cannot break across pages (splitInRow is off), so one cell must never be taller than the frame. Display layer only:
# the finding keeps its full text (Excel tracker / findings json); the PDF report lists the first part and says what was left out.
CELL_MAX_PT = 240.0          # per cell; frame height is ~515 pt. Override: config report.pdf_cell_max_pt
_FAST_CHARS, _FAST_LINES = 1200, 15   # at most ~29 lines = ~275 pt in the 7.6 pt cell style, far below the frame: not measured
_SHORTENED: list[str] = []   # "<finding id> <field>" of every shortened cell of the current build_pdf run
_ITEM_SPLIT = re.compile(r"(?<=[,;|、；\n])")


def _cell_max(res) -> float:
    try:
        return float(((getattr(res, "cfg", None) or {}).get("report") or {}).get("pdf_cell_max_pt") or CELL_MAX_PT)
    except (TypeError, ValueError):
        return CELL_MAX_PT


def _height(markup: str, style, width: float) -> float:
    return Paragraph(markup, style).wrap(width, 1e6)[1]


def _fit_items(items: list[str], style, width: float, max_h: float, note) -> tuple[str, int]:
    """Longest prefix of items (ready markup) whose paragraph + note(n_left) is at most max_h -> (markup, items kept).
    Binary search, so at most ~log2(n) wraps. Keeps at least nothing: the note alone is returned when item 1 is too tall."""
    full = "".join(items)
    if _height(full, style, width) <= max_h:
        return full, len(items)
    lo, hi = 0, len(items) - 1                       # invariant: lo fits (0 = note only), hi + 1 does not
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if _height("".join(items[:mid]) + note(len(items) - mid), style, width) <= max_h:
            lo = mid
        else:
            hi = mid - 1
    return "".join(items[:lo]) + note(len(items) - lo), lo


def _fit_text(text: str, style, width: float, max_h: float, zh: bool, where: str = "") -> str:
    """Markup of a plain-text cell that is at most max_h tall. Short text is returned as _t(text) without measuring
    (normal reports stay byte-identical); long text is cut at an item boundary (, ; | 、 newline), never inside a word."""
    text = "" if text is None else str(text)
    if len(text) <= _FAST_CHARS and text.count("\n") <= _FAST_LINES:
        return _t(text)
    if _height(_t(text), style, width) <= max_h:
        return _t(text)
    pieces = [p for p in _ITEM_SPLIT.split(text) if p]
    if len(pieces) < 8 or max(len(p) for p in pieces) > 400:      # no usable separators: fixed-size chunks
        pieces = [text[i:i + 80] for i in range(0, len(text), 80)]

    def note(n_left: int) -> str:
        left = sum(len(p) for p in pieces[len(pieces) - n_left:])
        msg = (f" …（此欄過長，PDF 報告只列前段，後面約 {left} 字元未列；完整內容見 Excel 追蹤表與 findings json）" if zh else
               f" ... (too long for the PDF report: about {left} more characters not shown; full text in the Excel tracker "
               f"and findings json)")
        return f'<font color="#C62828">{_t(msg)}</font>'

    markup, _kept = _fit_items([_t(p) for p in pieces], style, width, max_h, note)
    _SHORTENED.append(where)
    return markup


def _finding_block(f, S, W, bm, res, by_id):
    zh = _zh(res)
    cw, mh = W - 24 * mm - 6, _cell_max(res)          # right column text width (3 pt padding each side), cell height limit
    head = Paragraph(f'{_badge(f.severity, f.status)} <b>{f.id}</b>  {_t(_ft(f, zh))}', S["h3"])
    kv = [("Rule", f"{_W.rule_name(f.rule)} ({f.rule})" if zh else f.rule), ("Page", f"{f.page or '?'}  {f.page_title}"),
          ("RefDes", ", ".join(f.refdes)), ("Nets", ", ".join(f.nets[:12]) + (" ..." if len(f.nets) > 12 else "")),
          ("Pins", ", ".join(f.pins)), ("Detail", _W.render(f)[1] if zh else f.detail)]
    if f.evidence and f.category in ("CONN", "BOM"):
        kv.append(("Evidence", "  |  ".join(f"{k}: {v}" for k, v in f.evidence.items())))
    data = [[Paragraph(f"<b>{k}</b>", S["cell"]), Paragraph(_fit_text(v, S["cell"], cw, mh, zh, f"{f.id} {k}"), S["cell"])]
            for k, v in kv if v]
    if f.category in ("DRC", "CONN", "NETRULE") and f.nets:
        mem = [m for m in (_net_members(res, n) for n in f.nets[:3]) if m]
        if mem:
            data.append([Paragraph("<b>Net members</b>", S["cell"]),
                         Paragraph(_fit_text("\n".join(mem), S["cell"], cw, mh, zh, f"{f.id} Net members"), S["cell"])])
    if f.related:
        rel = [f'{_link(i, i)} {_t(_ft(by_id[i], zh))}' for i in f.related if i in by_id]
        links = "<br/>".join(rel)
        if len(rel) > _FAST_LINES and _height(links, S["cell"], cw) > mh:        # cut between links, never inside one
            def _more(n_left: int) -> str:
                return f'<font color="#C62828">{_t(f"…（另有 {n_left} 筆相關項目未列）" if zh else f"... ({n_left} more related findings not shown)")}</font>'
            links, _n = _fit_items([r + "<br/>" for r in rel], S["cell"], cw, mh, _more)
            _SHORTENED.append(f"{f.id} Related")
        data.append([Paragraph("<b>Related</b>", S["cell"]), Paragraph(links, S["cell"])])
    if zh and f.rule in _RULES_ZH:
        data.append([Paragraph("<b>Why / check</b>", S["cell"]),
                     Paragraph(_fit_text(_RULES_ZH[f.rule][3], S["cell"], cw, mh, zh, f"{f.id} Why"), S["cell"])])
    elif f.rule in RULE_HELP:
        data.append([Paragraph("<b>Why / check</b>", S["cell"]),
                     Paragraph(_fit_text(RULE_HELP[f.rule], S["cell"], cw, mh, zh, f"{f.id} Why"), S["cell"])])
    t = _grid(data, [24 * mm, W - 24 * mm], header=False)
    # long groups may exceed one page: only keep short blocks together
    items = [bm, head, t, Spacer(1, 3)]
    return [KeepTogether(items)] if sum(len(str(x)) for x in kv) < 1500 else items
