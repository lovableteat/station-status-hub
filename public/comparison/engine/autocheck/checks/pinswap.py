"""Equivalent pin swap of a 2-pin part (v0.5.4, design v1.0 sections 3 and 4): ONE test for the diff (PIN_SWAP_EQUIV
against PINS_SWAPPED) and for the short / isolated-pin count (shortopen.short_open flips such parts back in the old
revision first, so a capacitor drawn the other way round is never a short).

Equivalent = the part is in both revisions, both symbols have exactly 2 pins, the two nets are different and valid, old
(pin 1, pin 2) nets = new (pin 2, pin 1) nets, the RefDes prefix is in parts.equiv_swap_prefixes, and:
  - C / PC only when the NEW revision says MLCC (BOM description, then the DSN properties, then the symbol name; a part
    without a BOM row uses the DSN). Not MLCC, or the type cannot be told (BOM and DSN disagree, nothing readable):
    not equivalent, reason given.
  - veto: the two revisions' own values already say another kind of part (a capacitance against a resistance or an
    inductance). Only fields the tool already reads; no new part classes.
parts.symmetric_prefixes is left as it is for the other rules that sort parts with it."""
from __future__ import annotations

import re

from ..model import Design
from ..values import parse_ind, parse_res, parse_res_loose
from .drc import _prefix

NEW_PREFIXES = ["PR", "PL", "PF", "PG", "PC"]
CAPS = ("C", "PC")


def prefixes(cfg: dict) -> set[str]:
    p = cfg.get("parts") or {}
    if p.get("equiv_swap_prefixes") is not None:
        return {str(x).upper() for x in p["equiv_swap_prefixes"]}
    old = [str(x).upper() for x in (p.get("symmetric_prefixes") or [])]
    return set(old) | set(NEW_PREFIXES)


def mlcc_of(d: Design, r: str, cfg: dict) -> tuple[bool | None, str]:
    """(True = MLCC, False = another type, None = cannot tell, where from)."""
    cc = cfg.get("capacitor") or {}
    rx = re.compile(cc.get("mlcc_bom_regex", r"\bMLCC\b"), re.I)
    said = []
    if d.stuffed(r) and d.bom and r in d.bom and (d.bom[r].desc or "").strip() and (
            rx.search(d.bom[r].desc) or d.bom_format != "OrCAD"):
        said.append((bool(rx.search(d.bom[r].desc)), "BOM"))
    props = d.dsn_props.get(r, {}) or {}
    for k in cc.get("mlcc_dsn_properties", []) or []:
        txt = str(props.get(k, "") or "")
        if txt.strip():
            said.append((bool(rx.search(txt)), f"DSN {k}"))
            break
    if len(said) == 2 and said[0][0] != said[1][0]:
        return None, f"{said[0][1]} / {said[1][1]} disagree"
    if said:
        return said[0]
    pr = d.prim(r)
    prx = cc.get("mlcc_primitive_regex")
    if pr is not None and prx and re.search(prx, pr.name or "", re.I):
        return True, "symbol name"
    return None, "nothing readable"


# a capacitance needs a metric prefix right before F, starting the token: part-number style resistor values such as
# 10KR2F-26-GP / 0R2F-7-GP ("2F" = tolerance code) must not read as 2 farad (2026-12-21 laptop run: 343 R / PR / RS)
CAP_UNIT = re.compile(r"(?<![A-Z0-9.])\d+(?:\.\d+)?\s*[PNUµM]F(?![A-Z])", re.I)


# ceramic dielectric codes: "X7R" must not read as a 7 ohm resistor (Codex r2 #2)
DIELECTRIC = re.compile(r"(?<![A-Z0-9])(?:[XYZ]\d[A-Z]|C0G|NP0)(?![A-Z0-9])", re.I)


