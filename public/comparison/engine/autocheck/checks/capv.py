"""Capacitor voltage derating.

Stress = |V(net1) - V(net2)|, NOT net-to-ground: a cap across a current-sense pair sitting at
48 V common mode only sees millivolts. Owner rule (2026-10-08, factor changed 2026-12-21 / v0.5.4): MLCC rated >=
capacitor.mlcc_derating_factor (1.2) x stress x (1 - mlcc_tolerance (0)), compared directly, not rounded up to a common rating.
Non-MLCC parts are reported as INFO ratio only.

Net voltage sources, in priority order:
  1. rail_map.csv (user supplied)        2. ground regex -> 0 V
  3. voltage token in the net name       4. propagation across stuffed tie parts
Anything still unknown is listed in rail_map_todo.csv for the user to fill.
2026-10-22: 3b. legacy supply-word prefix (VDD_12V / VCC_3V3, config net_voltage.legacy_prefix_words, the word must be
the first token and the voltage token right after it); source 'net name (legacy prefix, unverified)': an MLCC fail
resting only on it is WARN, never ERROR. MLCC type: BOM description, then the DSN part property text
(config capacitor.mlcc_dsn_properties, e.g. CIS Component_Name 'MLCC 0.1UF/16V X7R 5%'), then the primitive regex.
CAP_UNRESOLVED: the v0.1 summary row stays (key CAP_UNRESOLVED), plus one row per unresolved net carrying its capacitors
(locatable on the PDF), key CAP_UNRESOLVED|<net>, severity capacitor.unresolved_severity (INFO: reference has 107 such nets).
"""
from __future__ import annotations

import re

from ..findings import Finding
from ..model import Design, natkey
from ..values import dsn_rated_volt, parse_cap
from . import voltsrc


def resolve_voltages(d: Design, cfg: dict, rail_map: dict, legacy: bool = False) -> tuple[dict, list[Finding]]:
    """(net -> (volts, source), tie findings). v0.5.4: one resolution for every reader (checks/voltsrc.py, design v1.0
    section 2). legacy=True: VDD_12V style names too (capacitor check, coverage, short detection)."""
    r = voltsrc.resolve(d, cfg, rail_map, legacy=legacy)
    return r.volts, r.findings


def sku_rails(d: Design, cfg: dict, rail_map: dict, g) -> list[Finding]:
    """backup QA 2026-12-16: a rail that has a voltage while no SKU column is used and none with the chosen one, because the part that
    brought the voltage to it is not installed. One WARN per rail: everything that needs this voltage (derating, pull-ups, power tree) is
    left undone, and the voltage found without the SKU is no answer (it came through a part that is not there). g = NetGraph of d.
    A rail: it feeds a power pin of a built IC (VIN and VBAT count), or it is no signal net and a capacitor decouples it. A 0 V one only with a supply pin: an
    isolated ground or a strap tied low is no rail. Nothing when rail_map or any other source still gives the voltage, or when no
    part the SKU leaves out stands in between."""
    if not d.sku or not d.ni_applies:
        return []
    import copy

    from .. import stuffing
    from .netrules import _decouple_pins
    plain = copy.copy(d)
    stuffing.apply(plain, cfg, "")
    r0 = voltsrc.resolve(plain, cfg, rail_map, legacy=True)
    v0, v1 = r0.volts, resolve_voltages(d, cfg, rail_map, legacy=True)[0]
    gnd_re = re.compile(cfg["ground"]["regex"])
    feeds = g.supply_nets | {d.pin_net[k] for k in _decouple_pins(g)}      # VIN and VBAT too (Codex round 4); supply_nets itself stays as it is
    out = []
    for n in sorted(set(v0) - set(v1), key=natkey):
        refs = sorted({r for r, _p in d.nets[n]}, key=natkey)
        caps = [r for r in refs if re.match(r"P?C\d", r) and any(gnd_re.fullmatch(d.pin_net[k]) for k in d.pins_of(r))]
        if n not in feeds and (n in g.signal_nets or not (caps and v0[n][0] > 0)):
            continue
        off, x, seen = [], n, set()                            # back along the parts that carried the voltage, to a net that still has one
        while x not in v1 and x in r0.via and x not in seen:
            seen.add(x)
            ps, x = r0.via[x]
            off += [p for p in ps if not d.stuffed(p) and p not in off]
        if not off:
            continue
        p = d.page_of(off[0])
        out.append(Finding(category="CAPV", rule="RAIL_VOLT_SKU", severity="WARN",
                           title=f"{n}: voltage cannot be derived with {d.sku}",
                           detail=f"Without an SKU the tool reads {v0[n][0]:g} V through {', '.join(off)} from {x}; {d.sku} does not install "
                                  f"{', '.join(off)}, so that value is no answer. {len(caps)} capacitor(s) and every other check that needs "
                                  "this voltage are left undone. Enter the voltage in rail_map.csv and re-run.",
                           refdes=off, refdes_all=[*off, *(r for r in refs if r not in off)], nets=[n],
                           page=p, page_title=d.page_title(p),
                           evidence={"sku": d.sku, "parts": off, "without_sku": v0[n][0], "caps": len(caps)},
                           key=f"RAIL_VOLT_SKU|{n}").finalize())
    return out


