"""TP, Coupon and Power review switches (owner 2026-12-11, Coupon switch design v2 r10; Power: owner 2026-12-16).

v0.5.5 (owner 2026-12-23 「不勾選的情況下也不顯示」, for test points and, asked the same day, for coupons): with the TP or the Coupon switch
OFF a row wholly on test points / coupons is not listed anywhere (Excel, annotated PDF, report, page and its counts), only counted:
「已隱藏 N 筆」. It stays in the review database with its reply, like a row of a rule switch that is off (hide_rows below,
livestate.LiveView), and comes back when the switch goes on. A row that no switch may lower (KEEP) or of a protected rule stays listed,
and so does every row the tool calls an ERROR (owner 2026-12-23 14:33 「判成短路就是 ERROR」, after review F7: two supplies shorted at
test points only were hidden with the rest). Power parts are not hidden: their switch lists the rows as INFO (owner, the same answer).

What a switch acts on: a review row whose RefDes list is non-empty and lies wholly inside the excludable set. The tool severity is never
changed; reason and effective severity are worked out per review row by ONE function (judge) that the compare (Excel, annotated PDF,
summary report, home page counts) and the review page (list, need-reply count, dual viewer, downloaded Excel) all call.

Sets:
  coupon C_s (per side s): a part whose symbol / PART_NAME / VALUE holds the word COUPON (config coupon.name_regex), AND that side has
      a good BOM (bom_state "ok"), AND that BOM does not list it. No or a bad BOM: no coupon on that side.
  X (excludable for Coupon): r in P_A or P_B; on every side where r is a part, r is in that side's C; r in neither side's loaded BOM.
  T (TP): every RefDes of both netlists, both BOMs and every review row (held ones included) that matches the TP RefDes regex of
      this compare (cross_design.test_points.refdes_regex, else the built-in one).
Both sets are written to the run snapshot ("coupon", "tp", "downgrade_version"); the review page uses only the snapshot for a run
that has downgrade_version, never the netlist, BOM or config file of today.

Power parts (owner 2026-12-16 「位號 P 開頭的都扔到 INFORM，獨立標示是 Power 件」, v0.5.2): until v0.5.1 a row wholly on power-section parts
was left out of the compare. Now it stays, is INFO while the Power switch is off (the default, also without a Rule pool profile, so
the command line and the main page give the same list) and carries its own mark, also when it was INFO already. Class Power below is
the one test; its settings are the snapshot block "power". A row of mixed parts, a row without parts and a row of a protected rule
(other than BOM_NI_CONFLICT, which the Power filter has always covered) keep their severity. So does a rule of POWER_KEEP."""
from __future__ import annotations

import re

from .findings import scope_refs

COUPON_REGEX_DEFAULT = r"(?i)(?<![A-Z0-9])COUPON(?![A-Z0-9])"
BOM_RATIO_DEFAULT = 0.9
DOWNGRADE_VERSION = 1
REASONS = ("TP", "Coupon", "Power")
HIDE = ("TP", "Coupon")                     # reasons whose rows are not listed; Power: listed as INFO
SEV_RANK = {"INFO": 0, "WARN": 1, "ERROR": 2}
PREFIX_RX = re.compile(r"^〔(?:(?:TP|Coupon) 開關關閉，原 (?:ERROR|WARN)|Power 件(?:，原 (?:ERROR|WARN))?)〕")
_RD = re.compile(r"^[A-Za-z][A-Za-z0-9_\-]*$")
# The letters that only power-section parts carry (owner 2026-12-16, after a scan of 197 real DSN files): the whole letter group must
# be one of them, so connectors (PJ), PCIe slots (PCIE), CPU sockets (P0 / P1), PLD, PLED, PWRBTN and ground pads (PAD) are not power
# parts. Neither is PB: a power bead on one board we have, a push button on others. Some boards put the rail in front of the letter
# (P33R10, PADC8, PVTTU1): the same parts. Same text as config/default.yaml compare.power_parts.refdes_regex (tests/test_power_info.py).
POWER_REGEX = r"^P(?:AD|VTT|\d{2})?(?:C|CE|R|L|U|Q|D|EC|FB|F|TC|G|JP|SP)\d"
# A part the BOM buys and the schematic does not have is a mismatch of the two inputs, not a misread voltage: an inductor missing there
# is a rail that does not come up (owner 2026-12-16, after GPT's advice). Judged like any other part, no Power mark.
POWER_KEEP = ("BOM_REF_NOT_IN_NETLIST",)
# v0.5.5 (proposal section 4): a re-wired pin of class E1 to E4 (checks/rewire.py: power against ground, another power net, a powered pin
# left open), or one whose BOM and drawing disagree, says "keep" in its evidence; the review page finds it in the stored row under KEEP.
# No switch (TP, Coupon, Power) takes such a row down to INFO or out of the lists.
KEEP = "不自動降級"
POWER_REGEX_OLD = r"^P[A-Z]{1,3}\d"          # the built-in pattern until v0.5.1: what a compare of that time left out


