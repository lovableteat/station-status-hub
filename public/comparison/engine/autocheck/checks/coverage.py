"""Part coverage per side and the UNKNOWN verdict (rule-fix spec D02 2.1, D03, D04; 2026-12-09).

A netlist that misses parts (sample DVT: DSN 1843 placed parts, netlist 1387) makes every "there is no ..." conclusion
of that side unsafe. This module
  * compares each side's OWN DSN part list with its OWN netlist (never across sides): M = DSN - netlist (missing),
    X = netlist - DSN (the two files are probably not the same revision);
  * decides, per finding, whether the rule's claim still holds (table CLAIM below = spec D03 3.2) and returns the
    verdict + reasons. It never deletes, rewrites or reorders a finding; rule / key / severity / status stay.
Known limits (capability contract): revision equality, pin completeness and connectivity are NOT verified here;
hierarchical designs and duplicate RefDes are not detected.
"""
from __future__ import annotations

import re

from ..model import Design, natkey

STATE_ZH = {"NO_DSN": "未提供 DSN", "DSN_ERROR": "DSN 解析異常", "MISSING": "缺件",
            "SOURCE_MISMATCH": "來源不一致", "NONE_FOUND": "未發現缺件", "UNVERIFIED": "未能驗證"}
# what "未發現缺件" does NOT prove, written into every side's limits (capability contract)
LIMIT_FOOTPRINT = {"code": "FOOTPRINT_ONLY", "note": "DSN 零件以帶 PCB Footprint 屬性的名稱為準；未指定 Footprint 的零件、"
                   "多區塊元件的個別區塊、階層式設計未驗證"}
REASON_ZH = {
    "RULEFILE_UNDETERMINED": "規則檔的規則在這些對象上判不出來（資料不足或上下件不明）",
    "INPUT_PART_MISSING": "這顆零件在線路圖 DSN 裡有，但不在同一版的 netlist",
    "INPUT_NEIGHBOR_MISSING": "同一條 net 上有零件不在 netlist，這筆的「沒有接」無法成立",
    "IMPACT_UNCONFIRMED": "netlist 缺零件，無法排除這筆受影響",
    "INPUT_SOURCE_UNRELIABLE": "DSN 與 netlist 對不起來，以 DSN 內容為依據的判定不可靠",
    "NO_MPN_IN_BOM": "本側 BOM 這一列沒有廠商料號，無法核對",
    "NO_MPN_EVIDENCE": "兩版都拿不到足夠的廠商料號證據",
    "MPN_MULTI_CANDIDATE": "廠商料號候選不只一個且集合可能不完整",
    "VALUE_UNREADABLE": "值、尺寸或耐壓讀不出來",
    "SOURCE_CONFLICT_OPEN": "資料來源互相不符，無法定案",
}
# claim classes (spec D03 3.1): which side's netlist must be complete for the finding to hold
AB = {"GROUND_ISLAND", "SINGLE_PIN_NET", "FLOATING_AFTER_DNP", "CAP_ONLY_NET", "CAP_UNRESOLVED", "RAIL_VOLT_SKU", "OD_NO_PULLUP",
      "OD_PULLUP_OFFBOARD", "OD_PULLUP_UNKNOWN", "CTRL_PULL_NONE", "DECOUPLE_MISSING", "DECOUPLE_NO_SMALL",
      "PULLUP_BACKPOWER", "FET_GATE_LEVEL", "I2C_NO_PULLUP", "I2C_SDA_SPLIT", "I2C_ADDR_PIN_FLOAT",
      "I2C_ADDR_UNRESOLVED", "I2C_DECLARED_MISMATCH", "I2C_UNDECLARED_DEVICE"}          # absence on B (own side)
