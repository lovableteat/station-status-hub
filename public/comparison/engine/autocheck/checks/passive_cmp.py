"""Cross-design compare of passives (owner 2026-12-07, sample: NVIDIA reference design vs own board).

A reference design and the own board never share company part numbers or symbol names (EVT 'SCD1U6D3V2KX-5-GP' /
BOM 'CHIP CAP C 0.1U 6.3V K0402 X7R', DVT '0.1uF/6.3V' on footprint c0402), so PART_SYMBOL_CHANGED / BOM_PN_CHANGED
fired on every R / L / C. Owner rule: R / L / C are compared by BOM value + footprint only (capacitors also by rated
voltage: a lower rating in B is still a change). Decisions:

  * active  = config cross_design.mode on, or auto and the two BOMs use different PN systems (share of common RefDes
              with the same main PN <= pn_same_max). A normal rev-to-rev compare is untouched.
  * same    = value within 1 %, same chip size, B rating >= A rating (when both are readable) -> no finding.
  * differ  = the finding is kept and says what differs.
  * unknown = value or size not readable on one side -> the finding is kept as before. Never guessed.

Value sources, first hit wins: netlist VALUE, BOM description, BOM spec text. Size: footprint (JEDEC_TYPE) first, then
the same texts. No part numbers are decoded.

DSN fallback (owner 2026-12-07 evening, "照建議全做"): a part without a BOM row (NOPOP on the reference design) has only
its symbol name in the netlist ('10KR2F-2-GP'), which is never decoded. Per FIELD (value / size / rated voltage), when
the netlist + BOM texts give nothing, the DSN instance properties cross_design.dsn_properties (Component_Name,
Description: 'CHIP RES 10K F 1/16W 0402', 'RES 10K OHM 1/16W (0402) 1%') are read. The BOM always wins; when both
are readable and disagree the spec carries a 'conflict' note. Since 2026-12-08 the same holds between netlist VALUE,
footprint and BOM description: the first one in reading order is kept, a different reading elsewhere is a conflict.

Source conflict (owner 2026-12-08, after GPT review): the reading kept for display is still the netlist / BOM one, but a
conflict may no longer hide behind it. Per field both candidates are compared with the other side: every pair differs
-> the field differs; no pair differs -> the conflict does not matter for this compare; mixed -> the field is open.
Any field that differs = 'differ'; else any open field = 'unknown' (what = the open fields); else 'same'.
diff.py reports every conflict as SPEC_SOURCE_CONFLICT|RefDes (config cross_design.conflict_severity, '' = off).
"""
from __future__ import annotations

import re

from ..model import Design, natkey
from ..values import close, parse_ind, parse_res, parse_res_loose, rated_volt

DEFAULT = {"mode": "auto", "pn_same_max": 0.2, "min_parts": 20, "dsn_properties": ["Component_Name", "Description"],
           "conflict_severity": "WARN",
           # owner 2026-12-10: pair renamed test points (TP1605 on A, T56 on B) so they are not reported as removed +
           # added. Switchable, DEFAULT OFF; cross-design mode only (breaks the "RefDes never re-annotated" premise).
           "test_points": {"pair": False, "refdes_regex": r"^T(?:P)?\d+$",
                           "symbol_regex": r"(?i)TEST[_ ]?POINT|TEST[_ ]?PAD|TPAD|(?<![A-Z])TP(?:C)?\d"},
           "kinds": {"C": "cap", "PC": "cap", "EC": "cap", "R": "res", "PR": "res", "RS": "res",
                     "L": "ind", "PL": "ind", "FB": "ind", "LB": "ind"}}