OPEN_VERDICT = "未定（來源衝突）"
LEGACY_SRC = voltsrc.LEGACY_SRC
_legacy_prefix_volt = voltsrc.legacy_prefix_volt          # VDD_12V -> 12 (kept under its old name)


def _mlcc_kind(d: Design, r: str, st: bool, cc: dict, mlcc_bom, mlcc_prim, pr) -> tuple[bool, str]:
    """(is MLCC, where the type came from). Company BOM text first (unchanged behaviour), then DSN text."""
    if st and d.bom and r in d.bom and (mlcc_bom.search(d.bom[r].desc) or d.bom_format != "OrCAD"):
        return bool(mlcc_bom.search(d.bom[r].desc)), "BOM"
    props = d.dsn_props.get(r, {})
    for k in cc.get("mlcc_dsn_properties", []) or []:
        txt = str(props.get(k, ""))
        if txt.strip():
            return bool(mlcc_bom.search(txt)), f"DSN {k}"
    return bool(mlcc_prim.search(pr.name)), "primitive (assumed)"


DSN_RATING_FIELDS = ("Voltage", "Description", "Component_Name")     # config capacitor.dsn_rating_fields, [] = DSN not read


def rating_sources(d: Design, r: str, cc: dict) -> dict:
    """v0.5.1 DC01 / DC08: the rated voltage of one capacitor from EVERY source that gives one, and which one is used.
    Order: BOM, netlist VALUE (both parsed as before), DSN properties. With a readable BOM rating the BOM is used, whatever
    the others say. Without one, all readable sources must agree; if they do not, the rating is undetermined (rated None,
    open True): never a pass, never a guess. {rated, used, conflict, open, read: [(source, text, volts or None)]}"""
    pr = d.prim(r)
    read = []
    if d.stuffed(r) and d.bom and r in d.bom:
        read.append(("BOM", d.bom[r].desc, parse_cap(d.bom[r].desc)[1]))
    read.append(("netlist", pr.value if pr else "", parse_cap(pr.value if pr else "")[1]))
    props = d.dsn_props.get(r) or {}
    fields = cc.get("dsn_rating_fields")
    for k in DSN_RATING_FIELDS if fields is None else fields:
        t = str(props.get(k) or "").strip()
        if t:
            read.append((f"DSN {k}", t, dsn_rated_volt(t)))
    ok = [(s, v) for s, _, v in read if v is not None]
    conflict = any(abs(v - ok[0][1]) > 1e-6 for _, v in ok)
    open_ = conflict and ok[0][0] != "BOM"
    return {"rated": ok[0][1] if ok and not open_ else None, "used": ok[0][0] if ok and not open_ else "",
            "conflict": conflict, "open": open_, "read": read}


def _src_cols(s: dict) -> dict:
    """The five table columns of one capacitor."""
    v = lambda x: "讀不到" if x is None else f"{x:g}V"  # noqa: E731
    return {"原始欄位": " | ".join(f"{n}: {t}" for n, t, _ in s["read"] if t), "解析值": " | ".join(f"{n}: {v(x)}" for n, _, x in s["read"]),
            "採用值": "未定" if s["open"] else v(s["rated"]), "耐壓來源": s["used"] + ("（未經 BOM 證實）" if s["used"].startswith("DSN ") else ""),
            "衝突狀態": "" if not s["conflict"] else "來源衝突，耐壓未定" if s["open"] else "來源衝突，採 BOM"}


def required_volts(stress: float, cc: dict) -> float:
    """Rule A (v0.5.4, owner 2026-12-21 "5V 找個 6V 的也算過"): the rating must reach factor x V x (1 - tol) itself,
    NOT the next common rating. Built-in factor 1.2, tolerance 0."""
    return float(cc["mlcc_derating_factor"]) * stress * (1 - float(cc.get("mlcc_tolerance", 0)))


