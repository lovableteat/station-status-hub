"""Fault injection for the single-design netlist rules (A1 / A2 / A3). The diff injector (faultinject.py)
edits files and scores A -> B changes; these rules judge one revision, so the faults are planted on an
in-memory copy of the Design, one fault per copy, and the rules are re-run.

  STRAP_BOTH        stuff the DNP side of a strap pin that has one side stuffed  expect STRAP_PU_PD_BOTH
  OD_NO_PULLUP      DNP every pull-up of an on-board open-drain node with a reader expect OD_NO_PULLUP
  OD_OFFBOARD       same on a node that leaves through a connector               expect OD_PULLUP_OFFBOARD
  OD_STRONG         one pull-up value -> 47 ohm                                  expect OD_PULLUP_STRONG
  OVERVOLT          pull-up (node without pull-down) moved to the highest rail   expect PULLUP_OVERVOLT
  BACKPOWER         pull-up moved to a same-voltage rail of an earlier domain     expect PULLUP_BACKPOWER
                    (domain table = the tool's guesses, all marked confirmed)
  CTRL_NONE         DNP the pull-ups of a control-named node that leaves through a  expect CTRL_PULL_NONE
                    connector, has no open-drain pin and no other resistor (乙 2026-12-02)
Recall = planted faults reported with the expected rule on the expected node. Unexplained = new findings
that touch none of the faulted node's nets.
"""
from __future__ import annotations

import copy
import random
import re

from .checks.drc import _prefix, present
from .checks.netrules import NetGraph, Node, domain_rows, guess_domain, netrules
from .model import BomItem, Design, Primitive, natkey

KINDS = ["STRAP_BOTH", "OD_NO_PULLUP", "OD_OFFBOARD", "OD_STRONG", "OVERVOLT", "BACKPOWER", "DECOUPLE", "PULLUP_DOUBLE",
         "FET_GATE", "CTRL_NONE"]
EXPECT = {"STRAP_BOTH": "STRAP_PU_PD_BOTH", "OD_NO_PULLUP": "OD_NO_PULLUP", "OD_OFFBOARD": "OD_PULLUP_OFFBOARD",
          "OD_STRONG": "OD_PULLUP_STRONG", "OVERVOLT": "PULLUP_OVERVOLT", "BACKPOWER": "PULLUP_BACKPOWER",
          "DECOUPLE": "DECOUPLE_MISSING", "PULLUP_DOUBLE": "PULLUP_DOUBLE", "FET_GATE": "FET_GATE_LEVEL",
          "CTRL_NONE": "CTRL_PULL_NONE"}


def _stuff(d: Design, r: str) -> None:
    if d.bom is None:
        return
    d.bom[r] = BomItem(pn="INJECTED", desc=d.value(r), spec="", qty=1, refdes=[r])


def _unstuff(d: Design, r: str) -> None:
    if d.bom is not None:
        d.bom.pop(r, None)


def _set_value(d: Design, r: str, value: str) -> None:
    old = d.prim(r)
    new = Primitive(name=f"{old.name}__INJ_{value}", pins=dict(old.pins), props={**old.props, "VALUE": value})
    d.primitives[new.name] = new
    d.parts[r].primitive = new.name


def _move(d: Design, r: str, from_net: str, to_net: str) -> None:
    for k in d.pins_of(r):
        if d.pin_net[k] == from_net:
            d.nets[from_net].remove(k)
            d.nets.setdefault(to_net, []).append(k)
            d.pin_net[k] = to_net
            return