def pair_test_points(a: Design, b: Design, removed: list[str], added: list[str], cfg: dict) -> tuple[dict[str, str], dict]:
    """{A RefDes: B RefDes} of test points that were only renamed, + counts. A test point = one-pin part whose RefDes
    AND symbol text look like one. Pair only on evidence, each side used once:
      name: B's symbol text carries A's RefDes as a whole token (TEST_POINT_..._TP2004) and both sit on the same net name;
      net:  after that, a net name that has exactly ONE unpaired test point on each side.
    Anything else stays removed / added. Never guesses between two candidates."""
    tc = dict(DEFAULT["test_points"], **((cfg.get("cross_design") or {}).get("test_points") or {}))
    st = {"on": bool(tc.get("pair")), "by_name": 0, "by_net": 0, "a_left": 0, "b_left": 0}
    if not st["on"]:
        return {}, st
    rx, sx = re.compile(tc["refdes_regex"]), re.compile(tc["symbol_regex"])

    def tps(d: Design, refs) -> dict[str, str]:
        out = {}
        for r in refs:
            pins = d.pins_of(r)
            if len(pins) == 1 and rx.match(r) and sx.search(f"{d.parts[r].primitive} {d.value(r)}"):
                out[r] = d.pin_net[pins[0]]
        return out
    ta, tb = tps(a, removed), tps(b, added)
    pair: dict[str, str] = {}
    used: set[str] = set()
    cand: dict[str, list[str]] = {}
    for rb, net in tb.items():                       # by name
        toks = set(re.split(r"[^A-Za-z0-9]+", f"{b.parts[rb].primitive} {b.value(rb)}".upper()))
        for ra in toks & set(ta):
            if ta[ra] == net:
                cand.setdefault(ra, []).append(rb)
    for ra in sorted(cand, key=natkey):
        free = [rb for rb in cand[ra] if rb not in used]
        if len(cand[ra]) == 1 and free:
            pair[ra] = free[0]
            used.add(free[0])
            st["by_name"] += 1
    na: dict[str, list[str]] = {}
    nb: dict[str, list[str]] = {}
    for r, net in ta.items():
        if r not in pair:
            na.setdefault(net, []).append(r)
    for r, net in tb.items():
        if r not in used:
            nb.setdefault(net, []).append(r)
    for net in sorted(set(na) & set(nb)):             # by net: one on each side
        if len(na[net]) == 1 and len(nb[net]) == 1:
            pair[na[net][0]] = nb[net][0]
            used.add(nb[net][0])
            st["by_net"] += 1
    st["a_left"], st["b_left"] = len(ta) - len(pair), len(tb) - len(used)
    return pair, st


SIZES = ("01005", "0201", "0402", "0603", "0805", "1206", "1210", "1808", "1812", "2010", "2512")
_SIZE = re.compile(r"(?<!\d)(" + "|".join(SIZES) + r")(?!\d)")
_SIZE3 = re.compile(r"^[A-Za-z_]*?[CRL](201|402|603|805)(?!\d)", re.I)          # C402MTOD1H22D1 / R402H16
_CAP = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*([PNUµ])F?(?![A-Za-z0-9])", re.I)
_VOLT = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*V(?![A-Za-z0-9])", re.I)
_RES_DESC = re.compile(r"\bRES(?:ISTOR)?\.?\s+(\d+(?:\.\d+)?)\s*([RKM]?)(?![A-Za-z0-9./])", re.I)   # 'CHIP RES 4.7K J', 'RES 0 J'
_BEAD = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:OHM|Ω|R)(?![A-Za-z0-9])", re.I)
# v0.5.0: a symbol text that is nothing but a chip size code and 'ohm' ('0603ohm'); a real 603 ohm is never written 0603
_SIZE_OHM = re.compile(r"\s*(01005|0201|0402|0603)\s*ohm\s*", re.I)
_MULT = {"P": 1e-12, "N": 1e-9, "U": 1e-6, "µ": 1e-6}
_RMULT = {"": 1.0, "R": 1.0, "K": 1e3, "M": 1e6}


def _cfg(cfg: dict) -> dict:
    c = dict(DEFAULT)
    c.update((cfg or {}).get("cross_design") or {})
    return c


def _prefix(r: str) -> str:
    m = re.match(r"[A-Za-z_]+", r)
    return m.group(0).upper() if m else ""


def kind_of(refdes: str, cfg: dict) -> str:
    return (_cfg(cfg).get("kinds") or {}).get(_prefix(refdes), "")


def pn_overlap(a: Design, b: Design) -> tuple[int, int]:
    """(common BOM RefDes with the same main PN, common BOM RefDes)."""
    if a.bom is None or b.bom is None:
        return 0, 0
    common = set(a.bom) & set(b.bom)
    return sum(1 for r in common if a.bom[r].pn == b.bom[r].pn), len(common)


def active(a: Design, b: Design, cfg: dict) -> tuple[bool, str]:
    """(use value + footprint for passives, reason)."""
    c = _cfg(cfg)
    mode = str(c.get("mode", "auto")).lower()
    same, n = pn_overlap(a, b)
    if mode in ("on", "true", "1"):
        return True, "config cross_design.mode: on"
    if mode != "auto":
        return False, ""
    if n < int(c.get("min_parts", 20)):
        return False, ""
    if same / n <= float(c.get("pn_same_max", 0.2)):
        return True, f"{same} of {n} common BOM RefDes have the same main PN"
    return False, ""


def _texts(d: Design, r: str) -> list[str]:
    out = [d.value(r) or ""]
    it = (d.bom or {}).get(r) if d.bom is not None else None
    if it is not None:
        out += [it.desc or "", it.spec or ""]
    return [t for t in out if t]


