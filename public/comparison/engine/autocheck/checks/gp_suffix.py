"""-GP symbol-name change, design D+ (owner 2026-12-11, ACGP-1 r11 in the ai-workspace repo).

Two revisions on different part libraries: the old symbol names mostly end in -GP, the new ones do not, so nearly every
part fired PART_SYMBOL_CHANGED WARN. With D+ on (Rule pool switch "-GP 符號名變更（疑似換零件庫）：維持 WARN" OFF), a
-GP change keeps WARN only when the tool judged a change; everything else drops to INFO in two grades:
  WARN   MPN verdict differ (both BOMs complete, no common maker part number) | suspect (BOM of one side vs symbol of the
         other, none meets) | value / size / rating judged different (passive compare) | a passive whose symbol names or
         BOM texts give two different values (known_difference, 2026-12-17)
  INFO A main maker part number in both BOM spec fields identical (T1) + same pin-number multiset + no source conflict
         + not a passive (a passive with confirmed same value and size is never reported, so a listed one is not confirmed)
  INFO B everything else, with every reason that holds (codes below)
Nothing here runs unless cfg gp_suffix.enabled is true (default false = the output of v0.3.0, bit for bit). The default of
the entry pattern lives here, not in config/default.yaml, so that the config hash of a run without the switch stays the same;
a user config may override gp_suffix.regex.
"""
from __future__ import annotations

import re
from collections import Counter

from . import passive_cmp
from ..values import close, parse_cap, parse_ind, parse_res, parse_res_loose

DEFAULT = {"enabled": False, "regex": r"(?:-\d{1,3})?-GP(?:-[A-Z0-9]{1,4})*$"}

# reason codes (design r11 section 5) -> wording; T1 rows get the prefix 兩版 BOM 料號相同，但
REASONS = {
    "來源矛盾": "BOM 與線路圖規格不一致，請核對 BOM 與線路圖",
    "值尺寸未判定": "被動元件各來源的值或尺寸說法不一，未判定，請核對 BOM 與線路圖",
    "清單不一致": "兩版料號清單不一致，請以 BOM 核實",
    "BOM料號不足": "疑似零件庫改名，BOM 規格欄沒有可確認的料號，請以 BOM 核實",
    "後綴不同": "疑似零件庫改名，兩版料號後綴不同，請以 BOM 核實",
    "腳數不同": "兩版腳數不同，請確認線路圖與 PCB footprint",
    "腳位編號不同": "兩版腳數相同但腳位編號不同，請確認線路圖",
    "腳位資料缺": "腳位資料不完整，請確認",
    "值尺寸未比對": "被動元件的值或尺寸讀不出，未比對，請以 BOM 核實",
    "尺寸讀不到": "電感值相同，尺寸讀不到，請以 BOM 核實",
    "值尺寸未執行": "本次執行未做被動元件值與尺寸比對，請以 BOM 核實",
    "其他未確認": "疑似零件庫改名，未能確認為同一零件，請以 BOM 核實",
}
ORDER = list(REASONS)
GRADE_A_TEXT = "疑似零件庫改名，兩版 BOM 料號相同"
MPN_ZH = {"same": "相同", "differ": "MPN確定不同", "multi": "清單對不上", "same_unverified": "只靠符號名相同",
          "suspect": "疑似換料", "none": "證據不足"}


VC = ("na", "differ", "open", "unread", "size_unread", "not_run")       # the states value_state() may return
# D+ lowers a row only on a state it knows (GPT review M12): a new or misspelt state keeps WARN.
_KNOWN_MPN = set(MPN_ZH)


def cfg_of(cfg: dict | None) -> dict:
    return dict(DEFAULT, **(((cfg or {}).get("gp_suffix")) or {}))


def enabled(cfg: dict | None) -> bool:
    return bool(cfg_of(cfg)["enabled"])


def matches(name: str, cfg: dict | None) -> bool:
    return bool(re.search(cfg_of(cfg)["regex"], (name or "").strip(), re.I))