def candidates(d: Design, cfg: dict, rail_map: dict | None = None) -> list[dict]:
    """Every fault this design allows: [{kind, node, apply(d)}]."""
    g = NetGraph(d, cfg, rail_map)
    order = [x.upper() for x in (cfg.get("rail_domain", {}) or {}).get("order", [])]
    rails = {n: g.voltage(n) for n in d.nets if g.is_rail(n) and g.voltage(n) and not g.gnd_re.fullmatch(n)}
    top = max(rails, key=lambda n: (rails[n], n)) if rails else None
    out = []
    # C1: unstuff every built cap on a supply net that feeds a built IC
    nr = cfg.get("netrules", {}) or {}
    cap_px = set(nr.get("capacitor_prefixes", ["C"]))
    nc = re.compile(cfg["drc"]["intentional_nc_net_regex"], re.I)
    sup_nets = sorted({d.pin_net[k] for k, rl in g.pin_roles.items()
                       if "supply" in rl and _prefix(k[0]) in g.ic_px and present(d, k[0], cfg)
                       and not g.gnd_re.fullmatch(d.pin_net[k]) and not nc.search(d.pin_net[k])}, key=natkey)
    for n in sup_nets:
        caps = sorted({k[0] for k in d.nets.get(n, []) if _prefix(k[0]) in cap_px and present(d, k[0], cfg)}, key=natkey)
        if caps:
            out.append({"kind": "DECOUPLE", "node": Node(nets=[n]), "parts": caps,
                        "do": lambda d, cs=caps: [_unstuff(d, c) for c in cs]})
    # C3: stuff a DNP FET -> one FET_GATE_LEVEL row keyed on its gate net must appear
    from .checks.netrules import fet_groups
    fet_px = set(nr.get("fet_prefixes", ["Q", "PQ"]))
    for q in sorted((r for r in d.parts if _prefix(r) in fet_px and not present(d, r, cfg)), key=natkey):
        grps = fet_groups(d, g.pin_roles, q)
        if grps:
            out.append({"kind": "FET_GATE", "node": Node(nets=sorted({d.pin_net[x["gate"]] for x in grps})), "parts": [q],
                        "do": lambda d, q=q: _stuff(d, q)})
    # 乙 CTRL_PULL (2026-12-02): control-named node with a connector pin, no open-drain IC pin, whose only resistive
    # parts are built pull-ups of readable value to rails (nothing else in its resistor network): DNP them -> N1
    if "CTRL_PULL" in set(nr.get("enabled", []) or []):
        from .checks.drc import is_tie
        from .checks.netrules import CTRL_TOKENS, ctrl_name_rx
        hit_rx = ctrl_name_rx((nr.get("ctrl_pull", {}) or {}).get("tokens") or CTRL_TOKENS)[0]
        unmod = {p.upper() for p in (nr.get("ctrl_pull", {}) or {}).get("unmodeled_resistor_prefixes", ["RN", "PR"])} - g.res_px
        for node in g.nodes:
            if (not any(hit_rx.search(n) for n in node.nets) or all(nc.search(n) for n in node.nets)
                    or not g.offboard(node) or g.ic_pins(node, "open_drain") or g.ic_pins(node, "open_drain_maybe")):
                continue
            pu = g.pull_ups(node)
            if not pu or g.pull_downs(node) or any(p.ohm is None for p in pu):
                continue
            mine = sorted({p.r for p in pu}, key=natkey)
            if any(r not in mine and not (a in node.nets and b in node.nets)
                   for r, a, b, _ in g.res_edges if a in node.nets or b in node.nets):
                continue
            parts = {k[0] for n in node.nets for k in d.nets.get(n, [])}
            if any(present(d, r, cfg) and (_prefix(r) in unmod or (_prefix(r) in g.res_px and g._two_nets(r)
                   and not is_tie(d, r, cfg) and g.res_ohm(r) is None)) for r in parts):
                continue
            out.append({"kind": "CTRL_NONE", "node": node, "parts": mine,
                        "do": lambda d, rs=mine: [_unstuff(d, r) for r in rs]})
    i2c = cfg.get("i2c", {}) or {}
    i2c_rx = [re.compile(i2c[k], re.I) for k in ("sda_pin", "scl_pin") if i2c.get(k)]
    for node in g.nodes:
        pu, pdn = g.pull_ups(node), g.pull_downs(node)
        # C2: stuff a DNP pull-up next to a built one (non-I2C node with an IC pin)
        smax = float((cfg.get("netrules", {}) or {}).get("series_max_ohm", 100))
        pu_dnp0 = [p for p in g.pull_ups(node, built=False) if p.ohm and p.ohm > smax]
        if (len(pu) == 1 and pu[0].ohm and pu[0].ohm > smax and pu_dnp0 and g.ic_pins(node)
                and not any(rx.fullmatch(d.pin_name.get(k, "")) for k in node.pins for rx in i2c_rx)):
            out.append({"kind": "PULLUP_DOUBLE", "node": node, "parts": [pu_dnp0[0].r],
                        "do": lambda d, r=pu_dnp0[0].r: _stuff(d, r)})
        pu_dnp, pd_dnp = g.pull_ups(node, built=False), g.pull_downs(node, built=False)
        if g.ic_pins(node, "strap"):
            if pu and pd_dnp and not pdn:
                out.append({"kind": "STRAP_BOTH", "node": node, "parts": [pd_dnp[0].r],
                            "do": lambda d, r=pd_dnp[0].r: _stuff(d, r)})
            elif pdn and pu_dnp and not pu:
                out.append({"kind": "STRAP_BOTH", "node": node, "parts": [pu_dnp[0].r],
                            "do": lambda d, r=pu_dnp[0].r: _stuff(d, r)})
        od = g.ic_pins(node, "open_drain")
        if od and pu and (len(od) > 1 or g.listeners(node, od)):
            rs = [p.r for p in pu]
            kind = "OD_OFFBOARD" if g.offboard(node) else "OD_NO_PULLUP"
            out.append({"kind": kind, "node": node, "parts": rs,
                        "do": lambda d, rs=rs: [_unstuff(d, r) for r in rs]})
            if all(p.v is not None and p.v > 0.4 for p in pu):
                out.append({"kind": "OD_STRONG", "node": node, "parts": [pu[0].r],
                            "do": lambda d, r=pu[0].r: _set_value(d, r, "47ohm")})
        # A3: logic receivers with a known supply
        recv = []
        for k in g.ic_pins(node):
            if g.roles.of(d, k) & {"supply", "ground", "reg_in", "reg_sw", "reg_out", "reg_gate", "analog"}:
                continue
            sup = [s for s in g.supplies_of(k[0]) if g.voltage(s) is not None]
            if sup:
                recv.append((k, sup))
        pu_known = [p for p in pu if p.v is not None and p.v > 0]
        # only a pure pull-up: no pull-down and no other resistor on the node (a divider chain such as
        # 48V -150K- EN -R- OVLO -R- GND keeps the level low wherever the top resistor goes)
        other_r = [k for k in node.pins if k[0].startswith("R")]
        if (recv and pu_known and not pdn and not other_r and len(pu_known) == 1 and top
                and rails[top] > pu_known[0].v + 1
                and rails[top] > max(g.voltage(s) for _, ss in recv for s in ss) + 1):
            p = pu_known[0]
            out.append({"kind": "OVERVOLT", "node": node, "parts": [p.r],
                        "do": lambda d, p=p: _move(d, p.r, p.net, top)})
        if recv and pu_known and order and len(pu_known) == 1:
            p = pu_known[0]
            rdom = [guess_domain(s, cfg).upper() for _, ss in recv for s in ss]
            rdom = [x for x in rdom if x in order]
            if rdom:
                late = max(order.index(x) for x in rdom)
                for n in sorted(rails):
                    dn = guess_domain(n, cfg).upper()
                    if dn in order and order.index(dn) < late and abs(rails[n] - p.v) < 0.05 and n != p.net:
                        out.append({"kind": "BACKPOWER", "node": node, "parts": [p.r],
                                    "do": lambda d, p=p, n=n: _move(d, p.r, p.net, n)})
                        break
    return out