# rule fix D2: DSN properties that describe the OLD symbol's part (they follow its part number), names compared in lower case
OLD_PART_PROPS = ("part number", "description", "component_name")


def _dsn_texts(d: Design, r: str, cfg: dict, old: bool | None = None) -> list[str]:
    """DSN instance property texts of the part (config cross_design.dsn_properties, in that order).
    old: None = all; True = only the OLD_PART_PROPS ones; False = only the others (independent spec properties)."""
    props = (getattr(d, "dsn_props", None) or {}).get(r) or {}
    names = [k for k in (_cfg(cfg).get("dsn_properties") or [])
             if old is None or (str(k).strip().lower() in OLD_PART_PROPS) == old]
    out = [str(props.get(k) or "").strip() for k in names]
    return [t for t in out if t]


def change_to_ok(d: Design, r: str) -> bool:
    """Rule fix D2 (2026-12-14). True when ALL hold: the part instance carries its own 'change to' property (key case
    ignored), not empty and with one value; this revision has a BOM and exactly ONE BOM row lists the RefDes; the
    property equals that row's company part number (BomItem.pn) as a whole string. Then the old symbol's own texts no
    longer describe the part that is built (see spec()). Anything else: False = behaviour as before."""
    props = (getattr(d, "dsn_props", None) or {}).get(r) or {}
    vals = {str(v).strip() for k, v in props.items() if str(k).strip().lower() == "change to" and str(v).strip()}
    bom = getattr(d, "bom", None)
    if len(vals) != 1 or bom is None or r not in bom:
        return False
    rows = sum(1 for it in (getattr(d, "bom_items", None) or []) if r in (it.refdes or []))
    return rows == 1 and next(iter(vals)) == str(bom[r].pn or "").strip()


def value_is_symbol_name(d: Design, r: str) -> bool:
    """The netlist VALUE of the part is just its symbol name (PART_NAME of the primitive, e.g. '430R6F-1-GP'): it came
    with the old symbol, it is not a value somebody filled in."""
    pr = d.prim(r)
    v = (getattr(pr, "value", "") or "").strip().upper()
    return bool(v) and v == (getattr(pr, "part_name", "") or "").strip().upper()


def _size_text(texts: list[str]) -> str:
    for t in texts:
        m = _SIZE.search(t)
        if m:
            return m.group(1)
    return ""


def _size(d: Design, r: str, texts: list[str]) -> str:
    pr = d.prim(r)
    j = (pr.jedec if pr else "") or ""
    m = _SIZE.search(j)
    if m:
        return m.group(1)
    m = _SIZE3.match(j)
    if m:
        return "0" + m.group(1)
    for t in texts[:2]:                     # VALUE and BOM description; the spec text is a list of maker part numbers
        m = _SIZE.search(t)
        if m:
            return m.group(1)
    return ""


def size_code_text(d: Design, r: str, kind: str) -> bool:
    """v0.5.0 (owner 2026-12-14): the symbol text of a bead such as '0603ohm' gives its chip size, not 603 ohm. True only
    when ALL hold: inductor / bead; the whole netlist VALUE is a listed size code + 'ohm'; the footprint of the same part
    reads the same size code. '603ohm' / '603R' stay 603 ohm. BOM and DSN texts are never read this way."""
    if kind != "ind":
        return False
    m = _SIZE_OHM.fullmatch(d.value(r) or "")
    return bool(m) and _size(d, r, []) == m.group(1)


def symbol_ind(d: Design, r: str) -> tuple[str, float | None]:
    """(unit, number) the symbol text alone gives for an inductor / bead; ('', None) when it gives none."""
    return ("", None) if size_code_text(d, r, "ind") else _value("ind", [d.value(r) or ""])


def _value(kind: str, texts: list[str]) -> tuple[str, float | None]:
    """(unit, number). unit F / ohm / H; an 'ind' part given in ohm is a bead and compares as ohm."""
    for t in texts:
        if kind == "cap":
            m = _CAP.search(t)
            if m:
                return "F", float(m.group(1)) * _MULT[m.group(2).upper() if m.group(2) != "µ" else "µ"]
        elif kind == "res":
            v = parse_res(t)
            if v is None:
                m = _RES_DESC.search(t)
                if m:
                    v = float(m.group(1)) * _RMULT[m.group(2).upper()]
            if v is None and " " not in t.strip():
                v = parse_res_loose(t.strip())
            if v is not None:
                return "ohm", v
        elif kind == "ind":
            v = parse_ind(t)
            if v is not None:
                return "H", v
            m = _BEAD.search(t)
            if m:
                return "ohm", float(m.group(1))
    return "", None


