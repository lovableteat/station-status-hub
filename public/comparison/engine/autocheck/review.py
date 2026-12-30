"""RD replies to the tracking rows: the names the pages and the CLI have always used, on top of review_store.py (2026-12-09).

What changed underneath (QA audit F1 / F2, spec QD01..QD08): a reply no longer belongs to a compare NAME. Every compare is a run with
its own id, rows, drawings and tracker; replies belong to a scope (one board's line of review) and to the engineering content of the
finding. `run` in every function below is a RUN ID (review.runs()[i]["run"]); the name "<A>_vs_<B>" is only what the reader sees.
The file is <folder of the configured review.db>/review_v2.db; the old review.db is read once to build it and never written again.

Reply fields = the yellow Excel columns: 處置 / 負責人 / 預計版次 / 備註 / 填寫日期 (auto).
"""
from __future__ import annotations

import datetime as _dt
from . import livestate, review_store as rs
from . import wording_zh
from .downgrade import HIDE, KEEP, kept
import io
import os
import re
from copy import copy, deepcopy
from pathlib import Path

from .review_store import Refused  # noqa: F401  (the pages catch it)

REPLY_FIELDS = rs.REPLY_FIELDS
DATE_FIELD = rs.DATE_FIELD
STATIC = Path(__file__).resolve().parent.parent / "static"


def store(db: Path) -> Path:
    """The file replies live in now, next to the configured one. Built from the old file the first time it is asked for (drawings of
    old compares are copied only for the real file, never for a throw-away one of a test)."""
    db = Path(db)
    new = db.with_name("review_v2.db" if db.name == "review.db" else f"{db.stem}_v2{db.suffix}")
    if not new.exists() and db.exists():
        rs.migrate(db, new, None if os.environ.get("AUTOCHECK_REVIEW_DB") else STATIC)
    return new


def _now() -> str:
    return _dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# first import = when this AutoCheck process (Streamlit UI) started; runs stored before it are from an earlier session
PROCESS_STARTED = _now()


def stale_note(run_info: dict, started: str | None = None) -> str:
    """Warning text when the shown run was produced before this UI was started (else "")."""
    upd = run_info.get("updated") or ""
    if not upd or upd >= (started or PROCESS_STARTED):       # same fixed format: string order = time order
        return ""
    return (f"#### 這是 {upd[:16]} 的舊結果，要看最新的請先到左側「AutoCheck 比對」按「開始檢查」\n"
            "這份結果在這次開啟 AutoCheck 之前就產生了。重跑不會洗掉已填的處置與回覆；"
            "「看圖」連到的也是那次產生的框選線路圖。")


def sheet_of_page(sidecar: dict | None) -> dict[int, int]:
    """physical page of ONE annotated PDF (index pages counted) -> the schematic page number to show for it. First the
    sheet number printed in that page's own title block (sidecar printed_sheet, 2026-12-10); else the page map, where
    exactly one schematic page claims the page AND the page was found by proof (override / sheet / title), not by a title
    seen somewhere in the text or by "page N is the N-th page". A sidecar written before 2026-12-10 has neither field:
    its page map is used as it was."""
    sc = sidecar or {}
    ev = sc.get("page_evidence")
    back: dict[int, int | None] = {}
    for sch, phys in (sc.get("page_map") or {}).items():
        if isinstance(phys, int) and not isinstance(phys, bool) and str(sch).isdigit():
            ok = ev is None or ev.get(str(sch)) in ("override", "sheet", "title")
            back[phys] = None if phys in back or not ok else int(sch)
    out = {p: n for p, n in back.items() if n}
    for phys, n in (sc.get("printed_sheet") or {}).items():
        if str(phys).isdigit() and isinstance(n, int) and not isinstance(n, bool):
            out[int(phys)] = n
    return out


def sheet_pages(sidecar: dict | None) -> dict:
    """key -> schematic page number (the number the RD reads on the drawing) of the page a row is placed on, for ONE
    annotated PDF: sheet_of_page of the row's physical page, never computed by subtracting the index pages. A row on a page
    without a proven number gets none and the UI says "PDF 第 N 頁" instead (owner 2026-12-09: 第 72 頁 on screen, Sheet 36
    on the drawing; 2026-12-10: "頁碼要正確")."""
    back = sheet_of_page(sidecar)
    out = {}
    for key, info in ((sidecar or {}).get("rows") or {}).items():
        page = (info or {}).get("pdf_page")
        if isinstance(page, int) and back.get(page):
            out[key] = back[page]
    return out


RULEFILE_RECORD = rs.RULEFILE_RECORD


def undetermined(d: dict) -> bool:
    """v0.6.0: a row of a rule-file rule that could not be judged (INFO whatever the rule's severity; the one row that stands for the
    results undetermined only for want of a BOM is one too)."""
    from .rulefile.engine import UNDET
    rec = d.get(RULEFILE_RECORD)
    return isinstance(rec, dict) and rec.get("state") == UNDET and d.get("嚴重度") == "INFO"


def condition_moved(d: dict) -> bool:
    """No reply now, and the newest earlier one was made under another SKU column / BOM source (rulefile_marks)."""
    return bool(not d.get("版次") and d.get("歷史") and d["歷史"][0].get("判定條件不同"))


def rulefile_marks(rows: list[dict]) -> int:
    """v0.6.0, spec 5.5 on the rows of load(): why each earlier reply of a rule-file row was not kept (h["原因"]), and for a kept reply
    whose values moved the two texts side by side (d["規則檔已變"]). Nothing is decided here: a reply is kept exactly when the row's
    fingerprint is the one it was typed for (review_store.fingerprint takes the four steps of the spec for such a row).
    Returns how many rows have no reply now and an earlier one made under another SKU column / BOM source (the first-page line)."""
    mine = [d for d in rows if isinstance(d.get(RULEFILE_RECORD), dict)]
    if not mine:
        return 0
    from .rulefile import replies as rr
    n = 0
    for d in mine:
        cur = d[RULEFILE_RECORD]
        new = {(cur["rule"], *cur["key"]): cur}
        for h in d.get("歷史") or []:
            old = (h.get("當時") or {}).get(RULEFILE_RECORD)
            if isinstance(old, dict):
                m = rr.compare(old, new)
                h["原因"] = rr.why(m)
                h["判定條件不同"] = m.cond
        was = (d.pop("回覆當時", None) or {}).get(RULEFILE_RECORD)
        if isinstance(was, dict) and d.get("版次"):
            m = rr.compare(was, new)
            if m.changed:
                d["規則檔已變"] = {"回覆當時": was.get("text", ""), "這次": cur.get("text", ""), "說明": rr.CHANGED_ZH}
        n += condition_moved(d)
    return n

