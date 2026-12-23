"""Per-part BOM comparison data (rule-fix spec D04 4.7, 2026-12-09). Written once per compare by the engine as
bom_compare_<A>_vs_<B>.json; the later "BOM comparison" page and the Excel sheet only READ it. Every part of U_all is
stored, the unchanged ones too. Result tags are a list and co-exist. finding_keys point back to the review list:
there is no second key. Pure function of the two designs + the final findings; never changes a finding."""
from __future__ import annotations

import re

from ..model import Design, natkey
from . import passive_cmp

SCHEMA = 1
KEY_RULES = {"BOM_PN_CHANGED", "BOM_ALT_CHANGED", "BOM_MPN_NOT_FOUND", "BOM_VALUE_MISMATCH", "BOM_REF_NOT_IN_NETLIST",
             "BOM_NI_CONFLICT", "BOM_NETLIST_MISMATCH", "PART_SYMBOL_CHANGED", "SPEC_SOURCE_CONFLICT", "STUFF_CHANGED",
             "PART_ADDED", "PART_REMOVED", "STUFF_MARK_CONFLICT"}


def _side(d: Design, cov: dict | None, cfg: dict) -> dict:
    items = {id(it): it for it in (d.bom or {}).values()} if d.bom is not None else {}
    with_mpn = sum(1 for it in items.values()
                   if it.refdes and passive_cmp.mpn_evidence(d, it.refdes[0], cfg)["strong"]) if items else 0
    c = cov or {}
    return {"label": d.label,
            "bom_file": next((s.path for s in d.sources if s.role == "bom"), ""), "bom_format": d.bom_format,
            "rows": len(items), "rows_with_mpn": with_mpn, "parts": len(d.bom or {}) if d.bom is not None else 0,
            "netlist_parts": len(d.parts), "coverage_state": c.get("state", ""),
            "missing_parts": list(c.get("missing") or []), "extra_parts": list(c.get("extra") or []),
            "limits": list(c.get("limits") or []), "excluded": list(c.get("excluded") or []),
            "unverified_parts": list(c.get("unverified") or []),
            # spec not compared (D03 3.3): R / L / C whose value column holds text that does not parse as a value
            "value_not_read": sorted((r for r, it in (d.bom or {}).items() if it.value_ok is False), key=natkey)
            if d.bom is not None else []}


def _mpn(e: dict, conflict: bool, known: bool) -> dict:
    return {"strong": sorted(e["strong"]), "strong_complete": bool(e["complete"]), "weak": sorted(e["weak"]),
            "main_alt_known": known, "side_conflict": conflict}


def _spec(s: dict) -> dict:
    if not s:
        return {}
    src = s.get("src") or {}
    return {"value": {"v": None if s["value"] is None else passive_cmp.fmt(passive_cmp._one(s["unit"], s["value"]), False),
                      "src": src.get("value", "")},
            "size": {"v": s["size"] or None, "src": src.get("size", "")},
            "rating": {"v": s["volt"] or None, "src": src.get("rating", "")},
            "conflicts": list(s.get("conflict") or [])}