def _volt(texts: list[str]) -> float | None:
    for t in texts:
        v = rated_volt(t, _VOLT)     # 2026-12-09: confirmed rating forms only (values.rated_volt), never a usage remark
        if v is not None:
            return v
    return None


def _one(unit: str, val: float | None, volt: float | None = None, size: str = "") -> dict:
    return {"unit": unit, "value": val, "volt": volt, "size": size}


def _srcs(d: Design, r: str) -> list[tuple[str, str]]:
    """(source label, text) in reading order: netlist VALUE, BOM description, BOM spec text. Same order as _texts."""
    out = [("netlist", d.value(r) or "")]
    it = (d.bom or {}).get(r) if d.bom is not None else None
    if it is not None:
        out += [("BOM", it.desc or ""), ("BOM spec", it.spec or "")]
    return [(s, t) for s, t in out if t]


def _first(fn, items) -> tuple[str, object]:
    for s, t in items:
        x = fn(t)
        if x:
            return s, x
    return "", None


def no_witness(d: Design, r: str, kind: str) -> tuple[bool, set[str]]:
    """(change_to_ok, names of the sources whose text does not speak for the value / rating of this part; its size is read as always).
    Rule fix D2 (2026-12-14): 'change to' = this revision's BOM part number -> the texts tied to the OLD symbol (DSN Description /
    Component_Name = 'DSN old', and the netlist VALUE when it is the symbol name). v0.5.0: a symbol text that is the chip size.
    One place for spec() and for the candidates on the BOM page (lookup._reads)."""
    ct = change_to_ok(d, r)
    out = ({"DSN old"} | ({"netlist"} if value_is_symbol_name(d, r) else set())) if ct else set()
    return ct, out | ({"netlist"} if size_code_text(d, r, kind) else set())


def spec(d: Design, r: str, kind: str, cfg: dict | None = None) -> dict:
    """value / size / rated voltage of one part. Reading order (first hit is the one kept): netlist VALUE, BOM description,
    BOM spec text; size: footprint first. 'dsn' = fields that came from the DSN properties (nothing else was readable).
    'conflict' = another source reads the same field differently ('<field> <kept source> X / <other source> Y'), 'alt' =
    field -> those other readings. Sources checked against the kept one: netlist VALUE, BOM description, DSN properties
    (the BOM spec text is a list of maker part numbers: read as a last resort, never as a witness). A text is a witness
    for size / rating only when it also gives the part's value: a remark such as 'For operating volt under 2V
    application' (sample C3702) is not a rating."""
    srcs = _srcs(d, r)
    texts = [t for _, t in srcs]
    ct, old_src = no_witness(d, r, kind)
    srcs_vr = [x for x in srcs if x[0] not in old_src]

    def valf(t):
        u, v = _value(kind, [t])
        return None if v is None else (u, v)
    vsrc, uv = _first(valf, srcs_vr)
    unit, val = uv or ("", None)
    size = _size(d, r, [])
    ssrc = "footprint" if size else ""
    if not size:
        ssrc, size = _first(lambda t: _size_text([t]), srcs[:2])    # as _size(): the first two texts only
        size = size or ""
    rsrc, volt = _first(lambda t: _volt([t]), srcs_vr) if kind == "cap" else ("", None)
    dsn: list[str] = []
    conflict: list[str] = []
    alt: dict = {}                                  # field -> [other readings that disagree with the one kept]
    rec: list[dict] = []                            # v0.5.0: the same conflicts as fields, for the BOM page (no judgement)
    extra = _dsn_texts(d, r, cfg or {}, old=False if ct else None)       # D2: independent properties stay witnesses
    extra_old = _dsn_texts(d, r, cfg or {}, old=True) if ct else []
    for osrc, tl in ([(s, [t]) for s, t in srcs if s != "BOM spec"] + ([("DSN", extra)] if extra else [])
                     + ([("DSN old", extra_old)] if extra_old else [])):
        ou, ov = _value(kind, tl)
        vr = osrc not in old_src                    # D2 / size code: this text does not speak for value / rating
        osrc = "DSN" if osrc == "DSN old" else osrc
        if ov is not None and vr:
            if val is None:
                unit, val, vsrc = ou, ov, osrc
                if osrc == "DSN":
                    dsn.append("value")
            elif osrc != vsrc and (ou != unit or not close(val, ov)):
                conflict.append(f"value {vsrc} {fmt(_one(unit, val), False)} / {osrc} {fmt(_one(ou, ov), False)}")
                rec.append({"field": "value", "src": vsrc, "v": fmt(_one(unit, val), False), "other_src": osrc, "other": fmt(_one(ou, ov), False)})
                alt.setdefault("value", []).append((ou, ov))
        os_ = _size_text(tl)
        if os_:
            if not size:
                size, ssrc = os_, osrc
                if osrc == "DSN":
                    dsn.append("size")
            elif osrc != ssrc and os_ != size and ov is not None:
                conflict.append(f"size {ssrc} {size} / {osrc} {os_}")
                rec.append({"field": "size", "src": ssrc, "v": size, "other_src": osrc, "other": os_})
                alt.setdefault("size", []).append(os_)
        ovolt = _volt(tl) if kind == "cap" and vr else None
        if ovolt:
            if not volt:
                volt, rsrc = ovolt, osrc
                if osrc == "DSN":
                    dsn.append("rating")
            elif osrc != rsrc and ovolt != volt and ov is not None:
                conflict.append(f"rated voltage {rsrc} {volt:g}V / {osrc} {ovolt:g}V")
                rec.append({"field": "rating", "src": rsrc, "v": f"{volt:g}V", "other_src": osrc, "other": f"{ovolt:g}V"})
                alt.setdefault("rating", []).append(ovolt)
    return {"unit": unit, "value": val, "size": size, "volt": volt, "dsn": dsn, "conflict": conflict, "alt": alt, "conflict_rec": rec,
            "change_to": ct,
            "src": {"value": vsrc if val is not None else "", "size": ssrc if size else "", "rating": rsrc if volt else ""}}


