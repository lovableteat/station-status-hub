"""Revision-to-revision diff (A = old, e.g. EVT; B = new, e.g. DVT).

Keys: pin = (RefDes, pin number). RefDes is frozen between revisions by company rule.
Nets are matched between A and B by pin-set overlap, never by name, so that one root cause
(rename / split / merge / moved pin group) produces one finding instead of one per pin.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict

from ..findings import Finding
from ..model import Design, natkey, unquote_pin
from ..severity import level
from ..values import close, parse_cap, parse_res
from . import gp_suffix, passive_cmp, pinswap

_GP_PASSIVE = re.compile(r"^P?[RCL]\d")


def _pin(k) -> str:
    return f"{k[0]}.{k[1]}"


def _page(b: Design, a: Design, refs) -> tuple[int | None, str]:
    for r in refs:
        if r in b.parts:
            return b.page_of(r), b.page_title(b.page_of(r))
    for r in refs:
        if r in a.parts:
            return a.page_of(r), a.page_title(a.page_of(r)) + " (old rev)"
    return None, ""


def _f(a, b, **kw) -> Finding:
    refs = kw.get("refdes", [])
    pg, title = _page(b, a, refs)
    kw.setdefault("page", pg)
    kw.setdefault("page_title", title)
    return Finding(**kw).finalize()


def _best_match(src: dict[str, list], dst_pin_net: dict) -> dict[str, str]:
    """Map every src net to its counterpart dst net.

    1. Same name wins whenever the same-named dst net still shares at least one pin
       (names are stable in practice; this keeps the residual side of a split anchored).
    2. Otherwise (name vanished = rename/merge) take the dst net holding most of its pins.
    """
    out = {}
    for net, pins in src.items():
        c = Counter(dst_pin_net[p] for p in pins if p in dst_pin_net)
        if not c:
            continue
        if net in c:
            out[net] = net
            continue
        top = max(c.values())
        out[net] = sorted(n for n, v in c.items() if v == top)[0]
    return out


def _prefix(refdes: str) -> str:
    m = re.match(r"[A-Za-z_]+", refdes)
    return m.group(0).upper() if m else ""


def _norm_desc(s: str) -> str:
    return re.sub(r"[\s()]+", "", (s or "").upper())


def diff_designs(a: Design, b: Design, cfg: dict, stats: dict | None = None, rail_map: dict | None = None) -> list[Finding]:
    out: list[Finding] = []
    sym = set(cfg["parts"]["symmetric_prefixes"])
    # cross-design mode (owner 2026-12-07): a reference design and the own board share no part numbers, so R / L / C are
    # compared by value + footprint (+ capacitor rating). Off on a normal rev-to-rev compare: nothing below changes then.
    cross, why = passive_cmp.active(a, b, cfg)
    cx = {"active": cross, "why": why, "same": 0, "differ": 0, "unknown": 0, "mpn_same": 0, "mpn_differ": 0, "mpn_unknown": 0,
          "dsn_fallback": 0, "conflict": [], "conflict_open": [],
          # rule fix D1 / D2 (2026-12-14): traceability only, never a finding
          "value_by_mpn": [], "unread_ni_info": [], "change_to": {"A": [], "B": []}}
    verdict: dict[str, str] = {}

    def note_ct(r: str, sa: dict, sb: dict) -> None:
        for lab, s in (("A", sa), ("B", sb)):
            if s.get("change_to") and r not in cx["change_to"][lab]:
                cx["change_to"][lab].append(r)

    def xcmp(r: str):
        """passive_cmp.compare, counted once per RefDes (parts loop and BOM loop both ask)."""
        v, what, sa, sb = passive_cmp.compare(a, b, r, cfg)
        if v:
            note_ct(r, sa, sb)
        if v and r not in verdict:
            verdict[r] = v
            cx[v] += 1
            if sb.get("value_by_mpn"):
                cx["value_by_mpn"].append(r)          # D1 group 1: value field taken as same on equal BOM part numbers
            if v != "unknown" and (sa.get("dsn") or sb.get("dsn")):
                cx["dsn_fallback"] += 1               # verdict reached only thanks to the DSN properties
            if (sa.get("conflict") or sb.get("conflict")) and r not in cx["conflict"]:
                cx["conflict"].append(r)
            if v == "unknown" and what:
                cx["conflict_open"].append(r)         # a source conflict keeps this part from being judged the same
        return v, what, sa, sb
    if stats is not None:
        stats["cross_design"] = cx
    gp_on = gp_suffix.enabled(cfg)
    gp_st = {"parts": {}}
    if gp_on and stats is not None:
        stats["gp_suffix"] = gp_st

    # ------------------------------------------------------------ parts
    removed = sorted(set(a.parts) - set(b.parts), key=natkey)
    added = sorted(set(b.parts) - set(a.parts), key=natkey)
    if cross:        # owner 2026-12-10: renamed test points, switchable, default off (cross_design.test_points.pair)
        tp_pair, tp_st = passive_cmp.pair_test_points(a, b, removed, added, cfg)
        if tp_pair:
            gone_b = set(tp_pair.values())
            removed = [r for r in removed if r not in tp_pair]
            added = [r for r in added if r not in gone_b]
        if tp_st["on"]:
            cx["test_points"] = dict(tp_st, pairs=sorted(tp_pair.items(), key=lambda kv: natkey(kv[0])))
    for r in removed:
        pins = [f"{_pin(k)}={a.pin_net[k]}" for k in a.pins_of(r)]
        out.append(_f(a, b, category="PART", rule="PART_REMOVED", severity="WARN",
                      title=f"{r} removed from schematic",
                      detail=f"{a.value(r)} ({a.parts[r].primitive}); was connected: " + ", ".join(pins),
                      refdes=[r], nets=sorted({a.pin_net[k] for k in a.pins_of(r)}),
                      evidence={"A": a.parts[r].primitive, "B": None}))
    for r in added:
        pins = [f"{_pin(k)}={b.pin_net[k]}" for k in b.pins_of(r)]
        out.append(_f(a, b, category="PART", rule="PART_ADDED", severity="WARN",
                      title=f"{r} added to schematic",
                      detail=f"{b.value(r)} ({b.parts[r].primitive}); connected: " + ", ".join(pins),
                      refdes=[r], nets=sorted({b.pin_net[k] for k in b.pins_of(r)}),
                      evidence={"A": None, "B": b.parts[r].primitive}))

    common = sorted(set(a.parts) & set(b.parts), key=natkey)
    for r in common:
        pa, pb = a.parts[r].primitive, b.parts[r].primitive
        xbits: list[str] = []
        gp_cmp: tuple[str, list] = ("", [])              # (verdict, fields) of the value + size compare, for design D+
        gp_ind_same = False                              # inductor / bead: value read and the same, only the size is missing
        d1_info = ""                                     # rule fix D1 group 2: the part number both schematic texts give
        if cross and pa != pb:
            v, what, sa, sb = xcmp(r)
            gp_cmp = (v, list(what))
            gp_ind_same = passive_cmp.ind_value_same(r, cfg, sa, sb)
            if v == "same":
                pb = pa                                   # same value + footprint: not a change
            elif v == "differ":
                xbits.append(f"compared by value + size: {passive_cmp.fmt(sa)} -> {passive_cmp.fmt(sb)} ({' + '.join(what)} differ)")
                if "rating" in what:
                    xbits.append(f"rated voltage DOWN {sa['volt']:g}V -> {sb['volt']:g}V")
            elif v == "unknown" and what:
                # owner 2026-12-08: the sources of one side disagree and the verdict depends on which one is right
                xbits.append(f"sources disagree on {' + '.join(what)}: not judged the same")
            elif v == "unknown":
                # owner 2026-12-07: say that nothing was compared; the symbol names below are names, not values
                side = " / ".join(d.label for d, s in ((a, sa), (b, sb)) if s["value"] is None or not s["size"])
                xbits.append(f"value or size not readable on {side}: symbol names only, not compared")
                d1_info = passive_cmp.unread_both_ni_same_text_mpn(a, b, r, cfg, sa, sb)
                if d1_info:
                    xbits.append(f"value not readable, schematic text part number {d1_info} is the same on both "
                                 f"revisions and both are not installed (for reference only)")
            if v in ("differ", "unknown"):
                for d, s in ((a, sa), (b, sb)):
                    if s.get("conflict"):
                        xbits.append(f"source conflict on {d.label} (first source kept): {', '.join(s['conflict'])}")
        xkind = passive_cmp.kind_of(r, cfg) if cross else ""
        csev = str(passive_cmp._cfg(cfg).get("conflict_severity") or "").upper()
        if xkind and csev in ("ERROR", "WARN", "INFO"):
            # owner 2026-12-08: a BOM / DSN disagreement is a finding of its own (it was a run warning only)
            if a.parts[r].primitive != b.parts[r].primitive:
                xv, xwhat, xa, xb = xcmp(r)
            else:
                xv, xwhat = "", []
                xa, xb = passive_cmp.spec(a, r, xkind, cfg), passive_cmp.spec(b, r, xkind, cfg)
                note_ct(r, xa, xb)
                if (xa["conflict"] or xb["conflict"]) and r not in cx["conflict"]:
                    cx["conflict"].append(r)
            sides = [(d, s) for d, s in ((a, xa), (b, xb)) if s.get("conflict")]
            if sides:
                how = {"same": "compare: same with either source",
                       "differ": f"compare: {' + '.join(xwhat)} differ with either source",
                       "unknown": (f"compare: not judged the same ({' + '.join(xwhat)} depends on the source)" if xwhat
                                   else "compare: value or size not readable on the other side"),
                       "": "compare: same symbol on both sides, not compared by value"}[xv]
                out.append(_f(a, b, category="PART", rule="SPEC_SOURCE_CONFLICT", severity=csev,
                              title=f"{r} sources disagree: " + "; ".join(f"{d.label} {', '.join(s['conflict'])}" for d, s in sides),
                              detail="\n".join([f"{d.label}: netlist / BOM text {passive_cmp._texts(d, r)} | footprint "
                                                f"{(d.prim(r).jedec if d.prim(r) else '') or '-'} | DSN property "
                                                f"{passive_cmp._dsn_texts(d, r, cfg)}" for d, s in sides] + [how]),
                              refdes=[r], key=f"SPEC_SOURCE_CONFLICT|{r}",
                              evidence={"sides": [{"label": d.label, "conflict": list(s["conflict"]),
                                                   "texts": passive_cmp._texts(d, r),
                                                   "dsn": passive_cmp._dsn_texts(d, r, cfg)} for d, s in sides],
                                        "verdict": xv, "open": list(xwhat) if xv == "unknown" else []}))
        gp_conflict = bool(sides) if xkind and csev in ("ERROR", "WARN", "INFO") else False
        if gp_on and xkind and not gp_conflict and not (csev in ("ERROR", "WARN", "INFO")):
            # the same computation as SPEC_SOURCE_CONFLICT, also when that finding is switched off
            if a.parts[r].primitive != b.parts[r].primitive:
                _v, _w, ga, gb = xcmp(r)
            else:
                ga, gb = passive_cmp.spec(a, r, xkind, cfg), passive_cmp.spec(b, r, xkind, cfg)
            gp_conflict = bool(ga.get("conflict") or gb.get("conflict"))
        if pa != pb:
            va, vb = a.value(r), b.value(r)
            ja, jb = (a.prim(r).jedec if a.prim(r) else ""), (b.prim(r).jedec if b.prim(r) else "")
            bits = []
            if va != vb:
                bits.append(f"VALUE {va} -> {vb}")
            if ja != jb:
                bits.append(f"footprint {ja} -> {jb}")
            if not bits:
                bits.append("symbol changed, VALUE/footprint unchanged")
            bits += xbits
            sev = "WARN"
            kind = "value"
            sym_differ = False                           # the two symbol texts themselves give different specs (design D+)
            if r[:1] == "C":
                fa, voa = parse_cap(va)
                fb, vob = parse_cap(vb)
                if voa and vob and vob < voa:
                    bits.append(f"rated voltage DOWN {voa:g}V -> {vob:g}V")
                    sym_differ = True
            elif (r[:1] == "R" and close(parse_res(va), parse_res(vb)) and ja == jb
                  and not gp_suffix.known_difference(a, b, r, cfg, va, vb)):
                # 2026-12-17: two names without a readable ohm value also land here ('10KR2F-2-GP' -> '100KR2F'); they are
                # cosmetic only while nothing that can be read says the values differ
                sev, kind = "INFO", "cosmetic"
            elif gp_on and not cross and passive_cmp.kind_of(r, cfg) == "ind":
                # v0.5.0: one part number system, nothing compares the specs: two symbol texts that both give a value
                (ua, ya), (ub, yb) = passive_cmp.symbol_ind(a, r), passive_cmp.symbol_ind(b, r)
                sym_differ = ya is not None and yb is not None and (ua != ub or not close(ya, yb))
            if d1_info and sev == "WARN" and not sym_differ:
                # rule fix D1 group 2 (owner 2026-12-14): only the missing value is behind this line -> INFO, line kept.
                # BEFORE the -GP grading on purpose: an INFO row is not graded (as the cosmetic rows above), so the row
                # is the same with the -GP switch on or off.
                sev = "INFO"
                cx["unread_ni_info"].append(r)
            if gp_on and sev == "WARN" and (gp_suffix.matches(va, cfg) or gp_suffix.matches(vb, cfg)):
                # owner 2026-12-11 (design D+): -GP library rename, WARN only when the tool judged a change
                # (2026-12-14, GPT review M01 / M02: read from the compare results, never from the detail wording)
                # (2026-12-17: an inductor, bead, resistor or capacitor whose values are known to differ keeps WARN in every mode)
                sym_differ = sym_differ or gp_suffix.known_difference(a, b, r, cfg, va, vb)
                vc = gp_suffix.value_state(r, passive=bool(passive_cmp.kind_of(r, cfg) or _GP_PASSIVE.match(r)), cross=cross,
                                           verdict=gp_cmp[0], what=gp_cmp[1], va=va, vb=vb, sym_differ=sym_differ, ind_same=gp_ind_same)
                g = gp_suffix.grade(a, b, r, cfg, vc, gp_conflict)
                gp_st["parts"][r] = {"grade": g["grade"], "reasons": g["reasons"], "detail0": "; ".join(bits) + f" [{kind}]"}
                if g["grade"] != "WARN":
                    sev = "INFO"
                    bits.append(gp_suffix.bit(a, b, r, g))
            out.append(_f(a, b, category="PART", rule="PART_SYMBOL_CHANGED", severity=sev,
                          title=f"{r} {va} -> {vb}" if va != vb else f"{r} symbol/footprint changed",
                          detail="; ".join(bits) + f" [{kind}]", refdes=[r],
                          evidence={"A": a.parts[r].primitive, "B": b.parts[r].primitive}))
        sa, sb = a.stuffed(r), b.stuffed(r)
        if a.bom is not None and b.bom is not None and sa != sb:
            out.append(_f(a, b, category="PART", rule="STUFF_CHANGED", severity="WARN",
                          title=f"{r} {'DNP -> stuffed' if sb else 'stuffed -> DNP'}",
                          detail=f"{b.value(r) or a.value(r)}; "
                                 + (f"BOM B: {b.bom[r].pn} {b.bom[r].desc}" if sb else f"BOM A: {a.bom[r].pn} {a.bom[r].desc}"),
                          refdes=[r], evidence={"A": "stuffed" if sa else "DNP", "B": "stuffed" if sb else "DNP"}))

    # ------------------------------------------------------------ BOM
    if a.bom is not None and b.bom is not None:
        for r in sorted(set(a.bom) & set(b.bom), key=natkey):
            ia, ib = a.bom[r], b.bom[r]
            if ia.pn == ib.pn:
                if {x[0] for x in ia.alternates} != {x[0] for x in ib.alternates}:
                    add = sorted({x[0] for x in ib.alternates} - {x[0] for x in ia.alternates})
                    rem = sorted({x[0] for x in ia.alternates} - {x[0] for x in ib.alternates})
                    out.append(_f(a, b, category="BOM", rule="BOM_ALT_CHANGED", severity="INFO",
                                  title=f"{r} alternates changed ({ib.pn})",
                                  detail=f"added {add or '-'}; removed {rem or '-'}", refdes=[r],
                                  key=f"BOM_ALT_CHANGED|{ib.pn}|{','.join(add)}|{','.join(rem)}"))
                continue
            if cross and r in a.parts and r in b.parts and passive_cmp.kind_of(r, cfg):
                # passives: the PN always differs between two PN systems. Same value + footprint = no finding; a real
                # difference is already reported by PART_SYMBOL_CHANGED above (different symbols), so no second row.
                v = verdict.get(r) or xcmp(r)[0]
                if v == "same" and (lo := _low_ohm_mpn_changed(a, b, r, cfg)):
                    out.append(_low_ohm_row(a, b, r, lo))
                if v == "same" or (v == "differ" and a.parts[r].primitive != b.parts[r].primitive):
                    continue
            mnote, msusp, mwhy = "", False, []
            bom_only = cross and bool(passive_cmp.kind_of(r, cfg)) and not (r in a.parts and r in b.parts)
            if bom_only:
                # 2026-12-09 (rule fix D02 2.4): R / L / C that sit in both BOMs but not in both netlists (sample DVT:
                # 423 parts missing from the netlist) are compared on the BOM readings by the SAME judgement.
                bv, bwhat, bsa, bsb = passive_cmp.compare(a, b, r, cfg)
                bst = stats.setdefault("bom_only", {"same": 0, "differ": 0, "unknown": 0}) if stats is not None else {}
                bst[bv] = bst.get(bv, 0) + 1
                if bv == "same":
                    if lo := _low_ohm_mpn_changed(a, b, r, cfg):
                        out.append(_low_ohm_row(a, b, r, lo))
                    continue
                miss = " / ".join(d.label for d in (a, b) if r not in d.parts)
                tail = f"; part not in the {miss} netlist, BOM spec only, connectivity not verified"
                if bv == "differ":
                    mnote = (f"\ncompared by value + size: {passive_cmp.fmt(bsa)} -> {passive_cmp.fmt(bsb)} "
                             f"({' + '.join(bwhat)} differ){tail}")
                else:
                    side = " / ".join(d.label for d, s in ((a, bsa), (b, bsb)) if s["value"] is None or not s["size"])
                    mnote = (f"\nsources disagree on {' + '.join(bwhat)}: not judged the same{tail}" if bwhat else
                             f"\nvalue or size not readable on {side}: not compared{tail}")
                    mwhy = [{"code": "SOURCE_CONFLICT_OPEN" if bwhat else "VALUE_UNREADABLE", "side": "both",
                             "note": ("來源互相矛盾，無法判定規格是否相同" if bwhat else f"{side} 的值或尺寸讀不出，沒有比對")}]
            # owner 2026-12-07 / 2026-12-09: part identity = manufacturer part number, each side on its OWN evidence
            # (rule-fix spec D02 2.3). Cross-design: the company PN carries no information, so the verdict decides.
            # Rev-to-rev (owner 2026-12-09): a company PN change whose BOM part numbers meet is not a part change;
            # everything else keeps the row as it was (a company PN change inside one PN system is a fact).
            mvd = passive_cmp.mpn_verdict(a, b, r, cfg)
            mres, ma, mb = mvd["result"], mvd["A"]["strong"], mvd["B"]["strong"]
            mstat = stats.setdefault("mpn", {}) if stats is not None else {}
            mstat[mres] = mstat.get(mres, 0) + 1
            if bom_only:
                pass                                   # the spec compare above is the verdict of a passive
            elif not cross:
                if mres == "same" and mvd["set_equal"]:
                    mstat.setdefault("rev_same_parts", []).append(r)
                    continue
                if mres == "same":      # shared maker part number, but the approved lists are not the same set
                    mnote = (f"\nmanufacturer part number lists overlap but are not identical: "
                             f"{', '.join(sorted(ma))} -> {', '.join(sorted(mb))}")
                if mres == "differ":
                    mnote = f"\nmanufacturer part number differs: {', '.join(sorted(ma))} -> {', '.join(sorted(mb))}"
                # GPT review 2026-12-09: the company PN change is a fact and stays a normal row; every other evidence
                # case says how far the maker part number could be checked (a note, never a verdict change here).
                elif mres == "same_unverified":
                    only = " / ".join(d.label for d, m in ((a, ma), (b, mb)) if not m)
                    mnote = f"\nmanufacturer part number: symbol part numbers match, BOM of {only} carries none (not verified)"
                elif mres == "suspect":
                    xa, xb = (ma or mvd["A"]["weak"]), (mb or mvd["B"]["weak"])
                    only = " / ".join(d.label for d, m in ((a, ma), (b, mb)) if not m)
                    mnote = (f"\nmanufacturer part number may differ (suspected part change): {', '.join(sorted(xa))} -> "
                             f"{', '.join(sorted(xb))}; {only} has symbol evidence only")
                elif mres == "multi":
                    side = " / ".join(d.label for d, e in ((a, mvd["A"]), (b, mvd["B"])) if not e["complete"])
                    mnote = (f"\nmanufacturer part number candidates do not match and the list may be incomplete on "
                             f"{side}: not judged ({', '.join(sorted(ma))} -> {', '.join(sorted(mb))})")
                elif mres == "none":
                    side = " / ".join(d.label for d, m in ((a, ma), (b, mb)) if not m)
                    mnote = f"\nmanufacturer part number not readable on {side}: compared by company PN only"
            else:
                cx["mpn_" + {"same": "same", "same_unverified": "same", "differ": "differ",
                             "suspect": "differ"}.get(mres, "unknown")] += 1
                if mres in ("same", "same_unverified"):
                    continue
                if mres == "differ":
                    mnote = f"\nmanufacturer part number differs: {', '.join(sorted(ma))} -> {', '.join(sorted(mb))}"
                elif mres == "suspect":
                    msusp = True
                    xa, xb = (ma or mvd["A"]["weak"]), (mb or mvd["B"]["weak"])
                    only = " / ".join(d.label for d, m in ((a, ma), (b, mb)) if not m)
                    mnote = (f"\nmanufacturer part number may differ (suspected part change): {', '.join(sorted(xa))} -> "
                             f"{', '.join(sorted(xb))}; {only} has symbol evidence only")
                elif mres == "multi":
                    side = " / ".join(d.label for d, e in ((a, mvd["A"]), (b, mvd["B"])) if not e["complete"])
                    mnote = (f"\nmanufacturer part number candidates do not match and the list may be incomplete on "
                             f"{side}: not judged ({', '.join(sorted(ma))} -> {', '.join(sorted(mb))})")
                    mwhy = [{"code": "MPN_MULTI_CANDIDATE", "side": "both", "note": "兩版 BOM 的廠商料號沒有相同者，但候選清單可能不完整"}]
                else:
                    side = " / ".join(d.label for d, m in ((a, ma), (b, mb)) if not m)
                    mnote = f"\nmanufacturer part number not readable on {side}: compared by company PN only"
                    mwhy = [{"code": "NO_MPN_EVIDENCE", "side": "both", "note": f"{side} 拿不到足夠的廠商料號證據，無法核對是否同一顆料"}]
            for lab, flag in ((a.label, mvd["conflict"]["A"]), (b.label, mvd["conflict"]["B"])):
                if flag and (mnote or cross) and not bom_only:
                    mnote += f"\nBOM and symbol part numbers disagree on {lab}"
            same_spec = _norm_desc(ia.desc) == _norm_desc(ib.desc)
            was_alt = ib.pn in {x[0] for x in ia.alternates}
            sev = "WARN" if msusp else "INFO" if (same_spec or was_alt) else "WARN"
            why = "same description (second-source swap)" if same_spec else (
                "new main PN was an approved alternate in A" if was_alt else "description changed")
            why += mnote
            out.append(_f(a, b, category="BOM", rule="BOM_PN_CHANGED", severity=sev,
                          title=f"{r} main PN {ia.pn} -> {ib.pn}",
                          detail=f"A: {ia.desc} | {ia.spec}\nB: {ib.desc} | {ib.spec}\n{why}",
                          refdes=[r], evidence=dict({"A": ia.pn, "B": ib.pn},
                                                     **({"verdict_reasons": mwhy} if mwhy else {}))))
        # collapse identical BOM_PN_CHANGED (same A->B PN pair) into one finding per pair
        out = _collapse_bom(out)

    # ------------------------------------------------------------ connectivity
    ad, bd, aliased = _diode_pin_alias(a, b)
    out += _diff_connectivity(ad, bd, sym, cfg, aliased, rail_map)
    return out


def _low_ohm_mpn_changed(a: Design, b: Design, r: str, cfg: dict) -> tuple[str, str] | None:
    """v0.5.0 (owner 2026-12-14): a current-sense resistor whose value and size were judged the same can still be another part
    (Base board RS1 to RS4, 0.5 mohm: the only different character of the part number is the temperature coefficient).
    (part numbers of A, of B) when ALL hold: resistor, 0 < R < 1 ohm on both sides, no source conflict, both BOM part
    number lists complete and none in common. The caller has judged value and size the same."""
    if passive_cmp.kind_of(r, cfg) != "res":
        return None
    sa, sb = passive_cmp.spec(a, r, "res", cfg), passive_cmp.spec(b, r, "res", cfg)
    if any(s["value"] is None or not 0 < s["value"] < 1 or s["conflict"] for s in (sa, sb)):
        return None
    m = passive_cmp.mpn_verdict(a, b, r, cfg)
    if m["result"] != "differ":
        return None
    return ", ".join(sorted(m["A"]["strong"])), ", ".join(sorted(m["B"]["strong"]))


def _low_ohm_row(a: Design, b: Design, r: str, mpns: tuple[str, str]) -> Finding:
    ia, ib = a.bom[r], b.bom[r]
    return _f(a, b, category="BOM", rule="BOM_PN_CHANGED", severity="INFO", title=f"{r} main PN {ia.pn} -> {ib.pn}",
              detail=f"A: {ia.desc} | {ia.spec}\nB: {ib.desc} | {ib.spec}\nlow-ohm resistor: value and size are the same, "
                     f"manufacturer part number differs: {mpns[0]} -> {mpns[1]}",
              refdes=[r], evidence={"A": ia.pn, "B": ib.pn})


def _collapse_bom(fs: list[Finding]) -> list[Finding]:
    keep, groups = [], defaultdict(list)
    for f in fs:
        if f.rule in ("BOM_PN_CHANGED", "BOM_ALT_CHANGED"):
            groups[(f.rule, f.title.split(" ", 1)[1], f.detail)].append(f)
        else:
            keep.append(f)
    for (rule, _t, _d), g in groups.items():
        g.sort(key=lambda f: natkey(f.refdes[0]))
        f0 = g[0]
        refs = [x.refdes[0] for x in g]
        if len(g) > 1:
            f0.title = f"{len(g)} parts: " + f0.title.split(" ", 1)[1]
            f0.detail = f"RefDes: {', '.join(refs)}\n" + f0.detail
        f0.refdes = refs
        f0.key = f"{rule}|{f0.evidence.get('A')}|{f0.evidence.get('B')}|" + (f0.key if rule == "BOM_ALT_CHANGED" else "")
        f0.finalize()
        keep.append(f0)
    return keep


_DIODE_RX = re.compile(r"^P?D\d")
_DIODE_PIN = {"A": "1", "K": "2", "C": "2"}
_Q_RX = re.compile(r"^P?Q\d")
_Q_NAME = {"G": "G", "GATE": "G", "S": "S", "SOURCE": "S", "D": "D", "DRAIN": "D",
           "B": "B", "BASE": "B", "E": "E", "EMITTER": "E", "C": "C", "COLLECTOR": "C"}


def _diode_pin_alias(a: Design, b: Design) -> tuple[Design, Design, set[str]]:
    """Owner 2026-12-10: on a diode (RefDes D<n> / PD<n>) pin 1 = A (anode), pin 2 = K or C (cathode). When one side names
    the two pins A / K (or A / C) and the other side 1 / 2, the letter side is renamed to numbers for the connectivity
    compare only (copies; the designs themselves and every other check keep their own pin names)."""
    import copy
    pins = lambda d, r: {k[1] for k in d.pins_of(r)}
    ren: dict[str, set[str]] = {"A": set(), "B": set()}
    for r in set(a.parts) & set(b.parts):
        if not _DIODE_RX.match(r):
            continue
        pa, pb = {p.upper() for p in pins(a, r)}, {p.upper() for p in pins(b, r)}
        num = {"1", "2"}
        if pa <= set(_DIODE_PIN) and len(pa) == 2 and "A" in pa and pb <= num:
            ren["A"].add(r)
        elif pb <= set(_DIODE_PIN) and len(pb) == 2 and "A" in pb and pa <= num:
            ren["B"].add(r)

    # owner 2026-12-10: transistors / MOSFETs (Q<n> / PQ<n>): one side D G S or B C E, the other 1 2 3. The numbered side
    # is renamed by its own symbol pin names (GATE / SOURCE / DRAIN / BASE / EMITTER / COLLECTOR or G / S / D / B / E / C);
    # without names a MOSFET uses 1 = G, 2 = S, 3 = D (sample NTK3043 / BSS123W); a BJT without names is never guessed.
    qmap: dict[str, dict[str, dict[str, str]]] = {"A": {}, "B": {}}
    for r in set(a.parts) & set(b.parts):
        if not _Q_RX.match(r):
            continue
        for let, num, side in ((a, b, "B"), (b, a, "A")):
            pl, pn = {p.upper() for p in pins(let, r)}, {k[1] for k in num.pins_of(r)}
            if pn != {"1", "2", "3"} or pl not in ({"D", "G", "S"}, {"B", "C", "E"}):
                continue
            m = {}
            for x in pn:
                nm = re.sub(r"[^A-Z]", "", (num.pin_name.get((r, x)) or "").upper())
                m[x] = _Q_NAME.get(nm, "")
            if set(m.values()) != pl:
                m = dict(zip("123", "GSD")) if pl == {"D", "G", "S"} else {}
            if m:
                qmap[side][r] = m

    def apply(d: Design, refs: set[str], qm: dict | None = None) -> Design:
        qm = qm or {}
        if not refs and not qm:
            return d
        def f(k):
            if k[0] in refs and k[1].upper() in _DIODE_PIN:
                return (k[0], _DIODE_PIN[k[1].upper()])
            if k[0] in qm and k[1] in qm[k[0]]:
                return (k[0], qm[k[0]][k[1]])
            return k
        n = copy.copy(d)
        n.pin_net = {f(k): v for k, v in d.pin_net.items()}
        n.nets = {net: [f(k) for k in ks] for net, ks in d.nets.items()}
        n.__dict__.pop("_pins_idx", None)
        return n
    aliased = ren["A"] | ren["B"] | set(qmap["A"]) | set(qmap["B"])       # handled here: the whole-part verdict skips them
    return apply(a, ren["A"], qmap["A"]), apply(b, ren["B"], qmap["B"]), aliased


# rule fix B (2026-12-14): names of added pins that are plainly ground / thermal pad. Whole name, case ignored, netlist
# quoting removed first. config compare.symbol_pins.added_ground_pin_name_regex
ADDED_GROUND_PIN = [r"^GND(_\d+)?$", r"^E-PAD(_\d+)?$"]
SYM_NOTE = ("pin-by-pin results are keyed on the pin number; the symbol was replaced, so the same pin number does not "
            "prove the same function")
SYM_MOVED_NOTE = "this part also has a net change on a pin number both symbols share, see that finding"
_UNCONNECTED = "(unconnected)"


def _symbol_pin_changes(a: Design, b: Design, cfg: dict, aliased: set[str], moved_refs: set[str]):
    """Rule fix B: ONE finding per part whose two symbols define different pin-number sets (SYMBOL_PINS_CHANGED|RefDes),
    in place of one PIN_CONNECTED / PIN_DISCONNECTED row per renumbered pin. Parts the diode / transistor alias already
    maps are left alone. Renumbered pin = a pin number only one of the two symbols has. Connection state of a pin = its
    net name as written (the NC dummy net is a net like any other) or 'unconnected'; never normalised, counts kept.

      same pin count, same multiset of states, ONE state           INFO  nothing a renumbering could have swapped
      same pin count, same multiset, two or more states            WARN  pin order cannot be checked
      old set is a proper subset of the new one, every added pin named GND_n / E-PAD_n, on a ground net (ground.regex)
        that an existing ground pin of the SAME part already uses  INFO
      only added pins, all on ground, name unclear or another ground net   WARN
      anything else (pins removed, counts or multisets differ)     WARN  added and removed pins listed with their nets

    Net changes on pin numbers both symbols share are NOT touched: PIN_MOVED / NET_SPLIT / ... report them as before.
    Returns (findings, {(RefDes, pin)} the per-pin rows that are covered by a whole-part finding)."""
    sc = ((cfg.get("compare") or {}).get("symbol_pins") or {})
    if sc.get("whole_part", True) is False:
        return [], set()
    pats = [re.compile(x, re.I) for x in (sc.get("added_ground_pin_name_regex") or ADDED_GROUND_PIN)]
    gnd = re.compile(cfg["ground"]["regex"])
    out, covered = [], set()

    def name(d: Design, r: str, p: str) -> str:
        n = d.pin_name.get((r, p), "")
        if not n:
            pr = d.prim(r)
            n = next((nm for nm, nums in (pr.pins if pr else {}).items() if p in nums), "")
        return unquote_pin(n)

    def row(d: Design, r: str, p: str) -> str:
        nm = name(d, r, p)
        return f"{p}" + (f" ({nm})" if nm and nm.upper() != p.upper() else "") + f" = {d.pin_net.get((r, p), _UNCONNECTED)}"

    for r in sorted(set(a.parts) & set(b.parts), key=natkey):
        pra, prb = a.prim(r), b.prim(r)
        if r in aliased or pra is None or prb is None:
            continue
        sa = set(pra.all_pin_numbers()) | {k[1] for k in a.pins_of(r)}
        sb = set(prb.all_pin_numbers()) | {k[1] for k in b.pins_of(r)}
        if sa == sb:
            continue
        gone, new = sorted(sa - sb, key=natkey), sorted(sb - sa, key=natkey)
        st_a = Counter(a.pin_net.get((r, p), _UNCONNECTED) for p in gone)
        st_b = Counter(b.pin_net.get((r, p), _UNCONNECTED) for p in new)
        extra = []
        if len(sa) == len(sb) and st_a == st_b:
            if len(st_a) == 1:
                case, sev = "renumbered_same", "INFO"
                title = (f"{r} symbol pin numbers changed: {len(new)} pin(s) renumbered, all on {next(iter(st_a))}, "
                         f"no connection change found")
            else:
                case, sev = "renumbered_mixed", "WARN"
                title = (f"{r} symbol pin numbers changed: {len(new)} pin(s) renumbered over {len(st_a)} nets, "
                         f"pin order cannot be checked pin by pin")
        elif not gone and new:
            nets = {b.pin_net.get((r, p), _UNCONNECTED) for p in new}
            all_gnd = all(n != _UNCONNECTED and gnd.fullmatch(n) for n in nets)
            old_gnd = {a.pin_net[k] for k in a.pins_of(r) if gnd.fullmatch(a.pin_net[k])}
            named = all(any(x.fullmatch(name(b, r, p)) for x in pats) for p in new)
            if all_gnd and named and nets <= old_gnd:
                case, sev = "added_ground", "INFO"
                title = f"{r} symbol gained {len(new)} ground / thermal-pad pin(s) on {', '.join(sorted(nets))}"
            elif all_gnd:
                case, sev = "added_ground_unclear", "WARN"
                title = f"{r} symbol gained {len(new)} pin(s), all grounded: confirm what the new pins are"
                extra.append("why not INFO: " + ("pin name is not GND_n / E-PAD_n" if not named else
                             f"ground net differs from the part's existing ground pins ({', '.join(sorted(old_gnd)) or 'none'})"))
            else:
                case, sev = "changed", "WARN"
                title = f"{r} symbol pin numbers changed: {len(new)} pin(s) added, 0 removed, connections differ"
        else:
            case, sev = "changed", "WARN"
            title = f"{r} symbol pin numbers changed: {len(new)} pin(s) added, {len(gone)} removed, connections differ"
        if case == "changed":
            dif = sorted(set(st_a) | set(st_b))
            extra.append("pins per net, old -> new: " + ", ".join(f"{n} {st_a.get(n, 0)} -> {st_b.get(n, 0)}" for n in dif
                                                                    if st_a.get(n, 0) != st_b.get(n, 0)))
        detail = [f"old-only pins ({len(gone)}): " + (", ".join(row(a, r, p) for p in gone) or "-"),
                  f"new-only pins ({len(new)}): " + (", ".join(row(b, r, p) for p in new) or "-")] + extra
        if r in moved_refs:
            detail.append(SYM_MOVED_NOTE)
        detail.append(SYM_NOTE)
        out.append(_f(a, b, category="CONN", rule="SYMBOL_PINS_CHANGED", severity=sev, title=title,
                      detail="\n".join(detail), refdes=[r], key=f"SYMBOL_PINS_CHANGED|{r}",
                      nets=sorted((set(st_a) | set(st_b)) - {_UNCONNECTED}),
                      evidence={"case": case, "A": a.parts[r].primitive, "B": b.parts[r].primitive,
                                "old": [[p, name(a, r, p), a.pin_net.get((r, p), "")] for p in gone],
                                "new": [[p, name(b, r, p), b.pin_net.get((r, p), "")] for p in new],
                                "moved_on_common_pin": r in moved_refs}))
        covered |= {(r, p) for p in gone} | {(r, p) for p in new}
    return out, covered


def _diff_connectivity(a: Design, b: Design, sym: set[str], cfg: dict | None = None,
                       aliased: set[str] | None = None, rail_map: dict | None = None) -> list[Finding]:
    from . import rewire                      # here: rewire -> netrules -> drc, and drc is imported by callers of this module first
    out: list[Finding] = []
    a2b = _best_match(a.nets, b.pin_net)
    b2a = _best_match(b.nets, a.pin_net)

    def mapped(na, nb):
        return a2b.get(na) == nb and b2a.get(nb) == na

    # renames: mutually matched nets whose name differs (membership changes reported separately)
    both_parts = set(a.parts) & set(b.parts)
    for na, nb in sorted(a2b.items()):
        if na == nb or not mapped(na, nb):
            continue
        sa = {p for p in a.nets[na] if p[0] in both_parts}
        sb = {p for p in b.nets[nb] if p[0] in both_parts}
        auto = bool(re.fullmatch(r"N\d+", nb))
        same = sa == sb
        out.append(_f(a, b, category="CONN", rule="NET_RENAMED",
                      severity="WARN" if (auto or not same) else "INFO",
                      title=f"net {na} renamed to {nb}" + (" (auto-generated name!)" if auto else ""),
                      detail=(f"{len(sb)} pins, identical membership" if same
                              else f"membership also changed: {len(sa)} -> {len(sb)} pins (see pin findings)"),
                      nets=[na, nb], refdes=sorted({p[0] for p in sb}, key=natkey)[:6],
                      refdes_all=sorted({p[0] for p in a.nets[na]} | {p[0] for p in b.nets[nb]}, key=natkey)))

    # v0.5.5: a two-pin part drawn the other way round and re-wired at ONE end shows as two moved pins; exchange its old pins first
    turned = rewire.turned(a, b, cfg, mapped) if cfg is not None else {}
    a = pinswap.flipped(a, turned)

    # per-pin moves
    moves: dict[tuple[str, str], list] = defaultdict(list)
    for k in set(a.pin_net) & set(b.pin_net):
        na, nb = a.pin_net[k], b.pin_net[k]
        if not mapped(na, nb) and not (na == nb and k[0] in turned):        # a turned part: its other end stayed where it was
            moves[(na, nb)].append(k)

    # pin swap on one part: pin p X->Y and pin q Y->X  => one root cause.
    # 2-pin non-polarized part: electrically equivalent (INFO). Anything else: real swap (WARN).
    swapped = set()
    by_ref: dict[str, list] = defaultdict(list)
    for (na, nb), ks in moves.items():
        for k in ks:
            by_ref[k[0]].append((k, na, nb))
    rw = rewire.Rewire(a, b, cfg, rail_map, moves, mapped) if cfg is not None and moves else None
    for r in sorted(by_ref, key=natkey):
        lst = by_ref[r]
        for i, (k1, x1, y1) in enumerate(lst):
            if k1 in swapped:
                continue
            for k2, x2, y2 in lst[i + 1:]:
                if k2 in swapped or not (x1 == y2 and y1 == x2):
                    continue
                swapped |= {k1, k2}
                pr = b.prim(r)
                why = ""
                if cfg is None:                    # no config (old callers): the plain prefix list, as before v0.5.4
                    equiv = _prefix(r) in sym and pr is not None and len(pr.all_pin_numbers()) == 2
                else:                              # v0.5.4: the one equivalence test the short count uses too
                    equiv, why = pinswap.equivalent(a, b, r, cfg)
                    if not why.startswith(("料別", "the two revisions")):
                        why = ""                   # other reasons: the WARN text stays as before
                pins = sorted([k1, k2], key=lambda k: natkey(k[1]))
                x1, y1 = a.pin_net[pins[0]], a.pin_net[pins[1]]     # title follows pin order, not set iteration order
                desc = ", ".join(f"{_pin(k)}{b.pin_paren(k)} {a.pin_net[k]} -> {b.pin_net[k]}" for k in pins)
                rule = "PIN_SWAP_EQUIV" if equiv else "PINS_SWAPPED"
                sev, mark, line, ev = (rw.judge(rule, pins, {k: (a.pin_net[k], b.pin_net[k]) for k in pins}) if rw and not equiv
                                       else (level(rule) if equiv else level(rule, "W3"), "", "", {}))
                out.append(_f(a, b, category="CONN", rule=rule, severity=sev,
                              title=(f"{r} pins swapped between {x1} / {y1} (electrically equivalent)" if equiv
                                     else f"{r} pins {pins[0][1]} and {pins[1][1]} swapped nets ({x1} <-> {y1}){mark}"),
                              detail=("2-pin non-polarized part; connection unchanged electrically. " if equiv else
                                      f"2-pin part, not taken as equivalent: {why}. " if why else "")
                                     + desc + (f"\n{line}" if line else ""), evidence=ev,
                              refdes=[r], nets=sorted([x1, y1]), pins=[_pin(k) for k in pins]))
                break

    for (na, nb), ks in sorted(moves.items()):
        ks = sorted((k for k in ks if k not in swapped), key=lambda k: (natkey(k[0]), natkey(k[1])))
        if not ks:
            continue
        a_rest = [p for p in a.nets[na] if p in b.pin_net and p not in ks]
        nb_is_new = nb not in a.nets and b2a.get(nb) == na
        if not a_rest and nb in b.nets and len(b.nets[nb]) > len(ks):
            rule, title = "NET_MERGED", f"net {na} merged into {nb}"
        elif a_rest and nb_is_new:
            rule, title = "NET_SPLIT", f"net {na} split: {len(ks)} pin(s) now on {nb}"
        else:
            rule, title = "PIN_MOVED", f"{len(ks)} pin(s) moved {na} -> {nb}"
        auto = bool(re.fullmatch(r"N\d+", nb))
        if auto:
            title += " (auto-generated net name)"
        sev, mark, line, ev = (rw.judge(rule, ks, {k: (na, nb) for k in ks}) if rw else (level(rule, "W3"), "", "", {}))
        title += mark
        flip = [r for r in turned if any(k[0] == r for k in ks)]
        left = [_pin(p) for p in a_rest]
        out.append(_f(a, b, category="CONN", rule=rule, severity=sev, title=title,
                      detail=("pins: " + ", ".join(f"{_pin(k)}{b.pin_paren(k)}" for k in ks)
                              + (f"\npins remaining on {na}: {', '.join(left)}" if rule == "NET_SPLIT" else "")
                              + (f"\ndrawn the other way round as well: {', '.join(flip)} (pin numbers of {b.label})" if flip else "")
                              + (f"\n{line}" if line else "")),
                      refdes=sorted({k[0] for k in ks}, key=natkey), nets=[na, nb],
                      pins=[_pin(k) for k in ks], evidence={"A": na, "B": nb, **ev}))

    # rule fix B (2026-12-14): a part whose symbol pin numbers changed gets ONE whole-part finding; its renumbered pins
    # are not listed pin by pin below. Pins both symbols share stay with the rules above and below.
    whole, covered = (_symbol_pin_changes(a, b, cfg, aliased or set(), set(by_ref)) if cfg is not None else ([], set()))
    out += whole
    # pins connected only in one revision (part present in both)
    for k in sorted(set(a.pin_net) - set(b.pin_net)):
        if k in covered:
            continue
        if k[0] in b.parts:
            out.append(_f(a, b, category="CONN", rule="PIN_DISCONNECTED", severity="WARN",
                          title=f"{_pin(k)}{a.pin_paren(k)} no longer connected (was {a.pin_net[k]})",
                          refdes=[k[0]], nets=[a.pin_net[k]], pins=[_pin(k)]))
    for k in sorted(set(b.pin_net) - set(a.pin_net)):
        if k in covered:
            continue
        if k[0] in a.parts:
            out.append(_f(a, b, category="CONN", rule="PIN_CONNECTED", severity="WARN",
                          title=f"{_pin(k)}{b.pin_paren(k)} newly connected to {b.pin_net[k]}",
                          refdes=[k[0]], nets=[b.pin_net[k]], pins=[_pin(k)]))
    return out