DA = {"PIN_ISOLATED", "PIN_DISCONNECTED", "NET_SPLIT"}                                  # "gone in B": B complete
DP = {"NET_SHORTED", "NET_MERGED", "PIN_CONNECTED"}                                     # "new in B": A complete
BOTH = {"PIN_MOVED"}
P_OLD = {"PART_ADDED"}                                                                  # RefDes in M(A)
P_NEW = {"PART_REMOVED", "BOM_REF_NOT_IN_NETLIST"}                                      # RefDes in M(B)
L_VOLT = {"PULLUP_DOUBLE", "STRAP_PU_PD_BOTH", "PULLUP_OVERVOLT", "TIE_BETWEEN_RAILS", "MLCC_DERATING",
          "NON_MLCC_RATIO", "OD_PULLUP_STRONG", "I2C_RISE_BUDGET", "GND_WORD_NONZERO", "TIE_VOLT_MISMATCH", "VOLT_TRACE_CONFLICT"}                # seen locally; holds only on name / rail_map voltages
DSN_BASED = {"BOM_NI_CONFLICT", "SPEC_SOURCE_CONFLICT"}        # + FLOATING_AFTER_DNP / STUFF_CHANGED when DSN NI decides
CLAIMED = AB | DA | DP | BOTH | P_OLD | P_NEW | L_VOLT | DSN_BASED | {"I2C_ADDR_CONFLICT", "STUFF_CHANGED"}


# symbols that are placed on the drawing but never reach a netlist, on top of parts.mechanical_refdes_regex
# (sample reference design: 'Lab1' = the bare-board / label item). Config input_gate.not_in_netlist_regex. DEFAULT,
# owner to confirm; every RefDes left out is listed in the output.
NOT_IN_NETLIST = r"(?i)^(LAB|LABEL)\d*$"


def part_coverage(d: Design, cfg: dict) -> dict:
    """One side: state + M + X + limits + the RefDes left out as mechanical (always written out for review)."""
    m1 = re.compile(((cfg.get("parts") or {}).get("mechanical_refdes_regex")) or r"(?!)")
    m2 = re.compile((cfg.get("input_gate") or {}).get("not_in_netlist_regex", NOT_IN_NETLIST) or r"(?!)")

    class mech:                                   # noqa: N801  (same .match() as the single regex it replaces)
        @staticmethod
        def match(r):
            return m1.match(r) or m2.match(r)
    net = {r for r in d.parts if not mech.match(r)}
    out = {"label": d.label, "state": "", "n_dsn": None, "n_netlist": len(net), "missing": [], "extra": [],
           "limits": [], "excluded": sorted((r for r in d.parts if mech.match(r)), key=natkey)}
    refs = getattr(d, "dsn_refs", None)
    if refs is None:
        out["state"] = "NO_DSN"
        out["limits"].append({"code": "NO_DSN", "note": "沒有 DSN，零件涵蓋率未驗證"})
        return out
    dsn = {r for r in refs if not mech.match(r)}
    out["excluded"] = sorted(set(out["excluded"]) | {r for r in refs if mech.match(r)}, key=natkey)
    out["n_dsn"] = len(dsn)
    if getattr(d, "dsn_error", "") or not dsn:
        out["state"] = "DSN_ERROR"
        out["limits"].append({"code": "DSN_ERROR", "note": getattr(d, "dsn_error", "") or "DSN 讀不到任何已放置零件"})
        return out
    out["missing"], out["extra"] = sorted(dsn - net, key=natkey), sorted(net - dsn, key=natkey)
    out["limits"].append(dict(LIMIT_FOOTPRINT))
    unv = sorted((r for r in (getattr(d, "dsn_unverified", None) or ()) if not mech.match(r)), key=natkey)
    out["unverified"] = unv
    if unv:
        out["limits"].append({"code": "PART_UNVERIFIED", "note": f"{len(unv)} 個像位置號的名稱沒有 PCB Footprint 也不在 netlist："
                              + "、".join(unv[:20])})
    # never "clean" when the part list itself cannot be trusted: such names make the side UNVERIFIED (no marking)
    out["state"] = ("MISSING" if out["missing"] else "SOURCE_MISMATCH" if out["extra"] else
                    "UNVERIFIED" if unv else "NONE_FOUND")
    return out