def fmt(s: dict, with_size: bool = True) -> str:
    v, u = s["value"], s["unit"]
    if v is None:
        txt = "?"
    elif u == "F":
        txt = next(f"{v / k:g}{n}F" for k, n in ((1e-6, "u"), (1e-9, "n"), (1e-12, "p")) if v >= k * 0.999) if v > 0 else "0F"
    elif u == "H":
        txt = next((f"{v / k:g}{n}H" for k, n in ((1e-3, "m"), (1e-6, "u"), (1e-9, "n")) if v >= k * 0.999), f"{v:g}H")
    else:
        txt = next((f"{v / k:g}{n}" for k, n in ((1e6, "Mohm"), (1e3, "Kohm")) if v >= k), f"{v:g}ohm")
    if s["volt"]:
        txt += f"/{s['volt']:g}V"
    return f"{txt} {s['size'] or '?'}" if with_size else txt


def _cands(s: dict, f: str) -> list:
    base = (s["unit"], s["value"]) if f == "value" else s["size"] if f == "size" else s["volt"]
    return [base] + list((s.get("alt") or {}).get(f) or [])


def _field_differs(f: str, x, y) -> bool:
    if f == "value":
        return x[0] != y[0] or not close(x[1], y[1])
    if f == "size":
        return x != y
    return y < x                                    # rating: only a LOWER rating in B is a change


def compare(a: Design, b: Design, r: str, cfg: dict) -> tuple[str, list[str], dict, dict]:
    """('' not a passive | 'same' | 'differ' | 'unknown', what, spec A, spec B). what = the fields that differ; for
    'unknown' the fields left open by a source conflict ([] = value or size not readable)."""
    kind = kind_of(r, cfg)
    if not kind:
        return "", [], {}, {}
    sa, sb = spec(a, r, kind, cfg), spec(b, r, kind, cfg)
    v, what = judge(sa, sb)
    if (v, what) == ("unknown", []) and (sa["value"] is None or sb["value"] is None) and value_same_by_mpn(a, b, r, sa, sb):
        # rule fix D1 group 1 (2026-12-14): ONLY the value field is filled in; size and rating are judged as always
        v, what = judge(sa, sb, value_same=True)
        sb["value_by_mpn"] = True
    return v, what, sa, sb


def ind_value_same(r: str, cfg: dict, sa: dict, sb: dict) -> bool:
    """Inductor / bead whose value every source of both revisions gives, and gives the same (the size may be missing)."""
    if kind_of(r, cfg) != "ind" or sa.get("value") is None or sb.get("value") is None:
        return False
    return not any(_field_differs("value", x, y) for x in _cands(sa, "value") for y in _cands(sb, "value"))


def _makers(d: Design, r: str) -> set[str]:
    """Maker names written in the BOM row of the part: spec text 'MAKER: MPN' / 'M1;M2: MPN1;MPN2' (PLM export, ERP) or
    'MAKER/MPN' (OrCAD Capture report of a CIS design), and a 'MAKER/MPN' description."""
    it = (d.bom or {}).get(r) if d.bom is not None else None
    out: set[str] = set()
    if it is not None:
        spec = (it.spec or "").strip()
        if ":" in spec:
            out |= {m.strip().upper() for m in spec.split(":", 1)[0].split(";") if m.strip()}
        elif "/" in spec and " " not in spec:
            out.add(spec.split("/", 1)[0].strip().upper())
        if "/" in (it.desc or "") and " " not in it.desc.strip():
            out.add(it.desc.split("/", 1)[0].strip().upper())
    return out