def run_injection(d: Design, cfg: dict, n_per_kind: int = 6, seed: int = 1, rail_map: dict | None = None) -> dict:
    rnd = random.Random(seed)
    if d.bom is None:          # stuffing faults need a BOM (no BOM = every part built)
        return {"planted": 0, "detected": 0, "missed": [], "unexplained": [], "kinds": [], "candidates": 0,
                "skipped": "no BOM in the source folder"}
    g0 = NetGraph(d, cfg, rail_map)
    doms = {r["net"]: {**r, "confirmed": "Y"} for r in domain_rows(g0, {}) if r.get("domain")}
    base = {f.key for f in netrules(d, cfg, rail_map, doms, graph=g0)}
    cands = candidates(d, cfg, rail_map)
    planted, hit, missed, unexplained = 0, 0, [], []
    for kind in KINDS:
        cs = [c for c in cands if c["kind"] == kind]
        rnd.shuffle(cs)
        for c in cs[:n_per_kind]:
            dd = copy.deepcopy(d)
            c["do"](dd)
            fs = netrules(dd, cfg, rail_map, doms)
            nets = set(c["node"].nets)
            planted += 1
            got = [f for f in fs if f.rule == EXPECT[kind] and set(f.nets) & nets]
            if got:
                hit += 1
            else:
                missed.append(f"{kind} {c['node'].rep} parts {c['parts']}")
            for f in fs:
                if f.key not in base and f not in got and not (set(f.nets) & nets):
                    unexplained.append(f"{kind} {c['node'].rep}: {f.rule} {f.title}")
    kinds_seen = sorted({c["kind"] for c in cands})
    return {"planted": planted, "detected": hit, "missed": missed, "unexplained": unexplained,
            "kinds": kinds_seen, "candidates": len(cands)}


__all__ = ["run_injection", "candidates", "present"]