def coverage_warning(c: dict) -> tuple[str, str]:
    """(level, text) for the run warnings / input banner; ('', '') when there is nothing to say."""
    lab, st = c["label"], c["state"]

    def some(xs):
        return "、".join(xs[:12]) + (f" 等 {len(xs)} 顆" if len(xs) > 12 else "")
    if st == "NO_DSN":
        return "INFO", f"{lab}：沒有 DSN，零件涵蓋率未驗證（netlist 是否缺頁無從得知）。"
    if st == "DSN_ERROR":
        return "ERROR", f"{lab}：DSN 解析異常（{c['limits'][0]['note']}），零件涵蓋率未驗證，以 DSN 內容為依據的判定不可靠。"
    if st == "MISSING":
        t = (f"{lab}：netlist 缺零件。線路圖 DSN 有 {c['n_dsn']} 顆，netlist 只有 {c['n_netlist']} 顆，"
             f"{len(c['missing'])} 顆不在 netlist（{some(c['missing'])}）。這一版所有「沒有接、被拿掉、孤立」類的結果"
             f"都不能當成定論，請重新匯出完整的 netlist。")
        if c["extra"]:
            t += f" 另有 {len(c['extra'])} 顆在 netlist 但不在 DSN（{some(c['extra'])}），兩份檔案可能不是同一版。"
        return "ERROR", t
    if st == "UNVERIFIED":
        u = c.get("unverified") or []
        return "WARN", (f"{lab}：零件涵蓋率未能驗證。DSN 裡有 {len(u)} 個像位置號的名稱沒有 PCB Footprint 也不在 netlist"
                        f"（{some(u)}），工具無法分辨它們是不是真的零件，所以不宣稱 netlist 沒有缺件。")
    if st == "SOURCE_MISMATCH":
        return "WARN", (f"{lab}：{len(c['extra'])} 顆在 netlist 但不在 DSN（{some(c['extra'])}），DSN 與 netlist 可能不是"
                        f"同一版；以 DSN 內容為依據的判定（不上件標記、DSN 屬性）請保守看待。")
    return "", ""


def _pin_keys(f) -> list[tuple[str, str]]:
    out = []
    for p in f.pins or []:
        r, _, n = str(p).rpartition(".")
        if r:
            out.append((r, n))
    return out


def _neighbours(f, other: Design, missing: set[str]) -> list[str]:
    """Missing parts that the OTHER side shows on the nets of this finding (direct evidence of the cause)."""
    nets = {other.pin_net[k] for k in _pin_keys(f) if k in other.pin_net}
    nets |= {n for n in (f.nets or []) if n in other.nets}
    hit = {k[0] for n in nets for k in other.nets.get(n, []) if k[0] in missing}
    return sorted(hit, key=natkey)


def _absence(f, side: str, own_missing: set[str], other: Design) -> dict:
    nb = _neighbours(f, other, own_missing)
    if nb:
        return {"code": "INPUT_NEIGHBOR_MISSING", "side": side,
                "note": f"{other.label} 同一條 net 上的 {', '.join(nb[:8])}{' 等' if len(nb) > 8 else ''} 不在這一版的 netlist"}
    return {"code": "IMPACT_UNCONFIRMED", "side": side,
            "note": f"這一版 netlist 缺 {len(own_missing)} 顆零件，無法排除這筆是缺件造成"}