def value_same_by_mpn(a: Design, b: Design, r: str, sa: dict, sb: dict) -> bool:
    """Rule fix D1 group 1: the value is not readable on a side, but BOTH BOM rows give exactly ONE maker part number
    (alternates counted), the two are the same whole string after normalisation (no subset, no partial overlap, no
    prefix match), both rows name a maker and the names are equal, and neither side has a source conflict."""
    ma, mb = mpns_bom_only(a, r), mpns_bom_only(b, r)
    if len(ma) != 1 or ma != mb or sa.get("conflict") or sb.get("conflict"):
        return False
    ka, kb = _makers(a, r), _makers(b, r)
    return bool(ka) and ka == kb


def dsn_text_mpns(d: Design, r: str, cfg: dict) -> set[str]:
    """Part-number-looking words in the DSN property texts of the part (cross_design.dsn_properties)."""
    out: set[str] = set()
    for t in _dsn_texts(d, r, cfg):
        out |= _text_mpns(t)
    return out


def explicit_ni(d: Design, r: str, cfg: dict) -> bool:
    """The part instance itself carries a not-installed marking (config dnp.dsn_property / dsn_values). A missing BOM
    row is NOT a marking."""
    dc = (cfg or {}).get("dnp") or {}
    props = (getattr(d, "dsn_props", None) or {}).get(r) or {}
    vals = {str(x).strip().upper() for x in dc.get("dsn_values", ["NI"])}
    return any(str(props.get(k, "")).strip().upper() in vals for k in dc.get("dsn_property", ["Optional"]))


def unread_both_ni_same_text_mpn(a: Design, b: Design, r: str, cfg: dict, sa: dict, sb: dict) -> str:
    """Rule fix D1 group 2: the value is not readable, NO BOM row of either side gives a maker part number, the
    schematic property texts of both revisions give exactly one part number each and they are equal as whole strings,
    BOTH revisions mark the part not installed on the instance, and neither side has a source conflict. Returns that
    part number, '' when any condition fails (the row then stays as it was)."""
    if not (sa["value"] is None or sb["value"] is None) or sa.get("conflict") or sb.get("conflict"):
        return ""
    if mpns_bom_only(a, r) or mpns_bom_only(b, r):
        return ""
    ta, tb = dsn_text_mpns(a, r, cfg), dsn_text_mpns(b, r, cfg)
    if len(ta) != 1 or ta != tb or not (explicit_ni(a, r, cfg) and explicit_ni(b, r, cfg)):
        return ""
    return next(iter(ta))


def judge_fields(sa: dict, sb: dict, value_same: bool = False) -> dict[str, str]:
    """value / size / rating -> 'differ' | 'open' (right with one source, wrong with the other: never 'same') | 'same' | 'unread' (a side
    has no reading) | 'by_mpn' (value taken as the same on the maker part number). judge() is made of exactly this; the BOM page shows it."""
    out = {}
    for f in ("value", "size", "rating"):
        if f == "value" and value_same:
            out[f] = "by_mpn"
            continue
        a, b = (sa["value"], sb["value"]) if f == "value" else (sa["size"], sb["size"]) if f == "size" else (sa["volt"], sb["volt"])
        if (a is None or b is None) if f == "value" else not (a and b):
            out[f] = "unread"
            continue
        res = [_field_differs(f, x, y) for x in _cands(sa, f) for y in _cands(sb, f)]
        out[f] = "differ" if all(res) else "open" if any(res) else "same"
    return out


def judge(sa: dict, sb: dict, value_same: bool = False) -> tuple[str, list[str]]:
    """THE field judgement of two spec() readings (rule-fix spec D02 2.4: one logic for the netlist path and for the
    BOM-only path, where spec() simply has no netlist text to read). ('same' | 'differ' | 'unknown', what).
    value_same (rule fix D1): the value field is taken as the same on other evidence; nothing else changes."""
    # owner 2026-12-08 (GPT review): every field is judged, then differ > not readable > open > same. A missing size
    # no longer hides a value that is known to differ.
    fl = judge_fields(sa, sb, value_same)
    unread = "unread" in (fl["value"], fl["size"])  # a rating that cannot be read is not compared at all (as before)
    bits, opened = [f for f in fl if fl[f] == "differ"], [f for f in fl if fl[f] == "open"]
    if bits:
        return "differ", bits
    if unread:
        return "unknown", []
    if opened:
        return "unknown", opened
    return "same", []