def _main_tokens(d, r: str) -> set:
    """Maker part numbers of the BOM spec field itself (text after 'maker:' when present), the T1 / T2 evidence."""
    it = (d.bom or {}).get(r) if d.bom is not None else None
    s = getattr(it, "spec", "") if it is not None else ""
    if not s:
        return set()
    return set(passive_cmp._mpn_tokens(s.split(":", 1)[1] if ":" in s else s))


def tier(a, b, r: str, mvd: dict) -> str:
    """T1 main exact | T2 main prefix | T3 symbol / description exact | T4 prefix; '-' when the verdict is not 'same'."""
    if mvd["result"] != "same":
        return "-"
    ma, mb = _main_tokens(a, r), _main_tokens(b, r)
    if ma & mb:
        return "T1"
    if any(passive_cmp._mpn_hit(p, q) for p in ma for q in mb):
        return "T2"
    if set(mvd["A"]["strong"]) & set(mvd["B"]["strong"]):
        return "T3"
    return "T4"


def pin_numbers(d, r: str) -> list:
    p = d.prim(r)
    return sorted(n for ns in (p.pins.values() if p else []) for n in ns)


def pins_state(a, b, r: str) -> tuple[str, int, int]:
    pa, pb = pin_numbers(a, r), pin_numbers(b, r)
    if not pa or not pb:
        st = "缺資料"
    elif Counter(pa) == Counter(pb):
        st = "編號集合相同"
    elif len(pa) == len(pb):
        st = "腳數同編號不同"
    else:
        st = "腳數不同"
    return st, len(pa), len(pb)


# 2026-12-17: what a library symbol name itself says. Read ONLY to see that two revisions give DIFFERENT values, so that a
# real change is never lowered; a name is never a reason to call two parts the same. 'D' is the decimal point of the
# -GP names: IND-1D5UH-34-GP, 49D9R2F-GP, SCD1U16V2KX-5-GP.
_NUM = r"(\d+(?:\.\d+)?|\d*D\d+)"
_NAME_IND = re.compile(r"(?:^|[-_\s])" + _NUM.replace("D", "[DR]") + r"([NUµM])H(?![A-Z])", re.I)
_NAME_RES = re.compile(r"^(?:R(?:ES)?[-_])?(?:(\d+)([KM])(\d+)|" + _NUM + r"([KM]?))R(?![A-Z])(\d?)", re.I)
_NAME_CAP = re.compile(r"^(?:SC|ST|SE|TC|EC|CAP[-_])" + _NUM + r"([PNUµ])F?(?:[-_]?" + _NUM + r"V)?", re.I)
_SCALE = {"P": 1e-12, "N": 1e-9, "U": 1e-6, "µ": 1e-6, "Μ": 1e-6}


def _num(t: str) -> float:
    return float(re.sub("[DR]", ".", "0" + t.upper()))


def name_values(kind: str, text: str) -> tuple[list[float], float | None]:
    """(possible values, rated voltage) the symbol text of a passive gives; ([], None) when it gives none. More than one value
    = the name can be read in two ways ('33R2J': 33 ohm in size 2, or 33.2 ohm)."""
    t = (text or "").strip()
    if kind == "ind":
        v = parse_ind(t)
        if v is None and (m := _NAME_IND.search(t)):
            v = _num(m.group(1)) * (1e-3 if m.group(2).upper() == "M" else _SCALE[m.group(2).upper()])
        return ([] if v is None else [v]), None
    if kind == "res":
        m = _NAME_RES.match(t)
        if not m:
            v = parse_res_loose(t)
            return ([] if v is None else [v]), None
        k = {"": 1.0, "K": 1e3, "M": 1e6}
        if m.group(1):
            return [float(f"{m.group(1)}.{m.group(3)}") * k[m.group(2).upper()]], None
        v = _num(m.group(4)) * k[m.group(5).upper()]
        two = m.group(6) and not m.group(5) and m.group(4).isdigit()
        return [v] + ([float(f"{m.group(4)}.{m.group(6)}")] if two else []), None
    if kind == "cap":
        if m := _NAME_CAP.match(t):
            return [_num(m.group(1)) * _SCALE[m.group(2).upper()]], _num(m.group(3)) if m.group(3) else None
        v, volt = parse_cap(t)
        return ([] if v is None else [v]), volt
    return [], None