SUPERSEDED = "被規則檔取代"          # row field: the rule-file rule that stands for this (held) row

def row_dict(row, n: int, pdf_page, pdf_page_a=None, centre=None, centre_a=None, rowno: dict | None = None,
             boxed=None, sheet=None, sheet_a=None) -> dict:
    """TrackRow -> the tool-side columns of the Excel 追蹤表 (same names). "PDF 頁 A" (2026-10-20) = page of the
    same key in the A-side annotated PDF, None when A has no PDF or the part is not in A (NEW parts).
    B-full (2026-10-27): "父項" = 項次 of the root-cause row (None = top level), "父項 Key" its tracking key,
    "子項" = 項次 list of the rows grouped under this one. rowno: key -> 項次 of the whole run. "PDF 框" = whether the
    B-side annotated PDF carries a box for this row (None = no PDF): a row that is boxed on the drawing is never folded
    away in the web table (owner 2026-10-27 12:13: "#2 #3 沒有在下面秀出來")."""
    rowno = rowno or {}
    # links: the root-cause links before downgrade.hide_rows took out the ones to rows that this compare does not list
    parent, children = getattr(row, "links", None) or (getattr(row, "parent", "") or "", getattr(row, "children", None) or [])
    kids = [rowno[k] for k in children if k in rowno]
    _zh = wording_zh.render(row)      # display wording (2026-12-03); the tool text is kept in 說明原文 / 細節原文
    return {"項次": n, "追蹤 Key": row.key, "群組 ID": row.gid, "類別": row.category, "規則": row.rule,
            "嚴重度": row.severity, "狀態": row.status, "頁": row.page, "頁名": row.page_title,
            "父項": rowno.get(parent) if parent else None, "父項 Key": parent, "子項": kids, "PDF 框": boxed,
            "RefDes": ", ".join(row.refdes), "Pin": ", ".join(row.pins), "Net": ", ".join(row.nets),
            "說明 (工具)": _zh[0], "細節 (工具)": _zh[1], "說明原文": row.title, "細節原文": row.detail, "關聯 ID": ", ".join(row.related),
            "PDF 頁": pdf_page, "PDF 目的地": row.dest, "PDF 頁 A": pdf_page_a,
            # schematic page number of that physical page on each drawing (2026-12-09, sheet_pages); display only,
            # jumps keep using the physical page
            "圖頁": sheet if pdf_page else None, "圖頁 A": sheet_a if pdf_page_a else None,
            # box centre [x, y] in pt from the page top-left (None = no box): explicit zoom in the 並排 viewer
            "PDF 中心": centre, "PDF 中心 A": centre_a,
            # owner 2026-12-10 live filter: True = hidden by the compare-time settings, not in that compare's Excel / PDF
            "比對時隱藏": bool(getattr(row, "held", False)),
            **({"比對時隱藏原因": row.dg_reason} if getattr(row, "held", False) and getattr(row, "dg_reason", "") in HIDE else {}),
            # owner 2026-12-11: a compare-time downgrade (-GP D+) keeps the reply: what the row was before it, for the fingerprint
            "比對時降級": _dg_original(row),
            # 2026-12-14: the parts the TP / Coupon / Power switches judge by, when RefDes above shows only the first of them
            **({"判定位置號": list(row.refdes_all)} if getattr(row, "refdes_all", None) else {}),
            # v0.6.0: a row of a rule-file rule carries what an old reply is compared with (rulefile/replies.record, spec 5.5)
            **({RULEFILE_RECORD: row.evidence["rulefile"]} if isinstance((getattr(row, "evidence", None) or {}).get("rulefile"), dict) else {}),
            # v0.5.5: no switch takes this row down to INFO (downgrade.KEEP); not part of the reply fingerprint
            **({KEEP: True} if kept(row) else {}),
            # v0.6.0 stage C: a row a rule of the rule file superseded (held; rulepool.live_hidden shows it when that rule is off)
            **({SUPERSEDED: _by} if (_by := ((getattr(row, "evidence", None) or {}).get("rulefile_superseded") or {}).get("by")) else {})}


def _dg_original(row):
    """比對時降級 of one row: a TP / Coupon / Power downgrade of this compare (owner 2026-12-11, same field and fingerprint rule as -GP:
    the reply fingerprint stays the one of the row at its tool severity), else the -GP D+ record, else None. A power row that was INFO
    already has nothing to record (the page works its mark out again), so its -GP record stays."""
    from .rulefile import host as _rfh
    ev = getattr(row, "evidence", None) or {}
    exc, rep = ev.get(_rfh.EXC_KEY), ev.get(_rfh.REP_KEY)
    # v0.6.0 stage C: a mark of the rule file in front of the detail (host.lower / host.note_replaced) is not part of what was
    # found. The fingerprint is the one of the row without it, so a reply given before the rule file had the exception or the
    # replacing rule stays, and one given under it stays when it goes. The text is taken from the ROW (a row of a group has its
    # own detail), with the mark cut off.
    marked = isinstance(exc, dict) or isinstance(rep, dict)
    detail = _rfh.unmarked(row.detail) if marked else row.detail

    def under(sev: str) -> tuple[str, str]:
        """(severity, detail) the fingerprint is made of: when the row also carries a -GP record, the ones BEFORE -GP, as without
        the rule file (re-check 2026-12-23 N-5)."""
        gp = _gp_original(sev, detail, row.rule)
        return (gp["原嚴重度"], gp.get("原細節原文", detail)) if isinstance(gp, dict) and gp.get("原嚴重度") else (sev, detail)
    if isinstance(exc, dict) and exc.get("was") in ("ERROR", "WARN"):
        sev, text = under(exc["was"])
        return {"原嚴重度": sev, "原細節原文": text, "原因": f"規則檔例外 {exc.get('id', '')}"}
    why = getattr(row, "dg_reason", "")
    if why and getattr(row, "tool_severity", "") in ("ERROR", "WARN"):
        return {"原嚴重度": row.tool_severity, "原細節原文": detail, "原因": why}
    if isinstance(rep, dict):
        sev, text = under(row.severity)
        return {"原嚴重度": sev, "原細節原文": text, "原因": f"已有規則檔規則 {rep.get('by', '')} 取代"}
    return _gp_original(row.severity, row.detail, row.rule)