def build(a: Design, b: Design, cfg: dict, findings: list, cov_a: dict | None = None, cov_b: dict | None = None,
          keep: dict | None = None) -> dict:
    """keep (v0.5.0): filled with RefDes -> {"A": spec, "B": spec, "fields": judge_fields()} of the passives as judged here, for lookup.py: the BOM page shows
    the readings of THIS run of the compare, never a second one. The returned data does not change with it."""
    boms = [set(d.bom or {}) if d.bom is not None else set() for d in (a, b)]
    nets = [set(a.parts), set(b.parts)]
    u_all = boms[0] | boms[1] | nets[0] | nets[1]
    company = set((cfg.get("dnp") or {}).get("company_bom_formats", ["ERP", "Agile", "NVIDIA"]))
    pw = re.compile((((cfg.get("compare") or {}).get("power_parts") or {}).get("refdes_regex")) or r"(?!)")
    keys: dict[str, list[str]] = {}
    reasons: dict[str, list[dict]] = {}
    for f in findings:
        if f.rule in KEY_RULES:
            for r in f.refdes:
                keys.setdefault(r, []).append(f.key)
                for w in getattr(f, "verdict_reasons", None) or (f.evidence or {}).get("verdict_reasons") or []:
                    if w not in reasons.setdefault(r, []):
                        reasons[r].append(dict(w))
    parts = []
    for r in sorted(u_all, key=natkey):
        kind = passive_cmp.kind_of(r, cfg)
        in_bom = {"A": r in boms[0], "B": r in boms[1]}
        rec = {"refdes": r, "kind": kind, "in_bom": in_bom, "in_netlist": {"A": r in nets[0], "B": r in nets[1]},
               "power_part": bool(pw.match(r)),
               "company_pn": {"A": a.bom[r].pn if in_bom["A"] else "", "B": b.bom[r].pn if in_bom["B"] else ""},
               "results": [], "reasons": reasons.get(r, []), "finding_keys": sorted(set(keys.get(r, [])))}
        tags = rec["results"]
        v = passive_cmp.mpn_verdict(a, b, r, cfg)
        rec["mpn"] = {"A": _mpn(v["A"], v["conflict"]["A"], a.bom_format in company),
                      "B": _mpn(v["B"], v["conflict"]["B"], b.bom_format in company)}
        both = in_bom["A"] and in_bom["B"]
        if kind:
            _, what, sa, sb = passive_cmp.compare(a, b, r, cfg) if both or (r in nets[0] and r in nets[1]) else ("", [], {}, {})
            # the SAME verdict as the findings (Codex PR 92 round 9): compare() may fill the value in from the maker part number
            res = passive_cmp.judge(sa, sb, value_same=bool(sb.get("value_by_mpn"))) if sa else ("", [])
            if sa and sb.get("value_by_mpn"):
                rec["value_by_mpn"] = True
            full = {"A": sa or passive_cmp.spec(a, r, kind, cfg), "B": sb or passive_cmp.spec(b, r, kind, cfg)}
            if keep is not None:
                keep[r] = dict(full, fields=passive_cmp.judge_fields(sa, sb, bool(sb.get("value_by_mpn"))) if sa else {})
            rec["spec"] = {"A": _spec(full["A"]), "B": _spec(full["B"])}
            if res[0] == "same":
                tags.append("SPEC_SAME")
            elif res[0] == "differ":
                tags.append("SPEC_DIFF")
                if "rating" in res[1]:
                    tags.append("RATING_LOWER")
            elif res[0] == "unknown":
                tags.append("UNKNOWN")
            if any(rec["spec"][s].get("conflicts") for s in "AB"):
                tags.append("SOURCE_CONFLICT")
        elif both:
            tags.append({"same": "MPN_SAME" if v["set_equal"] else "MPN_SET_CHANGED", "differ": "MPN_CHANGED",
                         "suspect": "MPN_SUSPECT", "same_unverified": "MPN_UNVERIFIED_SIDE"}.get(v["result"], "UNKNOWN"))
            if v["conflict"]["A"] or v["conflict"]["B"]:
                tags.append("SOURCE_CONFLICT")
        if not both:
            tags.append("ONLY_" + ("A" if in_bom["A"] else "B") if (in_bom["A"] or in_bom["B"]) else "NO_BOM")
        parts.append(rec)
    inp = (cfg.get("input_gate") or {})
    return {"schema": SCHEMA, "apply_verdict": bool(inp.get("apply_verdict", False)), "sides": {"A": _side(a, cov_a, cfg), "B": _side(b, cov_b, cfg)},
            "populations": {"U_bom": len(boms[0] & boms[1]), "U_net": len(nets[0] & nets[1]), "U_all": len(u_all)},
            "note": "parts = unique RefDes (顆); findings are counted in rows (筆): never add the two",
            "parts": parts}


def summary(data: dict) -> dict:
    out: dict[str, int] = {}
    for p in data.get("parts") or []:
        for t in p["results"]:
            out[t] = out.get(t, 0) + 1
    return dict(sorted(out.items()))