def known_difference(a, b, r: str, cfg: dict, va: str, vb: str) -> bool:
    """A passive whose two revisions are KNOWN to differ: the value + size compare of the cross-design mode says so (it also
    reads the BOM and DSN texts; here it is asked on a normal revision compare too), or the symbol names give two
    different values or a lower capacitor rating. Anything not readable is not a difference."""
    kind = passive_cmp.kind_of(r, cfg)
    if not kind:
        return False
    v, _what, sa, sb = passive_cmp.compare(a, b, r, cfg)
    if v == "differ":
        return True
    side = []
    for d, s, text in ((a, sa, va), (b, sb, vb)):
        # a symbol name that does not speak for the part any more ('change to', a chip size code) is no evidence
        vals, volt = ([], None) if "netlist" in passive_cmp.no_witness(d, r, kind)[1] else name_values(kind, text)
        read = [x for u, x in passive_cmp._cands(s, "value") if x is not None and u in ("F", "H") + (("ohm",) if kind == "res" else ())]
        side.append((vals, read, volt or s.get("volt")))
    (na, ra, vola), (nb, rb, volb) = side
    if vola and volb and volb < vola and not (sa.get("conflict") or sb.get("conflict")):
        return True
    for x, y in ((na, nb), (ra or na, rb or nb)):
        if x and y and not any(close(p, q) for p in x for q in y):
            return True
    return False


def _symbols_differ(va: str, vb: str) -> bool:
    """A part whose RefDes prefix is not a known passive, but both symbol texts are a capacitance, an inductance or a
    resistance in ohm, and they disagree ('10uF' -> '22uF' on CX101; GPT review M04)."""
    def caps(t):
        f = parse_cap(t)[0]
        return f if f is not None and f < 0.01 else None               # '48F' of a package name is no capacitance
    def ohms(t):
        return parse_res(t) if re.search(r"ohm|Ω", t or "", re.I) else None
    for fn in (caps, parse_ind, ohms):
        x, y = fn(va), fn(vb)
        if x is not None and y is not None and not close(x, y):
            return True
    return False


def value_state(r: str, *, passive: bool, cross: bool, verdict: str, what: list, va: str, vb: str, sym_differ: bool,
                ind_same: bool = False) -> str:
    """vc of one part, from the structured results only. verdict / what = passive_cmp.compare() of this part ('' when it did
    not run); sym_differ = the symbol texts gave a lower capacitor rating, or (compare inside one part number system) another
    inductance / bead impedance; ind_same = inductor / bead whose value was read and is the same, only its size is missing. Outside the cross-design mode nothing compares the
    specs, but two symbol texts that both give a resistance / capacitance and disagree are a known difference, not 'not run'."""
    if verdict == "differ" or sym_differ:
        return "differ"
    if verdict not in ("", "unknown"):
        return f"invalid:{verdict}"          # not a state of passive_cmp.compare() that can reach this point: grade() keeps WARN
    if not passive:
        return "differ" if _symbols_differ(va, vb) else "na"
    if not cross:
        k = r.upper().removeprefix("P")[:1]
        x, y = ((parse_res(va), parse_res(vb)) if k == "R" else (parse_cap(va)[0], parse_cap(vb)[0]) if k == "C" else (None, None))
        return "differ" if x is not None and y is not None and not close(x, y) else "not_run"
    if verdict == "unknown" and not what and ind_same:
        return "size_unread"
    return "open" if verdict == "unknown" and what else "unread"