def _gp_original(severity: str, detail: str, rule: str):
    from .checks import gp_suffix
    return gp_suffix.original(severity, detail, rule)


def sync_run(db: Path, run: str, a_label: str, b_label: str, rows: list, pdf_pages: dict, pdf_url: str,
             pdf_pages_a: dict | None = None, pdf_url_a: str = "", centres: dict | None = None,
             centres_a: dict | None = None, boxed: dict | None = None, sheets: dict | None = None,
             sheets_a: dict | None = None, *, manifest: dict | None = None, input_changed: list | None = None,
             refdes_a=(), refdes_b=(), run_id: str | None = None, files: dict | None = None, finish: bool = True,
             snapshot: dict | None = None, lookup: tuple[int, str] | None = None, other: dict | None = None) -> dict:
    """Store one compare as a NEW run (run = the compare name "<A>_vs_<B>"); nothing of an earlier run is touched.
    manifest = review_store.manifest() of the input files: only identical input continues an existing review by itself, anything else
    waits for the reader's decision on the review page. finish=False: the caller still has files to write and calls finish() itself.
    other = livestate.py: switch -> {"on", "rows"} of the second run with that switch the other way, merged into the stored rows.
    Returns {run_id, scope_id, state, reason}."""
    pa, ce, cea, bx = pdf_pages_a or {}, centres or {}, centres_a or {}, boxed or {}
    sh, sha = sheets or {}, sheets_a or {}
    rowno = {r.key: n for n, r in enumerate(rows, 1)}
    data = [row_dict(r, n, pdf_pages.get(r.key), pa.get(r.key), ce.get(r.key), cea.get(r.key), rowno, bx.get(r.key), sh.get(r.key),
                     sha.get(r.key)) for n, r in enumerate(rows, 1)]
    if other:
        livestate.merge(data, {sw: {"on": o["on"], "rows": [row_dict(r, 0, None) for r in o["rows"]]} for sw, o in other.items()}, rs.fingerprint)
    got = rs.register_run(store(db), run, a_label, b_label, data, manifest or {}, input_changed=input_changed or None,
                          refdes_a=refdes_a, refdes_b=refdes_b, run_id=run_id, snapshot=snapshot, lookup=lookup)
    if finish:
        rs.finish_run(store(db), got["run_id"], pdf_url, pdf_url_a or "", files)
    return got


def finish(db: Path, run: str, pdf_url: str = "", pdf_url_a: str = "", files: dict | None = None, xlsx: Path | None = None) -> None:
    """Every file of the run is written: record the drawings (files = file name -> sha256) and its tracker, the run is complete."""
    rs.finish_run(store(db), run, pdf_url, pdf_url_a or "", files, xlsx.name if xlsx else "", xlsx.read_bytes() if xlsx else None)


def store_xlsx(db: Path, run: str, xlsx: Path) -> None:
    """Keep the generated tracker of a run that has none yet (a run's own files never change afterwards)."""
    with rs._db(store(db), write=True) as con:
        blob = xlsx.read_bytes()
        con.execute("UPDATE runs SET xlsx=?, xlsx_name=?, xlsx_sha=? WHERE run_id=? AND xlsx IS NULL", (blob, xlsx.name, rs._sha(blob), run))


def _info(i: dict) -> dict:
    return {"run": i["run_id"], "scope": i["scope_id"], "name": i["name"], "a_label": i["a_label"], "b_label": i["b_label"],
            "updated": (i["updated"] or "")[:19], "pdf_url": i["pdf_url"], "pdf_url_a": i["pdf_url_a"], "state": i["state"],
            "status": i["status"], "pdf_state": i["pdf_state"], "snapshot": i.get("snapshot") or {},
            "dir_a": ((i.get("manifest") or {}).get("a") or {}).get("dir", ""), "dir_b": ((i.get("manifest") or {}).get("b") or {}).get("dir", "")}


def run_info(db: Path, run: str) -> dict | None:
    """One run by id (also one that is not the newest of its review any more), shaped as an entry of runs()."""
    if not run or not store(db).exists():
        return None
    i = rs.run_info(store(db), run)
    return _info(i) if i else None


def runs(db: Path) -> list[dict]:
    """The newest run of every review (scope), newest first. An older run stays readable through run_info()."""
    if not store(db).exists():
        return []
    return [x for x in (run_info(db, s["run_id"]) for s in rs.scopes(store(db))) if x]


def last_key(db: Path, run: str) -> str:
    """Tracking key the RD last viewed in 並排瀏覽 ("" when none); kept per review."""
    i = run_info(db, run)
    return rs.last_key(store(db), i["scope"]) if i else ""


def set_last_key(db: Path, run: str, key: str) -> None:
    if i := run_info(db, run):
        rs.set_last_key(store(db), i["scope"], key)


def load(db: Path, run: str) -> list[dict]:
    """Rows of ONE run in 項次 order, tool columns + reply columns (+ 指紋 / 版次 / 舊回覆 / 歷史, see review_store.load)."""
    out = rs.load(store(db), run) if store(db).exists() else []
    for d in out:
        d.setdefault("PDF 頁 A", None)                      # rows synced before 2026-10-20
        d.setdefault("圖頁", None)                         # rows synced before 2026-12-09: no schematic page number
        d.setdefault("圖頁 A", None)
        d.setdefault("PDF 中心", None)
        d.setdefault("PDF 中心 A", None)
        d.setdefault("父項", None)                         # rows synced before 2026-10-27 (B-full)
        d.setdefault("父項 Key", "")
        d.setdefault("子項", [])
        d.setdefault("PDF 框", None)
        d.setdefault("比對時隱藏", False)
    rulefile_marks(out)
    return out


