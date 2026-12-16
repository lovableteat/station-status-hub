"""TP and Coupon review switches (owner 2026-12-11, Coupon switch design v2 r10).

A switch that is OFF no longer hides anything: a review row whose RefDes list is non-empty and lies wholly inside the excludable set
is shown as INFO ("不作為審核依據", no reply needed). The tool severity is never changed; the effective severity is worked out per
review row by ONE function (judge) that the compare (Excel, annotated PDF, summary report, home page counts) and the review page
(list, need-reply count, dual viewer, downloaded Excel) all call.

Sets:
  coupon C_s (per side s): a part whose symbol / PART_NAME / VALUE holds the word COUPON (config coupon.name_regex), AND that side has
      a good BOM (bom_state "ok"), AND that BOM does not list it. No or a bad BOM: no coupon on that side.
  X (excludable for Coupon): r in P_A or P_B; on every side where r is a part, r is in that side's C; r in neither side's loaded BOM.
  T (TP): every RefDes of both netlists, both BOMs and every review row (held ones included) that matches the TP RefDes regex of
      this compare (cross_design.test_points.refdes_regex, else the built-in one).
Both sets are written to the run snapshot ("coupon", "tp", "downgrade_version"); the review page uses only the snapshot for a run
that has downgrade_version, never the netlist, BOM or config file of today.
"""
from __future__ import annotations

import re

from .findings import scope_refs

COUPON_REGEX_DEFAULT = r"(?i)(?<![A-Z0-9])COUPON(?![A-Z0-9])"
BOM_RATIO_DEFAULT = 0.9
DOWNGRADE_VERSION = 1
REASONS = ("TP", "Coupon")
SEV_RANK = {"INFO": 0, "WARN": 1, "ERROR": 2}
PREFIX_RX = re.compile(r"^〔(?:TP|Coupon) 開關關閉，原 (?:ERROR|WARN)〕")
_RD = re.compile(r"^[A-Za-z][A-Za-z0-9_\-]*$")


def prefix(reason: str, tool_sev: str) -> str:
    """The Excel 說明 marker of a downgraded row."""
    return f"〔{reason} 開關關閉，原 {tool_sev}〕" if reason in REASONS else ""


def strip_prefix(text: str) -> str:
    """Remove only the tool's own leading marker (never any other 〔〕 text)."""
    return PREFIX_RX.sub("", text or "", count=1)


# ---------------------------------------------------------------- coupon recognition (compare time only)
def coupon_cfg(cfg: dict) -> tuple[str, float]:
    c = (cfg or {}).get("coupon") or {}
    rx = c.get("name_regex")
    try:
        ratio = float(c.get("bom_ratio_min", BOM_RATIO_DEFAULT))
    except (TypeError, ValueError):
        ratio = BOM_RATIO_DEFAULT
    return (COUPON_REGEX_DEFAULT if rx is None else str(rx)), ratio


def compile_regex(text: str) -> tuple[re.Pattern | None, str]:
    """(pattern, "") or (None, reason): a pattern that does not compile or matches the empty string recognises nothing."""
    try:
        rx = re.compile(text)
    except (re.error, TypeError) as e:
        return None, f"Coupon 名稱規則無法使用（{e}）"
    if rx.search("") is not None:
        return None, "Coupon 名稱規則會匹配空字串"
    return rx, ""


def _texts(d, rd: str) -> list[str]:
    p = d.parts.get(rd)
    if p is None:
        return []
    out = [p.primitive or ""] + [str((p.props or {}).get(k, "")) for k in ("PART_NAME", "VALUE")]
    pr = d.primitives.get(p.primitive)
    if pr is not None:
        out += [getattr(pr, "name", "") or "", str((getattr(pr, "props", None) or {}).get("PART_NAME", "")),
                str((getattr(pr, "props", None) or {}).get("VALUE", ""))]
    return out


def name_match(rx: re.Pattern, texts: list[str]) -> bool:
    """Only a match longer than zero counts."""
    return any(m.end() > m.start() for t in texts if t for m in rx.finditer(t))