# ---------------------------------------------------------------------------------------------------------------------
# Manufacturer part number compare (owner 2026-12-07: "比對料號要比對 manufacture part number"). Cross-design mode only:
# the company PN always differs between two PN systems, the maker's part number does not.
# Sources per side: BOM spec text 'MAKER: MPN' / 'M1;M2: MPN1;MPN2' (PLM export, ERP), BOM description 'MAKER/MPN'
# (OrCAD Capture report of a CIS design), alternates' spec text, and for non-passives the netlist VALUE (ICs carry the
# MPN there). BOM text = strong evidence (>= 5 characters with a digit: 'TE: 2572284-3'); the netlist VALUE is weak (symbol
# names such as SLOT_56P live there): it can prove 'same', it can never be the reason for 'differ'.
_MPN_TOK = re.compile(r"[A-Z0-9][A-Z0-9._+#-]{4,}")
# package names are not part numbers: 'TI/VSSOP8', 'TI/VQFN-20', 'NXP/VFBGA-184', 'HTSSOP-28', 'PG-TDSON-8'
# (2026-12-09: families with any letter prefix; sample PU24 'TI/VQFN-20' was counted as an MPN)
_PKG = re.compile(r"^(?:PG-)?(?:[A-Z]{0,4}(?:SOT|SOD|SOP|SOIC|QFN|DFN|SON|BGA|LGA|QFP)|SC|TO|DPAK|LFPAK)(?:-[A-Z]{1,3})?-?\d[\w-]*$")
_UNITISH = re.compile(r"^\d+(?:\.\d+)?[A-Z]{1,5}$")          # 24MHZ, 10PPM, 100KOHM, 3300PF: a value, not a part number
_SYM_SUFFIX = re.compile(r"-\d*GP(?:-U\d*)?$")               # symbol decoration of the reference library: NCT75MNR2G-GP


def _mpn_tokens(text: str) -> set[str]:
    out = set()
    for t in _MPN_TOK.findall((text or "").upper()):
        t = t.strip(".-_")
        if len(t) >= 5 and re.search(r"\d", t) and not _PKG.match(t):
            out.add(t)
    return out


def mpns(d: Design, r: str, cfg: dict) -> tuple[set[str], set[str]]:
    """(strong, weak): maker part numbers from the BOM texts, candidates from the netlist VALUE (non-passives only)."""
    it = (d.bom or {}).get(r) if d.bom is not None else None
    strong: set[str] = set()
    if it is not None:
        for spec in [it.spec] + [x[2] for x in it.alternates]:
            if spec:
                strong |= _mpn_tokens(spec.split(":", 1)[1] if ":" in spec else spec)
        if "/" in (it.desc or "") and " " not in it.desc.strip():        # 'TE/2572284-3', 'MURATA/GRM155R70J104KA01D'
            strong |= _mpn_tokens(it.desc.split("/", 1)[1])
    weak: set[str] = set()
    if not kind_of(r, cfg) and r in d.parts:
        v = (d.value(r) or "").upper().strip()
        weak = {t for t in _mpn_tokens(v) | _mpn_tokens(_SYM_SUFFIX.sub("", v)) if re.search(r"[A-Z]", t)}
    if it is not None and it.no_mpn_col and not strong and weak and not (_text_mpns(it.desc or "") if not kind_of(r, cfg) else set()):
        strong = set(weak)       # owner 2026-12-10: BOM file without an MPN column -> the part Value IS its MPN (reference ERP rows untouched)
    return strong, weak


def mpns_bom_only(d: Design, r: str) -> set[str]:
    """Maker part numbers written in the BOM row itself (no Value fallback)."""
    it = (d.bom or {}).get(r) if d.bom is not None else None
    out: set[str] = set()
    if it is not None:
        for spec in [it.spec] + [x[2] for x in it.alternates]:
            if spec:
                out |= _mpn_tokens(spec.split(":", 1)[1] if ":" in spec else spec)
        if "/" in (it.desc or "") and " " not in it.desc.strip():
            out |= _mpn_tokens(it.desc.split("/", 1)[1])
    return out


def _bom_has_mpn(d: Design) -> bool:
    """True when at least one row of this BOM carries a maker part number (spec / alternates / 'MAKER/MPN')."""
    hit = getattr(d, "_bom_has_mpn", None)
    if hit is None:
        hit = False
        for it in (d.bom or {}).values():
            if any(x for x in [it.spec] + [a[2] for a in it.alternates]) or (
                    "/" in (it.desc or "") and " " not in (it.desc or "").strip()):
                hit = True
                break
        try:
            d._bom_has_mpn = hit
        except AttributeError:
            pass
    return hit