def prefix(reason: str, tool_sev: str) -> str:
    """The Excel 說明 marker of a downgraded row."""
    if reason == "Power":                   # also on a row that was INFO already: the owner wants them told apart
        return f"〔Power 件，原 {tool_sev}〕" if tool_sev in ("ERROR", "WARN") else "〔Power 件〕"
    return f"〔{reason} 開關關閉，原 {tool_sev}〕" if reason in REASONS else ""


def live_mark(reason: str, tool_sev: str) -> str:
    """The same marker on the review page, where the switches act at once."""
    if reason == "Power":
        return "〔Power 件，不用回覆" + (f"；原 {tool_sev}" if tool_sev in ("ERROR", "WARN") else "") + "〕"
    return f"〔{reason} 開關關閉，不用回覆；原 {tool_sev}〕" if reason in REASONS else ""


POWER_LISTS = {s: live_mark("Power", s).strip("〔〕") for s in ("ERROR", "WARN")}     # the filter text behind each number of the review page


def is_power_list(q: str) -> bool:
    """The list filter holds the text of one of those numbers: the list is then exactly the rows that were counted."""
    return (q or "").strip().upper() in {t.upper() for t in POWER_LISTS.values()}


def power_mark(o) -> str:
    """The Power marker of a TrackRow / Finding, "" for any other: what the drawings' notes and the PDF report put in front of the text."""
    return prefix("Power", getattr(o, "tool_severity", "")) if getattr(o, "dg_reason", "") == "Power" else ""


def kept(o) -> bool:
    """A Finding / TrackRow that no switch may lower (KEEP)."""
    return bool((getattr(o, "evidence", None) or {}).get("keep"))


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


# ---------------------------------------------------------------- power parts (owner 2026-12-16)
def power_block(cfg: dict, shipped: dict, include: bool, part_on: bool = True, net_on: bool = True) -> dict:
    """The snapshot "power" block: the pattern, which rules count as part / BOM rules, the pattern per protected rule, the rules that are
    never lowered, the two switches as they act (the master switch off turns both off)."""
    from .rulepool import PROTECTED_RULES, power_regex_for, power_scope
    pc, sp = (((c.get("compare") or {}).get("power_parts") or {}) for c in (cfg or {}, shipped or {}))
    rules = set(pc.get("rules") or [])
    if "PART_SYMBOL_CHANGED" in rules:
        rules.add("SPEC_SOURCE_CONFLICT")          # same family (2026-12-08); kept out of default.yaml
    names = sorted(rules & PROTECTED_RULES & set(sp.get("rules") or []))
    prot = {r: power_regex_for(r, cfg, shipped) for r in names}
    both = {s: {r: power_regex_for(r, dict(cfg or {}, rule_pool={"protected_power_scope": s}), shipped) for r in names} for s in ("default", "custom")}
    return {"schema": 1, "regex": str(pc.get("refdes_regex") or ""), "part_rules": sorted(rules), "protected": prot, "keep": sorted(POWER_KEEP),
            "part_review": bool(include and part_on), "net_review": bool(include and net_on),
            # v0.5.2: the advanced switch acts at once too. Groups and root causes of the compare stay as "protected" made them
            "scope": power_scope(cfg or {}), "protected_by_scope": both}