def grade(a, b, r: str, cfg: dict, vc: str, conflict: bool) -> dict:
    """vc: 'na' (not a passive) | 'differ' | 'open' (sources disagree, not judged) | 'unread' |
    'size_unread' (inductor / bead: same value, size not readable) | 'not_run'.
    conflict: the source-conflict computation of this RefDes found a disagreement (same computation as SPEC_SOURCE_CONFLICT)."""
    mvd = passive_cmp.mpn_verdict(a, b, r, cfg)
    res = mvd["result"]
    t = tier(a, b, r, mvd)
    ps, na, nb = pins_state(a, b, r)
    out = {"mpn": res, "tier": t, "pins": ps, "na": na, "nb": nb, "vc": vc, "conflict": bool(conflict), "reasons": []}
    if res in ("differ", "suspect") or vc == "differ" or res not in _KNOWN_MPN or vc not in VC:
        out["grade"] = "WARN"
        return out
    if t == "T1" and ps == "編號集合相同" and not conflict and vc == "na":
        out["grade"] = "A"
        return out
    w = []
    if conflict:
        w.append("來源矛盾")
    if vc == "open":
        w.append("值尺寸未判定")
    if res == "multi":
        w.append("清單不一致")
    if res in ("none", "same_unverified") or t in ("T3", "T4"):
        w.append("BOM料號不足")
    if t == "T2":
        w.append("後綴不同")
    w += {"腳數不同": ["腳數不同"], "腳數同編號不同": ["腳位編號不同"], "缺資料": ["腳位資料缺"]}.get(ps, [])
    if vc == "unread":
        w.append("值尺寸未比對")
    if vc == "size_unread":
        w.append("尺寸讀不到")
    if vc == "not_run":
        w.append("值尺寸未執行")
    out["grade"] = "B"
    out["reasons"] = w or ["其他未確認"]
    return out


def _clean(s: str) -> str:
    return " ".join(re.sub(r'[\r\n|;"]+', " ", s or "").split()) or "-"


def bit(a, b, r: str, g: dict) -> str:
    """The detail segment of a downgraded row (one line, parsed back by wording_zh / ui_results)."""
    sa = getattr((a.bom or {}).get(r), "spec", "") if a.bom is not None else ""
    sb = getattr((b.bom or {}).get(r), "spec", "") if b.bom is not None else ""
    return (f"GP library rename grade={g['grade']} reasons={'+'.join(g['reasons']) or '-'} mpn={g['mpn']} tier={g['tier']} "
            f"pins={g['na']}/{g['nb']} bomA=\"{_clean(sa)}\" bomB=\"{_clean(sb)}\"")


BIT_RX = re.compile(r'GP library rename grade=(\w+) reasons=(\S+) mpn=(\w+) tier=(\S+) pins=(\d+)/(\d+) '
                    r'bomA="([^"]*)" bomB="([^"]*)"')


def parse(text: str) -> dict | None:
    m = BIT_RX.search(text or "")
    if not m:
        return None
    g, rs, mpn, t, na, nb, ba, bb = m.groups()
    return {"grade": g, "reasons": [] if rs == "-" else rs.split("+"), "mpn": mpn, "tier": t, "na": int(na), "nb": int(nb),
            "bomA": ba, "bomB": bb}


def explain(p: dict) -> str:
    """The Chinese sentence of one downgraded part (grade A text, or every reason of grade B)."""
    if p["grade"] == "A":
        return GRADE_A_TEXT + "。"
    txt = "；".join(REASONS.get(x, x) for x in p["reasons"])
    return ("兩版 BOM 料號相同，但" + txt if p["tier"] == "T1" else txt) + "。"


def summary_line(n_a: int, n_b: int, hidden: int, hidden_power_only: bool) -> str:
    tail = ""
    if hidden:
        tail = (f"另有電源區 {hidden} 筆因電源區排除設定未顯示。" if hidden_power_only
                else f"另有 {hidden} 筆因電源區或規則池設定未顯示。")
    return (f"-GP 符號名變更降為 INFO 共 {n_a + n_b} 筆：甲級 {n_a} 筆（符合降級確認條件）、乙級 {n_b} 筆（有疑點，待核實）。"
            + tail + "請勾選 INFO 篩選項目查看。")