def bom_state(d, ratio_min: float) -> tuple[str, str]:
    """("none" | "invalid" | "ok", reason). Valid: loaded, at least one RefDes, no BOM_QTY_MISMATCH / BOM_DUP_REFDES record, no parser
    skip of kind a / b / c (parsers/bom_skips.py), and at least ratio_min of the BOM RefDes are parts of this side's netlist."""
    if d.bom is None:
        return "none", ""
    refs = set(d.bom)
    if not refs:
        return "invalid", "BOM 沒有位置號"
    qty = sum(1 for r, _ in (d.bom_problems or []) if r == "BOM_QTY_MISMATCH")
    dup = sum(1 for r, _ in (d.bom_problems or []) if r == "BOM_DUP_REFDES")
    if qty or dup:
        return "invalid", f"BOM 解析記錄有 {qty} 筆數量不符、{dup} 筆位置號重複"
    names = {"a": "料號或層級空白但有位置號文字的列", "b": "讀不出的位置號字樣", "c": "停止讀取後還有位置號的列"}
    sk = [f"{names[k]} {v['n']} 筆" for k, v in sorted((d.bom_skips or {}).items()) if k in names and v.get("n")]
    if sk:
        return "invalid", "BOM 解析器略過：" + "、".join(sk)
    ratio = len(refs & set(d.parts)) / len(refs)
    if ratio < ratio_min:
        return "invalid", f"BOM 位置號對到線路圖只有 {ratio:.1%}（門檻 {ratio_min:.0%}）"
    return "ok", ""


def coupon_side(d, rx: re.Pattern | None, state: str) -> tuple[set[str], set[str]]:
    """(C_s, name matches the BOM lists = placed, never a coupon)."""
    if rx is None:
        return set(), set()
    hits = {rd for rd in d.parts if name_match(rx, _texts(d, rd))}
    placed = {rd for rd in hits if d.bom is not None and rd in d.bom}
    return (hits - placed if state == "ok" else set()), placed


def excludable(a, b, ca: set[str], cb: set[str]) -> list[str]:
    pa, pb = set(a.parts), set(b.parts)
    ba, bb = set(a.bom or {}), set(b.bom or {})
    out = []
    for r in ca | cb:
        if (r in pa or r in pb) and (r not in pa or r in ca) and (r not in pb or r in cb) and r not in ba and r not in bb:
            out.append(r)
    return sorted(out)


def coupon_block(a, b, cfg: dict, tp_on: bool, coupon_on: bool) -> tuple[dict, list[str]]:
    """The snapshot "coupon" block and the run warnings of design 3.1 points 4 to 6."""
    rx_text, ratio = coupon_cfg(cfg)
    rx, why = compile_regex(rx_text)
    warn = [f"{why}，這次不辨識任何 Coupon。"] if why else []
    st, reason, sets, placed = {}, {}, {}, {}
    for s, d in (("a", a), ("b", b)):
        st[s], reason[s] = bom_state(d, ratio)
        sets[s], placed[s] = coupon_side(d, rx, st[s])
        if st[s] == "none":
            warn.append(f"{d.label} 版沒有 BOM，這一版不辨識 Coupon。")
        elif st[s] == "invalid":
            warn.append(f"{d.label} 版 BOM 無效（{reason[s]}），這一版不辨識 Coupon。")
    x = excludable(a, b, sets["a"], sets["b"])
    if not coupon_on:
        warn.append(f"Coupon 開關關閉：這次認定 Coupon {a.label} 版 {len(sets['a'])} 顆、{b.label} 版 {len(sets['b'])} 顆。")
    block = {"schema": 1, "regex": rx_text, "regex_ok": rx is not None, "bom_a": st["a"], "bom_b": st["b"],
             "bom_reason_a": reason["a"], "bom_reason_b": reason["b"], "bom_ratio_threshold": ratio, "excludable": x,
             "a": sorted(sets["a"]), "b": sorted(sets["b"]), "bom_placed_a": sorted(placed["a"]),
             "bom_placed_b": sorted(placed["b"]), "tp_review": bool(tp_on), "coupon_review": bool(coupon_on)}
    return block, warn


def tp_regex(cfg: dict) -> str:
    from .checks.passive_cmp import DEFAULT as _PCD
    return (((cfg or {}).get("cross_design") or {}).get("test_points") or {}).get("refdes_regex") \
        or _PCD["test_points"]["refdes_regex"]


def tp_block(cfg: dict, a, b, row_refs) -> dict:
    """The snapshot "tp" block: T over both netlists, both BOMs and every review row (held rows included)."""
    text = tp_regex(cfg)
    try:
        rx = re.compile(text)
    except re.error:
        return {"schema": 1, "regex": text, "refdes": []}
    pool = set(a.parts) | set(b.parts) | set(a.bom or {}) | set(b.bom or {}) | {r for r in row_refs if r}
    return {"schema": 1, "regex": text, "refdes": sorted(r for r in pool if rx.match(r))}