class Power:
    """The power-part test of ONE run, from its "power" block. switches = (part / BOM changes, net / voltage checks) listed for review?
    None = the state of the compare itself. ok False = the block cannot be read: nothing is a power part then.
    scope = the advanced switch of today (protected_power_scope); None, or a block that holds one pattern only = as the compare had it."""

    def __init__(self, block, protected, switches: tuple[bool, bool] | None = None, scope: str | None = None):
        b = block if isinstance(block, dict) else {}
        by = b.get("protected_by_scope")
        if scope and isinstance(by, dict) and isinstance(by.get(scope), dict):       # not a section (damaged) = as the compare had it
            b = dict(b, protected=by[scope])
        self.part_on, self.net_on = switches or (bool(b.get("part_review")), bool(b.get("net_review")))
        self.protected, self.ok, self.rx, self.prot = protected, False, None, {}
        self.part_rules, self.keep = frozenset(), frozenset()
        try:
            self.part_rules, self.keep = frozenset(b["part_rules"]), frozenset(b.get("keep") or ())
            self.rx = re.compile(b["regex"]) if b["regex"] else None
            self.prot = {r: re.compile(t) for r, t in (b.get("protected") or {}).items() if t}
            self.ok = True
        except (KeyError, TypeError, AttributeError, re.error):
            self.rx, self.prot = None, {}

    def only(self, rule: str, refs) -> bool:
        """A row of this rule that speaks about power parts and nothing else, whatever the switches say."""
        if rule in self.keep:
            return False
        rx = self.prot.get(rule) if rule in self.protected else self.rx
        refs = [r for r in (refs or []) if r]
        return bool(refs) and rx is not None and all(rx.match(r) for r in refs)

    def __call__(self, rule: str, refs) -> bool:
        """Does this row go to INFO as a power part?"""
        return not (self.part_on if rule in self.part_rules else self.net_on) and self.only(rule, refs)


def power_switches(opts: dict) -> tuple[bool, bool]:
    """(part / BOM changes, net / voltage checks) of rulepool.options_of() as they act."""
    return bool(opts["include_power"] and opts["power_part_review"]), bool(opts["include_power"] and opts["power_net_review"])


def power_text(sw: tuple[bool, bool]) -> str:
    part, net = sw
    if part == net:
        return "列入審查" if part else "降為 INFO"
    return f"零件/BOM {'列入審查' if part else '降為 INFO'}、接線/電壓 {'列入審查' if net else '降為 INFO'}"


# ---------------------------------------------------------------- the one judge
def judge(tool_sev: str, rule: str, refs, e_t, e_c, protected, power: Power | None = None, keep: bool = False) -> tuple[str, str]:
    """(effective severity, reason "Power" / "TP" / "Coupon" / ""). Power parts first (class Power), never together with the other two:
    a row of power parts and test points keeps its severity. Then only a row of a rule that is not protected and whose RefDes list is
    non-empty, WARN or INFO (an INFO row is not listed either; an ERROR always is): wholly inside E_T = "TP", also when a test point is
    a coupon too; wholly inside E_T | E_C = "Coupon". keep = never (KEEP)."""
    if keep:
        return tool_sev, ""
    if power is not None and tool_sev in SEV_RANK and power(rule, refs):
        return "INFO", "Power"
    refs = [r for r in (refs or []) if r]
    if not refs or rule in protected or tool_sev not in SEV_RANK or tool_sev == "ERROR":
        return tool_sev, ""
    if all(r in e_t for r in refs):
        return "INFO", "TP"
    if all(r in e_t or r in e_c for r in refs):
        return "INFO", "Coupon"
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
def apply_rows(rows, e_t, e_c, protected, power: Power | None = None) -> dict:
    """Judge every (not held) review row in place: row.severity -> effective, row.tool_severity / row.dg_reason set.
    Returns {"TP": n, "Coupon": n, "Power": n} and, with power rows, "Power_from": {tool severity: n}."""
    n = {"TP": 0, "Coupon": 0, "Power": 0}
    was = {}
    for r in rows:
        r.tool_severity = r.severity
        sev, why = judge(r.severity, r.rule, scope_refs(r), e_t, e_c, protected, power, kept(r))
        r.dg_reason = why
        if why:
            if why == "Power":
                was[r.severity] = was.get(r.severity, 0) + 1
            r.severity = sev
            n[why] += 1
    return dict(n, Power_from=was) if was else n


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
        if all(getattr(r, "dg_reason", "") == "Power" for r in rs):      # the mark of the PDF report, also when nothing went down
            f.dg_reason, f.tool_severity = "Power", f.severity
        eff = max_sev(r.severity for r in rs)
        if eff and eff != f.severity and SEV_RANK.get(eff, 9) < SEV_RANK.get(f.severity, -1):
            f.tool_severity = f.severity
            f.severity = eff