def filled(d: dict) -> bool:
    """Does this row count as answered? A reply typed before the upgrade and not confirmed since does not."""
    return rs.counts_as_filled(d)


def replies(db: Path, run: str) -> dict[str, dict]:
    """key -> reply fields of the rows of that run that have one (the reply for the row's own engineering content)."""
    return replies_of(load(db, run))


def replies_of(rows: list[dict]) -> dict[str, dict]:
    return {d["追蹤 Key"]: {f: d[f] for f in REPLY_FIELDS + [DATE_FIELD, "回覆來源", "批次編號"]} for d in rows if d["版次"]}


def raised(rows: list[dict]) -> dict[str, tuple[str, str]]:
    """key -> (severity at the time of the last reply, that reply in words) of every row that is higher now and has no reply since. rows =
    load() or LiveView.rows()."""
    from .downgrade import base_severity
    out = {}
    for d in rows:
        was = d[livestate.UP] if livestate.UP in d else livestate.raised({**d, "工具嚴重度": base_severity(d)})
        if was:
            h = d["歷史"][0]
            out[d["追蹤 Key"]] = was, "，".join(x for x in (h["處置"], h["備註"], h["負責人"], h[DATE_FIELD]) if x)
    return out


def mark_raised(wb, up: dict[str, tuple[str, str]]) -> None:
    """Proposal v0.5.5 section 10 in the workbook: a note on 嚴重度 of every row of raised(), and their number in 統計. A note of an earlier
    call goes when its row has been answered since."""
    from openpyxl.comments import Comment
    from .report import xlsx_safe
    from .report.xlsx_tracker import UP_LINE
    ws, n = wb["追蹤表"], 0
    col = {ws.cell(1, j).value: j for j in range(1, ws.max_column + 1)}
    up = {xlsx_safe.key_text(k): v for k, v in up.items()}
    for i in range(2, ws.max_row + 1):
        c, got = ws.cell(i, col["嚴重度"]), up.get(ws.cell(i, col["追蹤 Key"]).value)
        if got and c.value in ("ERROR", "WARN"):
            c.comment = Comment(xlsx_safe.key_text(f"{UP_NOTE}：回覆當時是 {got[0]}，請重新確認。當時的回覆：{got[1]}"[:800]), "AutoCheck")
            n += 1
        elif c.comment and c.comment.text.startswith(UP_NOTE):
            c.comment = None
    for row in wb["統計"].iter_rows(max_col=2) if "統計" in wb.sheetnames else ():
        if row[0].value == UP_LINE:
            row[1].value = n


UP_NOTE = "級別已升"


def _blank(d: dict) -> bool:
    """A row that shows the other content of a switch and has no reply for it: the sheet still holds the reply of the content it was
    written with, which must not stand beside this one."""
    return bool(d.get(livestate.TWO)) and not d["版次"]


def reply_for(raw: dict, fp: str) -> dict | None:
    """The stored reply (REPLY_FIELDS + 版次) of ONE content of a row of load(): the compare's own or the other state of a switch.
    None = the row has no such content."""
    return next((d for d in (raw, raw.get("另一回覆") or {}) if d.get("指紋") == fp), None)


def new_batch_id() -> str:
    import uuid
    return "B" + _dt.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]


def save_batch(db: Path, run: str, changes: dict[str, dict[str, str]], base: dict[str, tuple[str, int]]) -> dict:
    """批次回覆 (2026-12-10): one transaction for every finding in `changes`, all or nothing (review_store.save_batch).
    -> {"status": "saved", "rows", "cells", "revs", "batch_id"} | {"status": "stale", "keys": [...]} (a reply moved on since the page
    was drawn: nothing written, reload) | {"status": "refused", "code"}."""
    i = run_info(db, run)
    if not i:
        return {"status": "refused", "code": "no_run"}
    bid = new_batch_id()
    try:
        got = rs.save_batch(store(db), i["scope"], run, changes, base, bid)
    except rs.Refused as e:
        if e.code == "stale":
            return {"status": "stale", "keys": e.info.get("keys", [])}
        return {"status": "refused", "code": e.code, "keys": e.info.get("keys", [])}
    return {**got, "batch_id": bid}


def save_checked(db: Path, run: str, changes: dict[str, dict[str, str]], base: dict[str, tuple[str, int]], via: str = "form") -> dict:
    """changes: key -> {field: new value}; base: key -> (指紋, 版次) as the reader's page showed them. One transaction per finding.
    -> {"saved": cells stored, "conflicts": {key: {"theirs": {field: stored value}, "rev": n}}, "refused": {key: code},
        "revs": {key: version of the reply after this call, for every finding that was stored or already held these values}}.
    A conflict or a refusal stores nothing for that finding and the caller keeps what was typed."""
    out = {"saved": 0, "conflicts": {}, "refused": {}, "revs": {}}
    i = run_info(db, run)
    for key, fields in changes.items():
        if not i or key not in base:
            out["refused"][key] = "no_run" if not i else "no_such_finding"
            continue
        try:
            r = rs.save(store(db), i["scope"], run, key, base[key][0], fields, base[key][1], via)
        except rs.Refused as e:
            out["refused"][key] = e.code
            continue
        if r["status"] in ("saved", "same"):
            out["saved"] += r.get("n", 0)
            out["revs"][key] = r["rev"]
        elif r["status"] == "conflict":
            out["conflicts"][key] = {"theirs": r["theirs"], "rev": r["rev"]}
    return out


def save(db: Path, run: str, changes: dict[str, dict[str, str]]) -> int:
    """Store over whatever is there now (scripts, tests). The pages use save_checked with the versions their reader saw.
    Returns the number of changed cells; raises Refused when a finding cannot take a reply."""
    base = {d["追蹤 Key"]: (d["指紋"], d["版次"]) for d in load(db, run)}
    got = save_checked(db, run, changes, base, "script")
    if got["refused"]:
        raise rs.Refused(next(iter(got["refused"].values())), keys=list(got["refused"]))
    return got["saved"]