# ---------------------------------------------------------------- the one judge
def judge(tool_sev: str, rule: str, refs, e_t, e_c, protected) -> tuple[str, str]:
    """(effective severity, reason "TP" / "Coupon" / ""). Only an ERROR / WARN row of a rule that is not protected, whose RefDes
    list is non-empty and wholly inside E_T | E_C, goes down to INFO; any RefDes in E_C makes the reason Coupon."""
    refs = [r for r in (refs or []) if r]
    if not refs or rule in protected or tool_sev not in ("ERROR", "WARN"):
        return tool_sev, ""
    if all(r in e_t or r in e_c for r in refs):
        return "INFO", ("Coupon" if any(r in e_c for r in refs) else "TP")
    return tool_sev, ""


def sets_of(snap: dict | None, tp_on: bool, coupon_on: bool) -> tuple[frozenset, frozenset]:
    """E_T, E_C from a NEW snapshot (downgrade_version present); an invalid block gives the empty set."""
    e_t = frozenset() if tp_on else frozenset(valid_list((snap or {}).get("tp"), "refdes") or ())
    e_c = frozenset() if coupon_on else frozenset(valid_list((snap or {}).get("coupon"), "excludable") or ())
    return e_t, e_c


def valid_list(block, key: str) -> list[str] | None:
    """The RefDes list of a snapshot block, or None when the block / list is missing or not a list of RefDes strings."""
    if not isinstance(block, dict):
        return None
    v = block.get(key)
    if not isinstance(v, list) or not all(isinstance(r, str) and _RD.match(r) for r in v):
        return None
    return v


def max_sev(sevs) -> str | None:
    sevs = [s for s in sevs if s in SEV_RANK]
    return max(sevs, key=SEV_RANK.get) if sevs else None


# ---------------------------------------------------------------- compare time
def apply_rows(rows, e_t, e_c, protected) -> dict:
    """Judge every (not held) review row in place: row.severity -> effective, row.tool_severity / row.dg_reason set.
    Returns {"TP": n, "Coupon": n}."""
    n = {"TP": 0, "Coupon": 0}
    for r in rows:
        r.tool_severity = r.severity
        sev, why = judge(r.severity, r.rule, scope_refs(r), e_t, e_c, protected)
        r.dg_reason = why
        if why:
            r.severity = sev
            n[why] += 1
    return n


def apply_findings(findings, rows) -> None:
    """A grouped Finding counts with the highest effective severity of its rows (design 3.4 point 3). Only a Finding ALL of whose
    rows went down changes; f.tool_severity keeps the tool value."""
    by_gid: dict[str, list] = {}
    for r in rows:
        by_gid.setdefault(r.gid, []).append(r)
    for f in findings:
        rs = by_gid.get(f.id)
        if not rs or not any(getattr(r, "dg_reason", "") for r in rs):
            continue
        eff = max_sev(r.severity for r in rs)
        if eff and eff != f.severity and SEV_RANK.get(eff, 9) < SEV_RANK.get(f.severity, -1):
            f.tool_severity = f.severity
            f.severity = eff


def run_lines(n: dict, tp_on: bool, coupon_on: bool) -> list[str]:
    out = []
    if not tp_on and n.get("TP"):
        out.append(f"TP 開關關閉：{n['TP']} 列只涉及測試點的結果降為 INFO，不需回覆。")
    if not coupon_on and n.get("Coupon"):
        out.append(f"Coupon 開關關閉：{n['Coupon']} 列只涉及 Coupon（或 Coupon 加測試點）的結果降為 INFO，不需回覆。")
    return out


def state_line(tp_on: bool, coupon_on: bool, run_id: str = "", when: str = "") -> str:
    """The line every output file carries (design 3.6 point 8)."""
    s = f"TP：{'列入審查' if tp_on else '降為 INFO'}；Coupon：{'列入審查' if coupon_on else '降為 INFO'}"
    if run_id:
        s += f"；比對識別碼 {run_id[:8]}"
    if when:
        s += f"；比對時間 {when}"
    return s