_GROUP_COUNT = {"STUFF_CHANGED": " part(s) ", "PART_SYMBOL_CHANGED": " symbol/value change(s)"}      # grouping.py: the titles that count parts


def hide_rows(findings, rows) -> tuple[list, list, list, list]:
    """(findings listed, findings not listed, rows listed, rows not listed) once the rows are judged: a row whose reason is in HIDE is not
    listed. The rows keep key, number of the others, severity of the tool and text, so a reply stays with its row. A finding all of whose
    rows are gone goes with them; a group that loses some parts shows the ones it still has. A row whose root cause is not listed stands
    alone in the output files; a row that is not listed keeps its own parent. The review database keeps every link as it was
    (row.links, review.row_dict), so the root cause is back on the page once the switch is on again (review 2026-12-23 F8: the
    cleared links were stored); the page leaves out the ones that point at a row it does not list (livestate.LiveView.rows)."""
    from copy import copy
    gone = [r for r in rows if getattr(r, "dg_reason", "") in HIDE]
    if not gone:
        return findings, [], rows, []
    off = {r.key for r in gone}
    left = [r for r in rows if r.key not in off]
    for r in left:
        r.links = (r.parent, list(r.children))
        r.children = [k for k in r.children if k not in off]
        r.parent = "" if r.parent in off else r.parent
    for r in gone:
        r.held = True
    here, out, hidden = {r.gid for r in left}, [], []
    parts: dict[str, set] = {}
    for r in gone:
        parts.setdefault(r.gid, set()).update(r.refdes)
    for f in findings:
        if f.id not in parts:
            out.append(f)
        elif f.id not in here:
            hidden.append(f)
        else:
            tail = _GROUP_COUNT.get(f.rule)
            if tail:
                lost, was, f = parts[f.id], f, copy(f)
                f.refdes = [r for r in was.refdes if r not in lost]
                f.title = was.title.replace(f": {len(was.refdes)}{tail}", f": {len(f.refdes)}{tail}", 1)
                f.detail = "\n".join(x for x in was.detail.split("\n") if re.split(r"[ :.]", x, maxsplit=1)[0] not in lost)
                h = copy(was)
                h.refdes = [r for r in was.refdes if r in lost]
                hidden.append(h)
            out.append(f)
    return out, hidden, left, gone


def run_lines(n: dict, tp_on: bool, coupon_on: bool) -> list[str]:
    out = []
    if not tp_on and n.get("TP"):
        out.append(f"TP 開關關閉：已隱藏 {n['TP']} 筆只涉及測試點的結果（ERROR 照列），Excel、標註 PDF 和審查頁都不列；Rule pool 打開「測試點」就會列回來。")
    if not coupon_on and n.get("Coupon"):
        out.append(f"Coupon 開關關閉：已隱藏 {n['Coupon']} 筆只涉及 Coupon{' ' if tp_on else '（或 Coupon 加測試點）'}的結果（ERROR 照列），Excel、標註 PDF 和審查頁都不列；"
                   "Rule pool 打開「Coupon」就會列回來。")
    if n.get("Power"):
        was = n.get("Power_from") or {}
        out.append(f"Power 件：{n['Power']} 列只涉及電源區零件（位號 PC、PR、PL、PU、PQ 等）的結果列為 INFO，標「Power 件」，不需回覆。"
                   f"原本是 ERROR {was.get('ERROR', 0)} 列、WARN {was.get('WARN', 0)} 列、INFO {was.get('INFO', 0)} 列。"
                   "「BOM 有、線路圖沒有的位置號」不在內，電源件也照原本的嚴重度。"
                   "要照原本的嚴重度審查：Rule pool 打開「Power 料」，或命令列加 --include-power。")
    return out