def history(db: Path, run: str, limit: int = 200) -> list[dict]:
    i = run_info(db, run)
    return rs.history(store(db), i["scope"], limit) if i else []


def export_xlsx(db: Path, run: str, judge=None, state: str = "") -> tuple[str, bytes] | None:
    """The tracker workbook THIS run wrote, with the current replies filled into the yellow columns. judge = the review page's
    livestate.LiveView (or its downgrade.LiveJudge alone): the copy that is downloaded follows the CURRENT settings (嚴重度, its colour,
    說明 / 細節 and the 〔TP / Coupon 開關關閉，原 X〕 mark; a row that is not on the page's list today stays in the sheet as 「不適用」;
    Excel recalculates every formula on open); the stored blob never changes.
    A sheet whose keys do not map one to one onto the run's rows is not rewritten, and its 版本資訊 says so.
    v0.5.0: called from Streamlit's download thread, which has no session_state: run, judge and state come with the call
    (tracker_download). Rows and replies are read once, in one read transaction (review_store.load) on a connection of this
    thread, so a batch that is being stored at that moment is in the file completely or not at all."""
    from openpyxl import load_workbook
    from .report import xlsx_safe          # before any cell is written: a reply may hold a character Excel refuses (2026-12-14)
    got = rs.xlsx_of(store(db), run) if store(db).exists() else None
    if not got:
        return None
    name, blob = got
    wb = load_workbook(io.BytesIO(blob))
    rows = load(db, run)
    if judge is not None:           # design 3.6 point 8: a sheet that cannot be mapped is not produced at all
        why = relevel_sheet(wb, rows, judge, state)
        if why:
            raise ExportRefused(why)
    today = rows if judge is None else list(_today(rows, judge).values())      # each reply beside the content it was typed for
    fill_replies(wb["追蹤表"], {**{d["追蹤 Key"]: EMPTY for d in today if _blank(d)}, **replies_of(today)})
    mark_raised(wb, raised(today))
    if "無法判定" in wb.sheetnames:              # v0.6.0: the rule-file rows there carry their replies (no-op for any other sheet)
        fill_undetermined(wb["無法判定"], replies_of(today), earlier_of(today))
    if "版本資訊" in wb.sheetnames:
        ws0 = wb["版本資訊"]
        n = ws0.max_row + 1
        ws0.cell(n, 1, DOWNLOAD_NOTE)
        ws0.cell(n, 2, f"匯出時間 {_dt.datetime.now():%Y-%m-%d %H:%M:%S}；嚴重度依下載鈕畫出時的 Rule pool 設定，回覆依匯出當時")
    buf = io.BytesIO()
    xlsx_safe.save(wb, buf)
    return name, buf.getvalue()


DOWNLOAD_NOTE = "下載說明"
SWITCHED = ("群組 ID", "狀態", "頁", "頁名", "RefDes", "Pin", "Net")       # columns of the sheet that the other state of a switch may change
_COUNT = re.compile(r"^=(COUNTIFS|COUNTIF|COUNTA)\((.*追蹤表!.*)\)$")
_ROWS = re.compile(r"追蹤表!\$[A-Z]+\$(\d+):\$[A-Z]+\$(\d+)")


def _count_applicable(wb, letter: str) -> None:
    """Every count over the 追蹤表 that does not look at 嚴重度 (處置進度, 總列數, 子項, 本次筆數 per rule) leaves the rows marked 不適用 out. The ones
    that do look at it count ERROR / WARN / INFO and never see such a row. letter = the column of 嚴重度."""
    for name in ("統計", "規則說明"):
        for row in wb[name].iter_rows() if name in wb.sheetnames else ():
            for c in row:
                m = _COUNT.match(c.value) if isinstance(c.value, str) else None
                if not m or f"追蹤表!${letter}$" in c.value:
                    continue
                lo, hi = _ROWS.search(c.value).groups()
                body = m[2] + (',"<>"' if m[1] == "COUNTA" else "")
                c.value = f'=COUNTIFS({body},追蹤表!${letter}${lo}:${letter}${hi},"<>{NOT_VALID}")'


_RANGE = re.compile(r"(追蹤表!\$[A-Z]+\$\d+:\$[A-Z]+\$)(\d+)")


# what a formula holds that is no cell of the row's own sheet: text in quotes, and a cell or a range of ANOTHER sheet as a whole
# (統計!B12:C12: the lookbehind saw the "!" for B12 only and moved C12; 2026-12-23 N4)
_QUOTED = re.compile(r"""("(?:[^"]|"")*"|(?:'(?:[^']|'')+'|[^\s"'!,;()+\-*/^&=<>:]+)!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)""")


def _renumber(formula: str, i: int, j: int) -> str:
    """The formula of row i for row j: its own cells (X12, never $X$12, never a cell of another sheet) follow. Text in quotes is text:
    a part or a key that reads like a cell ("C12") stays (review 2026-12-23 F9). A name that ends in the number is no cell
    either: LOG10( in row 10."""
    move = lambda s: re.sub(rf"(?<![A-Za-z0-9_$!.])([A-Z]{{1,3}}){i}(?![\d(A-Za-z_.])", rf"\g<1>{j}", s)          # noqa: E731
    return "".join(s if n % 2 else move(s) for n, s in enumerate(_QUOTED.split(formula)))