def required_rating(stress: float, cc: dict) -> float:
    """Suggested rating column only: smallest common rating >= the requirement (same 1e-9 margin); above the highest
    one the requirement itself."""
    target = required_volts(stress, cc)
    for r in sorted(float(x) for x in cc.get("standard_ratings", [])):
        if r + 1e-9 >= target:
            return r
    return target


def cap_check(d: Design, cfg: dict, rail_map: dict) -> tuple[list[Finding], list[dict], list[dict]]:
    """Returns (findings, table rows for every cap, todo rows for unresolved nets)."""
    cc = cfg["capacitor"]
    factor = float(cc["mlcc_derating_factor"])
    mlcc_bom = re.compile(cc["mlcc_bom_regex"], re.I)
    mlcc_prim = re.compile(cc["mlcc_primitive_regex"], re.I)
    tol = float(cc.get("mlcc_tolerance", 0))
    rv = voltsrc.resolve(d, cfg, rail_map, legacy=True)
    volts, out = rv.volts, list(rv.findings)
    gnd_free = {n for n in d.nets if re.fullmatch(cfg["ground"]["regex"], n)}   # ground nets are never "no source"
    rows: list[dict] = []
    todo: dict[str, set] = {}
    todo_why: dict[str, str] = {}

    for r in sorted(d.parts, key=natkey):
        if not re.match(r"C\d", r):
            continue
        pr = d.prim(r)
        ks = d.pins_of(r)
        if pr is None or len(pr.all_pin_numbers()) != 2 or len(ks) != 2:
            continue
        n1, n2 = d.pin_net[ks[0]], d.pin_net[ks[1]]
        if n1 == n2:
            continue  # reported by DRC TWO_PIN_SHORTED
        st = d.stuffed(r)
        src = rating_sources(d, r, cc)
        rated = src["rated"]
        if src["conflict"]:
            seen = " / ".join(f"{n} {v:g} V" for n, _, v in src["read"] if v is not None)
            out.append(Finding(category="CAPV", rule="CAP_RATING_CONFLICT", severity="WARN",
                               title=f"{r} rated voltage sources disagree: {seen}",
                               detail=("rating undetermined: voltage derating not checked" if src["open"] else
                                       f"BOM value {rated:g} V used for the derating check"),
                               refdes=[r], nets=[n1, n2], page=d.page_of(r), page_title=d.page_title(d.page_of(r))).finalize())
        is_mlcc, kind_src = _mlcc_kind(d, r, st, cc, mlcc_bom, mlcc_prim, pr)
        v1, v2 = volts.get(n1), volts.get(n2)
        row = {"refdes": r, "value": pr.value, "stuffed": st, "mlcc": is_mlcc, "kind_source": kind_src,
               "net1": n1, "v1": v1[0] if v1 else None, "src1": v1[1] if v1 else "",
               "net2": n2, "v2": v2[0] if v2 else None, "src2": v2[1] if v2 else "",
               "rated": rated, "stress": None, "ratio": None, "verdict": "", "page": d.page_of(r), **_src_cols(src),
               "unresolved_why": ""}
        if v1 is None or v2 is None:
            for n, v in ((n1, v1), (n2, v2)):
                if v is None:
                    todo.setdefault(n, set()).add(r)
            row["verdict"] = "UNRESOLVED"
            rows.append(row)
            continue
        # v0.5.4 design 2(c): a value found through a series resistor is an upper bound. Against 0 V the stress can only
        # be over-estimated (judged, FAIL says so); against any other voltage the real difference may be larger: not judged.
        up1, up2 = rv.is_upper(n1), rv.is_upper(n2)
        if up1 or up2:
            other = v2 if up1 else v1
            why = ("兩端都是上界值" if up1 and up2 else
                   "" if (not (up1 and up2) and other[0] == 0.0) else "一端是經電阻的上界值")
            if why:
                for n, up in ((n1, up1), (n2, up2)):
                    if up:
                        todo.setdefault(n, set()).add(r)
                        todo_why.setdefault(n, why)
                row["verdict"], row["unresolved_why"] = "UNRESOLVED", why
                rows.append(row)
                continue
        upper = up1 or up2
        stress = abs(v1[0] - v2[0])
        row["stress"] = stress
        if src["open"]:
            row["verdict"] = OPEN_VERDICT
            rows.append(row)
            continue
        if rated is None:
            row["verdict"] = "NO RATING"
            out.append(Finding(category="CAPV", rule="CAP_NO_RATING", severity="WARN",
                               title=f"{r} rated voltage not found ({pr.value})", refdes=[r], nets=[n1, n2],
                               page=d.page_of(r), page_title=d.page_title(d.page_of(r))).finalize())
            rows.append(row)
            continue
        row["ratio"] = stress / rated if rated else None
        need = required_volts(stress, cc) if stress > 0 else 0.0
        row["required"] = required_rating(stress, cc) if stress > 0 else 0.0
        if is_mlcc:
            if rated + 1e-9 < need:
                row["verdict"] = "FAIL"
                legacy = LEGACY_SRC in v1[1] or LEGACY_SRC in v2[1]
                nosrc = any(n not in gnd_free and all(re.match(r"C\d", p[0]) for p in d.nets.get(n, []))
                            for n in (n1, n2))
                weak = legacy or nosrc
                out.append(Finding(
                    category="CAPV", rule="MLCC_DERATING", severity="ERROR" if st and not weak else "WARN",
                    title=f"{r} {rated:g} V MLCC on {stress:g} V (required >= {need:g} V)" + ("" if st else " [DNP]"),
                    detail=f"{n1} = {v1[0]:g} V ({v1[1]}), {n2} = {v2[0]:g} V ({v2[1]}); "
                           f"rule: rated >= {factor:g} x |V1-V2| x (1 - {tol:g}); type from {kind_src}"
                           + ("; 以上界值計算，實際應力可能較低" if upper else "")
                           + ("; voltage from a legacy net name only (未驗證): WARN, fill rail_map.csv to confirm"
                              if legacy else "")
                           + ("; the net has only capacitors (no source, see CAP_ONLY_NET)"
                              if nosrc else ""),
                    refdes=[r], nets=[n1, n2], page=d.page_of(r), page_title=d.page_title(d.page_of(r)),
                    evidence={"rated": rated, "stress": stress, "required": need, "stuffed": st,
                              "weak": weak, "legacy": legacy, "nosrc": nosrc, "upper_bound": upper}).finalize())
            else:
                row["verdict"] = "依 BOM 通過（來源有衝突）" if src["conflict"] else "PASS"
        else:
            row["verdict"] = f"INFO {row['ratio']:.0%}" + ("（來源衝突）" if src["conflict"] else "")
            if stress > 0:
                out.append(Finding(
                    category="CAPV", rule="NON_MLCC_RATIO", severity="INFO",
                    title=f"{r} non-MLCC {rated:g} V at {stress:g} V ({row['ratio']:.0%} of rating)",
                    detail=f"{(d.bom[r].desc if d.bom and r in d.bom else pr.value)}; no derating rule defined yet",
                    refdes=[r], nets=[n1, n2], page=d.page_of(r), page_title=d.page_title(d.page_of(r)),
                    evidence={"rated": rated, "stress": stress, "stuffed": st}).finalize())
        rows.append(row)

    def _todo(n, c):
        it = rv.info.get(n) or {}
        cand = it.get("cand") if it else voltsrc.candidate(n, cfg)
        return {"net": n, "voltage": "", "note": "caps: " + " ".join(sorted(c, key=natkey)),
                "candidate": "" if cand is None else f"{cand:g}",
                "unknown_reason": todo_why.get(n) or it.get("why", "")}
    todo_rows = [_todo(n, c) for n, c in sorted(todo.items())]
    if todo_rows:      # summary row unchanged since v0.1 (key CAP_UNRESOLVED): tracking replies stay attached
        n_caps = sum(1 for x in rows if x["verdict"] == "UNRESOLVED")
        out.append(Finding(category="CAPV", rule="CAP_UNRESOLVED", severity="WARN",
                           title=f"{n_caps} capacitors not checked: {len(todo_rows)} net voltages unknown",
                           detail="fill rail_map_todo.csv (net,voltage) and re-run; see appendix",
                           key="CAP_UNRESOLVED").finalize())
    sev = cc.get("unresolved_severity", "INFO")
    for n, caps in (sorted(todo.items()) if cc.get("unresolved_per_net", True) else []):
        cs = sorted(caps, key=natkey)
        pg = d.page_of(cs[0])
        out.append(Finding(category="CAPV", rule="CAP_UNRESOLVED", severity=sev,
                           title=f"{n}: voltage unknown, {len(cs)} capacitor(s) not checked",
                           detail=f"caps: {', '.join(cs)}. Fill rail_map_todo.csv (net,voltage) and re-run",
                           refdes=cs, nets=[n], page=pg, page_title=d.page_title(pg),
                           key=f"CAP_UNRESOLVED|{n}").finalize())
    return out, rows, todo_rows