def state_line(tp_on: bool, coupon_on: bool, run_id: str = "", when: str = "", power: tuple[bool, bool] | None = None, more: str = "",
               hidden: dict | None = None) -> str:
    """The line every output file carries (design 3.6 point 8). power None = a run before v0.5.2 (its power parts were left out).
    hidden = {"TP": n, "Coupon": n}: how many rows are not listed.
    more = livestate.switch_text: the -GP and PC capacitor switches (downloaded copy only)."""
    s = "；".join(f"{name}：" + ("列入審查" if on else "不列出" + (f"（已隱藏 {hidden[name]} 筆）" if hidden and name in hidden else ""))
                 for name, on in (("TP", tp_on), ("Coupon", coupon_on)))
    if power is not None:
        s += f"；Power 件：{power_text(power)}"
    if more:
        s += f"；{more}"
    if run_id:
        s += f"；比對識別碼 {run_id[:8]}"
    if when:
        s += f"；比對時間 {when}"
    return s


# ---------------------------------------------------------------- review page
def base_severity(d: dict) -> str:
    """The judge input of a stored row: the original severity when the compare itself downgraded it for TP / Coupon / Power, else the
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

    def __init__(self, snap: dict | None, tp_on: bool, coupon_on: bool, cfg: dict, protected, power: tuple[bool, bool] | None = None,
                 scope: str | None = None):
        """power = power_switches() of the current settings; None = as the compare had them. A run before v0.5.2 has no "power" block:
        its power parts stay hidden or shown as they were (rulepool.live_hidden), nothing is lowered or marked."""
        self.tp_on, self.coupon_on, self.protected = tp_on, coupon_on, protected
        snap = snap or {}
        self.new = "downgrade_version" in snap
        self.notes: list[str] = []
        self.power = Power(snap["power"], protected, power, scope) if self.new and "power" in snap else None
        if self.power is not None and not self.power.ok:
            self.notes.append("這次比對的 Power 件設定讀不到，Power 件照原本的嚴重度列出；要重新比對一次開關才會生效。")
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
        return judge(tool, d.get("規則") or "", refs, e_t, self.e_c, self.protected, self.power, bool(d.get(KEEP)))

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
                f"目前不列出的位置號 {len(x) if x is not None else 0} 個。")


def output_switches(snap: dict | None) -> tuple[bool, bool]:
    """(TP on, Coupon on) the output files of a run were written with. A run of an earlier version: both on (the real database
    held 16 such runs, all with TP on; Coupon did not exist)."""
    sw = (snap or {}).get("switches")
    if isinstance(sw, dict):
        return bool(sw.get("tp_review", True)), bool(sw.get("coupon_review", True))
    return True, True


def output_hides(snap: dict | None, reason: str) -> bool:
    """The output files of a run leave the rows of this reason (HIDE) out (v0.5.5). False with the switch off = an earlier version: INFO,
    listed."""
    h = (snap or {}).get("not_listed")
    return isinstance(h, dict) and isinstance(h.get(reason), int)


def output_scope(snap: dict | None, scope: str) -> bool:
    """Were the output files written with another pattern for the protected rules than today's advanced switch gives? False when both
    states have the same pattern (no pattern of their own in the config: the usual case) or the run stored only one."""
    b = (snap or {}).get("power")
    by = b.get("protected_by_scope") if isinstance(b, dict) else None
    return isinstance(by, dict) and by.get(scope) != b.get("protected")


def scope_gone(snap: dict | None, scope: str, cfg: dict) -> bool:
    """A run that stored ONE pattern per protected rule (before 2026-12-16): does today's advanced switch ask for another one? Then the page
    cannot follow it and says so. False when the run stored both, or the patterns are the same (the usual case)."""
    from .config import load_config
    from .rulepool import power_regex_for
    b = (snap or {}).get("power")
    if not isinstance(b, dict) or not isinstance(b.get("protected"), dict):
        return False
    by = b.get("protected_by_scope")
    if isinstance(by, dict) and isinstance(by.get(scope), dict):
        return False
    shipped, now = load_config(None), dict(cfg or {}, rule_pool={"protected_power_scope": scope})
    if isinstance(b.get("regex"), str):          # the run's own pattern (its config file), not the one of the page's config
        now["compare"] = dict(now.get("compare") or {}, power_parts={"refdes_regex": b["regex"]})
    return any(power_regex_for(r, now, shipped) != t for r, t in b["protected"].items())


def output_power(snap: dict | None) -> tuple[bool, bool] | None:
    """The Power switches the output files of a run were written with; None = a run before v0.5.2."""
    b = (snap or {}).get("power")
    return (bool(b.get("part_review")), bool(b.get("net_review"))) if isinstance(b, dict) else None