def _drop_rows(wb, ws, gone: set[int]) -> dict[int, int]:
    """Take rows out of the 追蹤表 of a copy, close the gaps and follow in every formula: the link of a row names its own row, the counts
    of the other sheets name the last one (an empty row at the end would count as 未填). Returns old row -> new row."""
    from openpyxl.comments import Comment
    from openpyxl.utils import get_column_letter, range_boundaries
    last, at = ws.max_row, {}
    for i in range(2, last + 1):
        if i in gone:
            continue
        at[i] = j = len(at) + 2
        if i == j:
            continue
        for c in range(1, ws.max_column + 1):
            a, b = ws.cell(i, c), ws.cell(j, c)
            b.value = _renumber(a.value, i, j) if a.data_type == "f" else a.value
            b._style, b.comment = copy(a._style), Comment(a.comment.text, a.comment.author) if a.comment else None
    ws.delete_rows(len(at) + 2, len(gone))
    end = max(len(at) + 1, 2)
    if ws.auto_filter.ref:
        ws.auto_filter.ref = f"A1:{get_column_letter(range_boundaries(ws.auto_filter.ref)[2])}{end}"
    for name in ("統計", "規則說明"):
        for row in wb[name].iter_rows() if name in wb.sheetnames else ():
            for c in row:
                if isinstance(c.value, str) and c.value.startswith("="):
                    c.value = _RANGE.sub(lambda m: m[1] + str(min(int(m[2]), end)), c.value)
    return at


def _hidden_lines(wb, n: dict, opts: dict) -> None:
    """The lines 「TP 已隱藏」 / 「Coupon 已隱藏」 of 統計 by today's setting; a sheet written with the switch on, or by an earlier version, has
    none: its 版本資訊 says the number."""
    from .report.xlsx_tracker import HIDDEN_LINES
    now = {line: "0（目前列入審查）" if opts[opt] else n[why] for why, (opt, line) in HIDDEN_LINES.items()}
    for row in wb["統計"].iter_rows(max_col=2) if "統計" in wb.sheetnames else ():
        if row[0].value in now:
            row[1].value = now[row[0].value]


def tracker_download(db: Path, run: str, judge, state: str):
    """The function behind the review page's 下載 Excel button. Streamlit 1.65 calls it in a background thread without a
    ScriptRunContext: st.session_state read there is empty, so until v0.4.0 the file silently kept the switches of the compare
    (sample: 337 of 984 rows differed from the page). Everything it needs is fixed here, when the button is drawn; the judge is
    a copy of its own. judge = None: the stored file already has the current switches."""
    judge = deepcopy(judge)

    def make() -> bytes:
        return (export_xlsx(db, run, judge, state) or ("", b""))[1]
    return make


class ExportRefused(Exception):
    """The downloaded Excel could not follow the current settings; str(e) = why, for the page."""


NOT_VALID, VALID_COL = "不適用", "目前設定適用"       # 嚴重度 of a row that is not on today's list; the column the downloaded copy gets for it


def _today(rows: list[dict], judge) -> dict[str, dict]:
    """tracking key -> the row as the review page has it today (livestate.LiveView.rows). A bare LiveJudge changes the severity only."""
    from . import downgrade as dg
    if hasattr(judge, "rows"):
        return {d["追蹤 Key"]: d for d in judge.rows(rows)}
    out = {}
    for d in rows:
        sev, why = judge(d)
        out[d["追蹤 Key"]] = {**d, "嚴重度": sev, "降級": why, "工具嚴重度": dg.base_severity(d), livestate.OFF: ""}
    return out


def sheet_line(rows: list[dict]) -> str:
    """How the Excel of a compare and today's list differ in rows, for the page and for 版本資訊. rows = LiveView.rows(...)."""
    sheet = [d for d in rows if not d.get("比對時隱藏")]
    out = {t: n for t, k in (("測試點", "tp"), ("Coupon", "coupon")) if (n := sum(1 for d in sheet if d[livestate.HID] == k))}
    left = len(sheet) - sum(out.values())
    off, more = sum(1 for d in sheet if d[livestate.OFF]) - sum(out.values()), sum(1 for d in rows if d.get("比對時隱藏") and not d[livestate.OFF])
    if not off and not more and not out:
        return ""
    return ((f"Excel 比對當時 {len(sheet)} 列，{'、'.join(f'{t} 的 {n} 列' if t.isascii() else f'{t}的 {n} 列' for t, n in out.items())}不列出，剩 {left} 列" if out else
             f"Excel 的列數跟比對當時一樣（{len(sheet)} 列）")
            + (f"，其中 {off} 列目前設定下不適用，嚴重度寫「{NOT_VALID}」，不算進統計" if off else "")
            + (f"；審查頁另有 {more} 筆不在這份 Excel，重跑比對後才會有" if more else "") + "。")


PDF_LINE = "輸出資料夾的標註 PDF 不會跟著開關改，框色、說明和索引頁都是比對當時的設定；要一致請重跑比對。"


def relevel_check(db: Path, run: str, judge) -> str:
    """"" when export_xlsx(db, run, judge) can rewrite the sheet, else why not (the page disables the download and says so)."""
    from openpyxl import load_workbook
    got = rs.xlsx_of(store(db), run) if store(db).exists() else None
    if not got:
        return "這次比對沒有存 Excel"
    return relevel_sheet(load_workbook(io.BytesIO(got[1])), load(db, run), judge, "")


_TAG = re.compile(f"^【(?:{wording_zh.FIX}|{wording_zh.ASK}|{wording_zh.FYI})】")        # the action tag only; other 【】 is content