def run_record(st: dict, kept: list, cfg: dict, group_fn, a, b) -> dict:
    """Summary line + change log of one run (design r11 sections 7 and 8). kept = findings after every display filter,
    before grouping. The change log compares, inside THIS run, the grouping without D+ against the grouping with D+, so
    nothing else that changed between two runs is counted as D+. Replies are kept per tracking row (RULE|RefDes); owner
    2026-12-11: a downgrade keeps the reply (the fingerprint is taken from the row before D+, see original()), so the group
    changes listed here are a record of the regrouping, not a list of replies to confirm again."""
    import copy

    parts = st.get("parts") or {}
    down = {r for r, g in parts.items() if g["grade"] in ("A", "B")}
    sym = [f for f in kept if f.rule == "PART_SYMBOL_CHANGED"]
    shown = {r for f in sym for r in f.refdes if r in down}
    hidden = sorted(down - shown)
    prx = re.compile((((cfg.get("compare") or {}).get("power_parts") or {}).get("refdes_regex")) or r"^P[A-Z]{1,3}\d")
    n_a = sum(1 for r in shown if parts[r]["grade"] == "A")
    line = summary_line(n_a, len(shown) - n_a, len(hidden), bool(hidden) and all(prx.match(r) for r in hidden))

    after = copy.deepcopy(sym)
    before = copy.deepcopy(sym)
    for f in before:
        if len(f.refdes) == 1 and f.refdes[0] in down:
            f.severity = "WARN"
            f.detail = parts[f.refdes[0]]["detail0"]
    ga = {f.key: list(f.refdes) for f in group_fn(after, a, b)}
    gb = {f.key: list(f.refdes) for f in group_fn(before, a, b)}
    changes = []
    for k in sorted(set(gb) - set(ga)):
        moved = [r for r in gb[k] if r in down]
        if not moved:
            continue
        new = sorted({k2 for k2, m in ga.items() for r in moved if r in m})
        kind = "all_downgraded" if len(moved) == len(gb[k]) else "part_downgraded"
        changes.append({"old_key": k, "old_members": gb[k], "downgraded": moved, "new_keys": new, "case": kind})
    for k in sorted(set(ga) - set(gb)):
        old_info = [k2 for k2, m in gb.items() if k2 not in ga and k2.split("|")[2:3] == ["INFO"] and set(m) & set(ga[k])]
        for k2 in old_info:            # an existing INFO group of the page that the downgraded parts joined
            changes.append({"old_key": k2, "old_members": gb[k2], "downgraded": [r for r in ga[k] if r in down],
                            "new_keys": [k], "case": "joined_info"})
    return {"enabled": True, "line": line, "shown_a": n_a, "shown_b": len(shown) - n_a, "hidden": len(hidden),
            "warn": sorted(r for r, g in parts.items() if g["grade"] == "WARN"),
            "parts": {r: {"grade": g["grade"], "reasons": g["reasons"]} for r, g in sorted(parts.items())},
            "row_keys": sorted(f"PART_SYMBOL_CHANGED|{r}" for r in shown),
            "group_changes": changes}


# where bit() is written by checks/diff.py: the LAST segment of the detail, right before ' [value]'. diff.py gives a
# PART_SYMBOL_CHANGED row either WARN + [value] or INFO + [cosmetic]; INFO + [value] exists only after design D+.
_TAIL_RX = re.compile("; " + BIT_RX.pattern + r"(?= \[value\]$)")


def original(severity: str, detail: str, rule: str = "PART_SYMBOL_CHANGED") -> dict | None:
    """Owner 2026-12-11 (same as the Coupon switch v2): a -GP downgrade does not ask the RD to confirm a reply again. For a
    tracking row that carries the D+ segment this returns what the row was before D+ (severity WARN, detail without the
    segment): review.row_dict stores it as 比對時降級 and review_store.fingerprint uses it, so the reply fingerprint is the
    one of the same row without D+. None for every other row: another rule, or a segment that is not at the place where
    the tool writes it (GPT review M13 / M14)."""
    m = _TAIL_RX.search(detail or "")
    if not m or severity != "INFO" or rule != "PART_SYMBOL_CHANGED":
        return None
    p = parse(m.group(0))
    return {"原嚴重度": "WARN", "原細節原文": detail[:m.start()] + detail[m.end():],
            "原因": f"-GP {'甲級' if p['grade'] == 'A' else '乙級'}"}