def _text_mpns(text: str) -> set[str]:
    """Part-number-looking words inside a free value text ('LOGIC SN74LVC2G125DCUR', 'CTRLER. MP5926GF-2015-CF10-Z').
    Conservative: >= 6 characters, >= 2 letters and >= 2 digits, no dot, not a package, not a value with a unit.
    Still free text: a set built from it is never called complete (spec D02 2.3)."""
    out = set()
    for t in _mpn_tokens(text):
        if (len(t) >= 6 and "." not in t and len(re.findall(r"[A-Z]", t)) >= 2 and len(re.findall(r"\d", t)) >= 2
                and not _UNITISH.match(t)):
            out.add(t)
    return out


def mpn_evidence(d: Design, r: str, cfg: dict) -> dict:
    """THIS side's own evidence for one RefDes, never filled in from the other side (spec D02 2.3).
    strong = maker part numbers in the own BOM row (structured 'MAKER: MPN' / 'MAKER/MPN' texts + alternates, plus
    words found in a free value text); complete = strong is non-empty and none of it came from free text;
    weak = own symbol VALUE (non-passives only); bom = the row exists."""
    strong, weak = mpns(d, r, cfg)
    it = (d.bom or {}).get(r) if d.bom is not None else None
    from_value = bool(it is not None and strong and strong == weak and not mpns_bom_only(d, r)
                      and not (_text_mpns(it.desc or "") if not kind_of(r, cfg) else set()))
    text: set[str] = set()
    if it is not None and not kind_of(r, cfg):
        text = _text_mpns(it.desc or "") - strong
    return {"strong": strong | text, "text": text, "complete": bool(strong) and not text, "weak": weak,
            "bom": it is not None, "from_value": from_value}


def _any_hit(xs, ys) -> bool:
    return any(_mpn_hit(x, y) for x in xs for y in ys)


def mpn_verdict(a: Design, b: Design, r: str, cfg: dict) -> dict:
    """Spec D02 2.3 verdict table, each side on its own evidence.
    result: same (BOM part numbers of both sides meet) | differ (both BOM sets complete, none meets) |
            multi (both BOMs give part numbers, none meets, a set may be incomplete: not judged) |
            same_unverified (meets only through a symbol VALUE) | suspect (BOM of one side vs symbol of the other,
            none meets: suspected part change) | none (not enough evidence on a side).
    conflict[side]: that side's own BOM and own symbol disagree (reported, never used to pick a winner)."""
    ea, eb = mpn_evidence(a, r, cfg), mpn_evidence(b, r, cfg)
    sa, sb, wa, wb = ea["strong"], eb["strong"], ea["weak"], eb["weak"]
    if sa and sb:
        res = "same" if _any_hit(sa, sb) else ("differ" if ea["complete"] and eb["complete"] else "multi")
    elif (sa and wb) or (wa and sb):
        res = "same_unverified" if _any_hit(sa | wa, sb | wb) else "suspect"
    elif wa and wb:
        res = "same_unverified" if _any_hit(wa, wb) else "none"
    else:
        res = "none"
    code = {"multi": "MPN_MULTI_CANDIDATE", "none": "NO_MPN_EVIDENCE"}.get(res, "")
    return {"result": res, "code": code, "A": ea, "B": eb,
            "set_equal": res == "same" and all(_any_hit([x], sb) for x in sa) and all(_any_hit([y], sa) for y in sb),
            "conflict": {"A": bool(sa and wa and not _any_hit(sa, wa)), "B": bool(sb and wb and not _any_hit(sb, wb))}}


def _mpn_hit(x: str, y: str) -> bool:
    """Equal, or one begins with the other (packing / reel / halogen-free suffix: MBR0530L-TP vs MBR0530L-TP-HF)."""
    return x == y or (min(len(x), len(y)) >= 8 and (x.startswith(y) or y.startswith(x)))


def mpn_compare(a: Design, b: Design, r: str, cfg: dict) -> tuple[str, set[str], set[str]]:
    """('same' a maker part number is on both sides | 'differ' both BOMs give one and none matches | 'unknown',
    A's BOM part numbers, B's BOM part numbers)."""
    (sa, wa), (sb, wb) = mpns(a, r, cfg), mpns(b, r, cfg)
    if any(_mpn_hit(x, y) for x in sa | wa for y in sb | wb):
        return "same", sa, sb
    if sa and sb:
        return "differ", sa, sb
    return "unknown", sa, sb