def relevel_sheet(wb, rows: list[dict], judge, state: str) -> str:
    """Rewrite 嚴重度 / 說明 (工具) / 細節 (工具) of the 追蹤表 copy by the current settings and add the column 目前設定適用. The numbers of the rows
    stay: they and the links point at the drawings of the compare. Only the rows that the TP and the Coupon switch do not list are
    taken out (owner 2026-12-23), every other row stays. "" = done, else why nothing was changed (the
    design's abort rules: header missing, a key twice in the sheet, a sheet key the run does not have)."""
    from copy import copy
    from openpyxl.utils import get_column_letter, range_boundaries
    from . import downgrade as dg
    from .report.xlsx_safe import key_text
    from .report.xlsx_tracker import SEV_FILL
    ws = wb["追蹤表"]
    col = {str(ws.cell(1, j).value).strip(): j for j in range(1, ws.max_column + 1) if ws.cell(1, j).value}
    if not all(h in col for h in ("追蹤 Key", "嚴重度", "說明 (工具)")):
        return "追蹤表少了 追蹤 Key / 嚴重度 / 說明 (工具) 欄"
    byk = {key_text(d["追蹤 Key"]): d for d in rows}
    seen: dict[str, int] = {}
    for i in range(2, ws.max_row + 1):
        k = ws.cell(i, col["追蹤 Key"]).value
        if not k:
            continue
        if k in seen:
            return f"追蹤 Key {k} 在表裡出現兩次"
        if k not in byk:
            return f"追蹤 Key {k} 不在這次比對的資料裡"
        seen[k] = i
    for k in seen:
        if dg.base_severity(byk[k]) not in dg.SEV_RANK:
            return f"追蹤 Key {k} 沒有工具嚴重度"
    now = {key_text(k): d for k, d in _today(rows, judge).items()}
    live = hasattr(judge, "rows")
    if live:
        _hidden_lines(wb, judge.hidden(list(now.values())), judge.opts)
        if gone := {i for k, i in seen.items() if now[k][livestate.HID] in livestate.BY_SWITCH.values()}:
            at = _drop_rows(wb, ws, gone)
            seen = {k: at[i] for k, i in seen.items() if i in at}
    vcol = ws.max_column + 1 if live else 0
    if live:
        h, like = ws.cell(1, vcol, VALID_COL), ws.cell(1, col["嚴重度"])
        h.font, h.fill, h.border, h.alignment = copy(like.font), copy(like.fill), copy(like.border), copy(like.alignment)
        ws.column_dimensions[get_column_letter(vcol)].width = 12
        if ws.auto_filter.ref:
            ws.auto_filter.ref = f"A1:{get_column_letter(vcol)}{range_boundaries(ws.auto_filter.ref)[3]}"
        _count_applicable(wb, get_column_letter(col["嚴重度"]))
    for k, i in seen.items():
        was, d = byk[k], now[k]
        c = ws.cell(i, col["說明 (工具)"])
        text = dg.strip_prefix(str(c.value or ""))
        if any(d.get(h) != was.get(h) for h in ("說明原文", "細節原文", *SWITCHED)):                  # the other state of a switch (livestate.py)
            raw = text == was.get("說明原文") != was.get("說明 (工具)")                                # config wording.mode raw
            bare = text == _TAG.sub("", was.get("說明 (工具)") or "") != was.get("說明 (工具)")         # config wording.tag false
            text = d["說明原文"] if raw else d.get("說明 (無標記)") or ""
            text = _TAG.sub("", text) if bare else text
            if "細節 (工具)" in col:
                ws.cell(i, col["細節 (工具)"]).value = d["細節原文"] if raw else d["細節 (工具)"]
            for h in SWITCHED:
                if h in col:
                    ws.cell(i, col[h]).value = d.get(h) or ""
        if d["降級"]:
            text = dg.prefix(d["降級"], d["工具嚴重度"]) + text
        c.value = text
        s, sev = ws.cell(i, col["嚴重度"]), NOT_VALID if d[livestate.OFF] else d["嚴重度"]
        s.value = sev
        s.fill = SEV_FILL.get(sev, SEV_FILL["INFO"])
        if live:
            v = ws.cell(i, vcol, "否" if d[livestate.OFF] else "是")
            v.font, v.border, v.alignment = copy(s.font), copy(s.border), copy(s.alignment)
    wb.calculation.fullCalcOnLoad = True
    if state:
        ws0 = wb["版本資訊"]
        ws0.cell(6, 1, "審核開關")
        ws0.cell(6, 2, f"{state}；下載時間 {_dt.datetime.now():%Y-%m-%d %H:%M:%S}（下載時依目前設定重寫）")
        if live:
            n = ws0.max_row + 1
            ws0.cell(n, 1, VALID_COL)
            ws0.cell(n, 2, (sheet_line(list(now.values())) or "每一列在目前設定下都適用。") + PDF_LINE)
    return ""


def locked(info: dict | None) -> str:
    """Why the run takes no replies right now ("" = it does), as a sentence for the reader."""
    if not info:
        return "找不到這次比對"
    if info["status"] == "invalid_input":
        return "比對進行中輸入檔被換過，這次結果不能填回覆，請重新比對"
    if info["status"] == "incomplete":
        return "這次比對沒有跑完，不能填回覆，請重新比對"
    if info["state"] == "pending":
        return "先在頁面上方決定這次比對要接續哪一次審查"
    return "" if info["state"] in ("normal", "unconfirmed") else "這次比對已經併到另一個審查，請重新整理頁面"


def candidates(db: Path, run: str) -> list[dict]:
    return rs.candidates(store(db), run)


def attach_preview(db: Path, run: str, scope: str) -> dict:
    """Also splits "gone": a reply whose rule this run's Rule pool profile hid (snapshot.rule_pool.hidden_rules) is not a problem
    that went away. gone_hidden / gone_keys_hidden count those; gone stays the total."""
    pv = rs.attach_preview(store(db), run, scope)
    info = rs.run_info(store(db), run) or {}
    snap = info.get("snapshot") or {}
    hid = {h.get("rule") for k in ("hidden_rules", "hidden_usr") for h in ((snap.get("rule_pool") or {}).get(k) or [])}
    gk = pv.get("gone_keys") or []
    pv["gone_keys_hidden"] = [k for k in gk if k.split("|", 1)[0] in hid]
    pv["gone_hidden"] = len(pv["gone_keys_hidden"])
    return pv


def attach(db: Path, run: str, scope: str, token: str) -> dict:
    return rs.attach(store(db), run, scope, token)


def decide_new(db: Path, run: str) -> None:
    rs.decide_new(store(db), run)


def confirm_board(db: Path, run: str) -> None:
    if i := run_info(db, run):
        rs.confirm_board(store(db), i["scope"])


def confirm_replies(db: Path, run: str, keys: list[str] | None = None) -> int:
    i = run_info(db, run)
    return rs.confirm_replies(store(db), i["scope"], keys) if i else 0


def old_file_drift(db: Path) -> dict:
    """Replies written into the OLD file since the upgrade (an old AutoCheck still in use); {} = none."""
    return rs.old_file_drift(Path(db), store(db))