def verdicts(findings: list, a: Design, b: Design, cov_a: dict, cov_b: dict, volts_b: dict | None = None,
             i2c_devices: dict | None = None) -> dict[int, list[dict]]:
    """index in `findings` -> reasons (non-empty = UNKNOWN). Pure: nothing is written."""
    ma, mb = set(cov_a["missing"]), set(cov_b["missing"])
    bad_dsn = {s for s, c in (("A", cov_a), ("B", cov_b)) if c["state"] == "DSN_ERROR" or c["extra"]}
    ni_side = {s for s, d in (("A", a), ("B", b)) if d.ni_applies}
    volts_b = volts_b or {}
    out: dict[int, list[dict]] = {}
    for i, f in enumerate(findings):
        r, why = f.rule, []
        # reasons a check attached at the source (BOM_MPN_NOT_FOUND without an MPN in the BOM row, MPN verdicts)
        why += [dict(w) for w in ((f.evidence or {}).get("verdict_reasons") or [])]
        if r not in CLAIMED:
            if why:
                out[i] = why
            continue
        refs = set(f.refdes or [])
        if r in P_OLD and refs and refs <= ma:
            why.append({"code": "INPUT_PART_MISSING", "side": "A", "note": f"{a.label} 的 DSN 有這顆，netlist 沒有"})
        if r in P_NEW and refs and refs <= mb:
            why.append({"code": "INPUT_PART_MISSING", "side": "B", "note": f"{b.label} 的 DSN 有這顆，netlist 沒有"})
        if mb and (r in AB or r in DA or r in BOTH):
            why.append(_absence(f, "B", mb, a))
        if ma and (r in DP or r in BOTH):
            why.append(_absence(f, "A", ma, b))
        if mb and r in L_VOLT:
            via = [n for n in (f.nets or []) if str((volts_b.get(n) or (0, ""))[1]).startswith("via")]
            if via:
                why.append({"code": "IMPACT_UNCONFIRMED", "side": "B",
                            "note": f"{', '.join(via[:4])} 的電壓是經串接零件推得的，這一版 netlist 缺零件，推定不可靠"})
        if mb and r == "I2C_ADDR_CONFLICT":
            devs = i2c_devices or {}
            loose = [x for x in sorted(refs, key=natkey)
                     if x not in devs or set(str(getattr(devs[x], "states", "")).split()) - {"0", "1"}]
            if loose:
                why.append({"code": "IMPACT_UNCONFIRMED", "side": "B",
                            "note": f"{', '.join(loose)} 的位址腳有浮接或未知狀態，這一版 netlist 缺零件，位址無法確定"})
        if bad_dsn:
            dsn_rule = r in DSN_BASED or (r in {"FLOATING_AFTER_DNP", "STUFF_CHANGED"} and (ni_side & bad_dsn))
            sides = sorted(bad_dsn & ni_side) if r in {"FLOATING_AFTER_DNP", "STUFF_CHANGED"} else \
                (["B"] if "B" in bad_dsn and r == "BOM_NI_CONFLICT" else sorted(bad_dsn) if r == "SPEC_SOURCE_CONFLICT" else [])
            if dsn_rule and sides:
                why.append({"code": "INPUT_SOURCE_UNRELIABLE", "side": "both" if len(sides) > 1 else sides[0],
                            "note": "DSN 解析異常或與 netlist 對不起來，DSN 的不上件標記 / 零件屬性不能當判定依據"})
        if why:
            out[i] = why
    return out


def mark_unknown(findings: list, marks: dict[int, list[dict]]) -> int:
    """Write the verdict (input_gate.apply_verdict). Reasons already on a finding (set at its source) are kept."""
    for i, why in marks.items():
        f = findings[i]
        f.verdict = "UNKNOWN"
        f.verdict_reasons = list(f.verdict_reasons or []) + [w for w in why if w not in (f.verdict_reasons or [])]
    return len(marks)


def summary(findings: list, marks: dict[int, list[dict]]) -> dict:
    """Counts for the run note: one finding counts once; per-reason subtotals overlap and must not be added."""
    by_rule: dict[str, int] = {}
    by_code: dict[str, int] = {}
    sev: dict[str, int] = {}
    for i, why in marks.items():
        f = findings[i]
        by_rule[f.rule] = by_rule.get(f.rule, 0) + 1
        sev[f.severity] = sev.get(f.severity, 0) + 1
        for c in {w["code"] for w in why}:
            by_code[c] = by_code.get(c, 0) + 1
    return {"total": len(marks), "by_rule": dict(sorted(by_rule.items())), "by_reason": dict(sorted(by_code.items())),
            "by_severity": sev}


def gate_on(cfg: dict) -> bool:
    """input_gate.apply_verdict: are "cannot judge" results really taken out of ERROR / WARN? Code default False until
    the review screens know the verdict (rule-fix spec D04 4.6). The one place that reads the switch."""
    return bool((cfg.get("input_gate") or {}).get("apply_verdict", False))