def _unit(v: str) -> str:
    """Kind of part the value text says, or "" when it does not say clearly (then it never vetoes a swap)."""
    v = DIELECTRIC.sub("DIELECTRIC", v)      # a word, not a blank: "C0G 5 % 50V" must not start with a bare 5 (r3 #1)
    if parse_ind(v) is not None:
        return "H"
    if CAP_UNIT.search(v):              # not parse_cap: it raises on "µF" (values.py, existing)
        return "F"
    if parse_res(v) is not None or parse_res_loose(v) is not None:
        return "ohm"
    return ""


def equivalent(a: Design, b: Design, r: str, cfg: dict) -> tuple[bool, str]:
    """(equivalent, why not). Call only for a part whose two pins swapped nets (diff) or to look for one (shortopen)."""
    if r in a.parts and r in b.parts:
        ka, kb = a.pins_of(r), b.pins_of(r)
        if len(ka) == 2 and ka == kb:
            x1, x2, y1, y2 = a.pin_net[ka[0]], a.pin_net[ka[1]], b.pin_net[ka[0]], b.pin_net[ka[1]]
            if x1 == x2 or not x1 or not x2 or (x1, x2) != (y2, y1):
                return False, "not a swap"
    return same_part(a, b, r, cfg)


def same_part(a: Design, b: Design, r: str, cfg: dict) -> tuple[bool, str]:
    """(turning this two-pin part round changes nothing electrically, why it does), whatever its nets are (v0.5.5: also for a part
    that is turned round and re-wired at one end, rewire.turned)."""
    if r not in a.parts or r not in b.parts:
        return False, "not in both revisions"
    pa, pb = a.prim(r), b.prim(r)
    ka, kb = a.pins_of(r), b.pins_of(r)
    if pa is None or pb is None or len(pa.all_pin_numbers()) != 2 or len(pb.all_pin_numbers()) != 2 or len(ka) != 2 \
            or ka != kb:
        return False, "not a 2-pin part in both revisions"
    px = _prefix(r)
    if px not in prefixes(cfg):
        return False, "prefix not in parts.equiv_swap_prefixes"
    # the value text only: a BOM description fallback read dielectric codes (X7R -> "7R" = 7 ohm) and vetoed 109 real
    # MLCC swaps (Codex r1 #14 fix withdrawn after the 2026-12-21 laptop run, Codex r2 #1/#2)
    ua, ub = _unit(pa.value or ""), _unit(pb.value or "")
    if ua and ub and ua != ub:
        return False, f"the two revisions show another kind of part ({pa.value} / {pb.value})"
    if px in CAPS:
        m, src = mlcc_of(b, r, cfg)
        if m is None:
            return False, f"料別判不出（{src}）"
        if not m:
            return False, f"料別不是 MLCC（{src}）"
    return True, ""


def swapped_parts(a: Design, b: Design, cfg: dict) -> dict[str, tuple]:
    """RefDes -> (pin 1, pin 2) of every equivalent swap between the revisions."""
    out = {}
    for r in sorted(set(a.parts) & set(b.parts)):
        ka = a.pins_of(r)
        if len(ka) != 2 or any(k not in b.pin_net for k in ka):
            continue
        if (a.pin_net[ka[0]], a.pin_net[ka[1]]) != (b.pin_net[ka[1]], b.pin_net[ka[0]]):
            continue
        ok, _ = equivalent(a, b, r, cfg)
        if ok:
            out[r] = tuple(ka)
    return out


def flipped(a: Design, swaps: dict[str, tuple]) -> Design:
    """A copy of the old revision with those parts drawn the new way (pin_net and nets only; the original is untouched)."""
    if not swaps:
        return a
    import copy
    x = copy.copy(a)
    x.pin_net = dict(a.pin_net)
    x.nets = {n: list(ps) for n, ps in a.nets.items()}
    for k1, k2 in swaps.values():
        n1, n2 = a.pin_net[k1], a.pin_net[k2]
        x.pin_net[k1], x.pin_net[k2] = n2, n1
        x.nets[n1] = [k2 if p == k1 else p for p in x.nets[n1]]
        x.nets[n2] = [k1 if p == k2 else p for p in x.nets[n2]]
    return x