REFUSED_ZH = {"scope_pending": "這次比對還沒決定要接續哪一次審查，先在頁面上方選好才能填", "scope_merged": "這次比對已經併到另一個審查，請重新整理頁面",
              "run_incomplete": "這次比對沒有跑完，不能填回覆，請重新比對", "run_invalid_input": "這次比對進行中輸入檔被換過，結果不可靠，請重新比對",
              "no_such_finding": "這一筆在這次比對裡已經不是同一個內容，請重新整理頁面", "run_not_in_scope": "頁面上的資料已經過期，請重新整理頁面",
              "no_scope": "找不到這個審查，請重新整理頁面", "no_run": "找不到這次比對，請重新整理頁面", "lost_race": "同時有另一個儲存，請再按一次"}


def refused_zh(code: str) -> str:
    return REFUSED_ZH.get(code, f"沒有儲存（{code}）")


def fill_replies(ws, rep: dict[str, dict]) -> int:
    """Write replies into the 追蹤表 sheet by matching the 追蹤 Key column. Returns rows filled.
    The sheet holds keys as xlsx_safe.key_text writes them (a control character Excel refuses is spelled out).
    Column positions come from the sheet's OWN header row, not from xlsx_tracker.COL: export_xlsx fills a workbook stored
    when the run was made, whose columns may predate a later layout change (2026-10-27: 父項 inserted; QA)."""
    from .report.xlsx_safe import key_text
    rep = {key_text(k): v for k, v in rep.items()}
    col = {str(ws.cell(1, j).value).strip(): j for j in range(1, ws.max_column + 1) if ws.cell(1, j).value}
    missing = [h for h in ["追蹤 Key", *REPLY_FIELDS, DATE_FIELD] if h not in col]
    if missing:
        raise ValueError(f"追蹤表 header lacks {missing}")
    # 批次回覆 (2026-12-10): two columns at the right end, added when the stored workbook has none; still one line per finding
    last = ws.max_row
    for h in SOURCE_COLS:
        if h not in col:
            j = max(col.values()) + 1
            src = ws.cell(1, col[DATE_FIELD])
            c = ws.cell(1, j, h)
            c.font, c.fill, c.border, c.alignment = copy(src.font), copy(src.fill), copy(src.border), copy(src.alignment)
            ws.column_dimensions[c.column_letter].width = 11
            col[h] = j
    n = 0
    for i in range(2, last + 1):
        k = ws.cell(i, col["追蹤 Key"]).value
        if not k:
            continue
        r = rep.get(k)
        src_ = (r or {}).get("回覆來源") or ""
        ws.cell(i, col["回覆來源"]).value = SOURCE_ZH.get(src_ or "INDIVIDUAL") if r and r is not EMPTY else None
        ws.cell(i, col["批次編號"]).value = ((r or {}).get("批次編號") or None) if src_ == "BATCH" else None
        if not r:
            continue
        for f in REPLY_FIELDS + [DATE_FIELD]:
            ws.cell(i, col[f]).value = r.get(f) or None
        n += 1
    return n


EARLIER = "先前回覆"                                        # sheet 無法判定, rule-file rows only (v0.6.0)


def earlier_of(rows: list[dict]) -> dict[str, str]:
    """v0.6.0: tracking key -> the earlier replies of a rule-file row as one text, newest first, each with why it was not kept."""
    out = {}
    for d in rows:
        if isinstance(d.get(RULEFILE_RECORD), dict) and d.get("歷史"):
            out[d["追蹤 Key"]] = "\n".join(
                "｜".join(x for x in (h.get("處置") or "", h.get("負責人") or "", h.get("備註") or "", h.get(DATE_FIELD) or "",
                                      h.get("原因") or "") if x) for h in d["歷史"])
    return out


def fill_undetermined(ws, rep: dict[str, dict], earlier: dict[str, str]) -> int:
    """v0.6.0: the replies of the rule-file rows on sheet 無法判定 (those rows are on the review page, not on 追蹤表). Only a sheet
    that has the reply columns is touched: xlsx_tracker adds them when the compare has such a row, so a compare without a rule file
    and every workbook stored before keep the sheet they had. Rows of the built-in rules are never written."""
    from . import severity
    from .report.xlsx_safe import key_text
    col = {str(ws.cell(1, j).value).strip(): j for j in range(1, ws.max_column + 1) if ws.cell(1, j).value}
    if any(h not in col for h in ["追蹤 Key", "規則", *REPLY_FIELDS, DATE_FIELD, EARLIER]):
        return 0
    rep, earlier, n = {key_text(k): v for k, v in rep.items()}, {key_text(k): v for k, v in earlier.items()}, 0
    for i in range(2, ws.max_row + 1):
        k = ws.cell(i, col["追蹤 Key"]).value
        if not k or not str(ws.cell(i, col["規則"]).value or "").startswith(severity.RULEFILE):
            continue
        r = rep.get(k) or {}
        for f in REPLY_FIELDS + [DATE_FIELD]:
            ws.cell(i, col[f]).value = r.get(f) or None
        ws.cell(i, col[EARLIER]).value = earlier.get(k) or None
        n += bool(rep.get(k))
    return n


EMPTY = {f: "" for f in REPLY_FIELDS + [DATE_FIELD]}       # fill_replies: empty the yellow cells of this row
SOURCE_COLS = ("回覆來源", "批次編號")
SOURCE_ZH = {"INDIVIDUAL": "個別", "BATCH": "批次"}

def view_hint(cfg: dict) -> str:
    a = cfg.get("annotate", {}) or {}
    if str(a.get("jump", "fitr")).lower() == "fitr":
        return ("點 Excel 的 PDF 欄或這裡的「看圖」，Chrome 會依你的視窗大小自動縮放，問題點落在畫面中間附近，"
                "任何螢幕都不用調。Chrome 要先設定「在 Chrome 中開啟 PDF」(chrome://settings/content/pdfDocuments)。")
    h = (a.get("view_hint") or "").strip()
    return (f"最佳觀看設定：{h}。在這個設定下，點 Excel 的 PDF 欄或這裡的「看圖」，問題點會落在畫面正中間；"
            "其他螢幕設定也一定在畫面內，只是會偏離中央。") if h else ""