# ---------------------------------------------------------------- review page
def base_severity(d: dict) -> str:
    """The judge input of a stored row: the original severity when the compare itself downgraded it for TP / Coupon, else the
    stored one (a -GP downgrade is a rule decision of the compare and stays)."""
    dg = d.get("比對時降級")
    if isinstance(dg, dict) and dg.get("原因") in REASONS and dg.get("原嚴重度"):
        return dg["原嚴重度"]
    return d.get("嚴重度") or ""


# rule -> shown-list length from which a row stored before 2026-12-14 may lack parts (ground nets were cut at 8; a renamed net was
# cut at 6 and never named a part that exists on one revision only, so no length proves it complete)
CUT_ROWS = {"GROUND_ISLAND": 8, "NET_RENAMED": 0}
FULL_REFS = "判定位置號"                     # stored row field: findings.scope_refs of the row, for rules that show a cut list


def refs_of(d: dict) -> list[str]:
    """Every RefDes a stored row speaks about, for "are all of them X". [] = not known to be complete: nothing is lowered or hidden."""
    full = d.get(FULL_REFS)
    if isinstance(full, list) and full:
        return [str(r) for r in full if r]
    refs = [r.strip() for r in str(d.get("RefDes") or "").split(",") if r.strip()]
    lim = CUT_ROWS.get(d.get("規則") or "")
    return [] if lim is not None and len(refs) >= lim else refs


class LiveJudge:
    """Review page: the effective severity of every stored row of ONE run under the current switches, from that run's snapshot."""

    def __init__(self, snap: dict | None, tp_on: bool, coupon_on: bool, cfg: dict, protected):
        self.tp_on, self.coupon_on, self.protected = tp_on, coupon_on, protected
        snap = snap or {}
        self.new = "downgrade_version" in snap
        self.notes: list[str] = []
        self.tp_rx = None
        if self.new:
            tp_list = valid_list(snap.get("tp"), "refdes")
            c_list = valid_list(snap.get("coupon"), "excludable")
            self.e_t = frozenset() if tp_on or tp_list is None else frozenset(tp_list)
            self.e_c = frozenset() if coupon_on or c_list is None else frozenset(c_list)
            if not tp_on and tp_list is None:
                self.notes.append("這次比對的 TP 清單讀不到，要重新比對一次 TP 開關才會生效。")
            if not coupon_on and c_list is None:
                self.notes.append("這次比對的 Coupon 清單讀不到，要重新比對一次 Coupon 開關才會生效。")
            self.coupon = snap.get("coupon") if isinstance(snap.get("coupon"), dict) else None
        else:                                    # a run of an earlier version: TP by today's regex (as before), no Coupon
            self.e_t, self.e_c, self.coupon = frozenset(), frozenset(), None
            if not tp_on:
                try:
                    self.tp_rx = re.compile(tp_regex(cfg))
                except re.error:
                    self.tp_rx = None
            if not coupon_on:
                self.notes.append("這次比對是舊版本跑的，沒有 Coupon 清單，要重新比對一次 Coupon 開關才會生效。")

    def __call__(self, d: dict) -> tuple[str, str]:
        tool = base_severity(d)
        refs = refs_of(d)
        e_t = self.e_t
        if self.tp_rx is not None:
            e_t = frozenset(r for r in refs if self.tp_rx.match(r))
        return judge(tool, d.get("規則") or "", refs, e_t, self.e_c, self.protected)

    def coupon_line(self) -> str:
        """Design 3.6 point 7: shown above the list while the Coupon switch is off."""
        if self.coupon_on or not self.coupon:
            return ""
        c = self.coupon
        def side(s, lab):
            stt = c.get(f"bom_{s}")
            if stt == "none":
                return f"{lab} 沒有 BOM，未辨識"
            if stt == "invalid":
                return f"{lab} BOM 無效，未辨識"
            return f"{lab} {len(c.get(s) or [])} 顆"
        x = valid_list(c, "excludable")
        return (f"本次比對認定 Coupon：{side('a', 'A 版')}、{side('b', 'B 版')}，"
                f"可降級位置號 {len(x) if x is not None else 0} 個。")


def output_switches(snap: dict | None) -> tuple[bool, bool]:
    """(TP on, Coupon on) the output files of a run were written with. A run of an earlier version: both on (the real database
    held 16 such runs, all with TP on; Coupon did not exist)."""
    sw = (snap or {}).get("switches")
    if isinstance(sw, dict):
        return bool(sw.get("tp_review", True)), bool(sw.get("coupon_review", True))
    return True, True
