"""Basic DRC on a single design + BOM-vs-netlist consistency.

Run on both revisions; findings whose key also exists in the old revision are tagged EXISTING,
otherwise NEW, so reviewers can focus on what this revision introduced.
"""
from __future__ import annotations

import re
from collections import defaultdict

from ..findings import Finding
from ..model import Design, natkey, unquote_pin
from ..stuffing import EACH
from ..values import close, parse_cap, parse_res


def _prefix(r: str) -> str:
    m = re.match(r"[A-Za-z_]+", r)
    return m.group(0).upper() if m else ""


def _f(d: Design, **kw) -> Finding:
    refs = kw.get("refdes", [])
    if refs and "page" not in kw:
        kw["page"] = d.page_of(refs[0])
    kw["page_title"] = d.page_title(kw.get("page"))
    return Finding(**kw).finalize()


def is_nettie(d: Design, r: str, cfg: dict) -> bool:
    """Copper net-tie / short pin: never appears in the BOM but is always 'built'."""
    g = cfg["ground"]
    pr = d.prim(r)
    if _prefix(r) in set(g["nettie_prefixes"]):
        return True
    return bool(pr and re.search(g["nettie_name_regex"], f"{pr.name} {pr.value}", re.I))


BARE_TEST_PAD = r"^(?:TEST_POINT|TPAD\d+-OP(?:-\d+)?(?:-GP)?)$"      # config parts.bare_test_pad_part_name_regex


def is_bare_test_pad(d: Design, r: str, cfg: dict) -> bool:
    """Bare copper test pad (rule fix C, 2026-12-14): the part-name property (PART_NAME) matches the configured pattern
    as a whole, case ignored, AND the symbol defines exactly one pin. Identity only: says nothing about built or not.
    Each revision is judged on its own data; the RefDes (T<n>, TP<n>) is never used."""
    pr = d.prim(r)
    if pr is None or len(pr.all_pin_numbers()) != 1:
        return False
    rx = cfg["parts"].get("bare_test_pad_part_name_regex", BARE_TEST_PAD)
    return bool(rx and re.fullmatch(rx, (pr.part_name or "").strip(), re.I))


def always_built(d: Design, r: str, cfg: dict) -> bool:
    """Copper-only part that is on the board whatever the BOM / NI marking says: a RefDes prefix in
    parts.always_built_prefixes (TP: unchanged, also with a BOM row and NI), or a bare test pad WITHOUT a row in this
    revision's BOM (rule fix C). A test point that HAS a BOM row (soldered terminal) is an ordinary part: NI is respected.
    The ONE function behind present() and the four other users of the always-built list."""
    if _prefix(r) in set(cfg["parts"].get("always_built_prefixes", [])):
        return True
    return is_bare_test_pad(d, r, cfg) and not (d.bom is not None and r in d.bom)


def present(d: Design, r: str, cfg: dict) -> bool:
    """Part physically exists on the built board (stuffed, copper net-tie, or test pad). Four conditions, any one is
    enough, order does not matter: stuffed by the BOM, net-tie, always-built prefix, bare test pad without a BOM row."""
    return d.stuffed(r) or is_nettie(d, r, cfg) or always_built(d, r, cfg)


# v0.5.1 DC05: copper that is part of the PCB itself (gold finger). It has no "built or not", but the DSN may mark its symbol
# NI and no BOM lists it. Code default, config key pcb_conductor overrides; '' in refdes_regex = off.
PCB_CONDUCTOR = {"refdes_regex": r"(?:CN|J|CON|P|GF)\d+|.*GF\d*", "part_type_regex": r"gold(?:en)?[\s_-]*finger|(?:^|[\\/])GF$",
                 "footprint_regex": r"(?:^|[_-])GF(?:[_-]|\d|$)|finger"}


def pcb_conductor(d: Design, r: str, cfg: dict) -> dict | None:
    """Why this NOT built part is still electrically there: RefDes AND part type AND (footprint OR no part number) all match.
    None = an ordinary part, or a built one. stuffed() / present() and every part count are unchanged by it."""
    pc = dict(PCB_CONDUCTOR, **(cfg.get("pcb_conductor") or {}))
    if not pc["refdes_regex"] or not re.fullmatch(pc["refdes_regex"], r, re.I) or r not in d.parts or present(d, r, cfg):
        return None
    p = d.dsn_props.get(r) or {}
    ptype = next((str(p[k]).strip() for k in ("PartType", "Part Type") if str(p.get(k) or "").strip()), "")
    if not re.search(pc["part_type_regex"], ptype, re.I):
        return None
    pr = d.prim(r)
    foot = next((f for f in (str(p.get("PCB Footprint") or "").strip(), pr.jedec if pr else "")
                 if f and re.search(pc["footprint_regex"], f, re.I)), "")
    if foot:
        third = f"footprint {foot}"
    elif not str(p.get("Part Number") or "").strip():
        third = "沒有料號"
    else:
        return None
    return {"refdes": r, "part_type": ptype, "third": third}


def pcb_conductors(d: Design, cfg: dict) -> list[dict]:
    return [c for c in (pcb_conductor(d, r, cfg) for r in sorted(d.parts, key=natkey)) if c]


def on_board(d: Design, r: str, cfg: dict) -> bool:
    """Electrically there: present(), or PCB copper marked not built. For connectivity rules only (is this pin connected to
    anything); its pins are never joined to each other."""
    return present(d, r, cfg) or pcb_conductor(d, r, cfg) is not None


def dummy_fixed_part(d: Design, r: str, cfg: dict) -> bool:
    """Rule fix A (2026-12-14), TWO_PIN_SHORTED only: every pin of the part sits on a dummy net (config drc.dummy_nets,
    exact name) AND the part is not a passive (RefDes prefix table cross_design.kinds) AND every pin name, netlist
    quoting removed, matches drc.fixed_pin_name_regex (default '^NP', case-sensitive). No pins, or a pin without a
    name, never qualifies."""
    from . import passive_cmp
    dc = cfg.get("drc") or {}
    dummy = {str(n) for n in (dc.get("dummy_nets") if dc.get("dummy_nets") is not None else ["NC"])}
    rx = dc.get("fixed_pin_name_regex", "^NP")
    ks = d.pins_of(r)
    if not ks or not dummy or not rx or passive_cmp.kind_of(r, cfg):
        return False
    if any(d.pin_net.get(k) not in dummy for k in ks):
        return False
    return all(unquote_pin(d.pin_name.get(k, "")) and re.match(rx, unquote_pin(d.pin_name.get(k, ""))) for k in ks)


def is_tie(d: Design, r: str, cfg: dict) -> bool:
    """Built part that forces both of its nets to (practically) the same potential."""
    pr = d.prim(r)
    if pr is None or len(pr.all_pin_numbers()) != 2:
        return False
    if is_nettie(d, r, cfg):
        return True
    if not d.stuffed(r):
        return False
    px = _prefix(r)
    g = cfg["ground"]
    if px in set(g["tie_prefixes"]):
        return True
    text = f"{pr.value} {pr.name} {d.bom[r].desc if d.bom and r in d.bom else ''}".upper()
    if "BEAD" in text:
        return True
    if px in ("R", "RS"):
        v = parse_res(pr.value)
        return v is not None and v <= float(g["tie_max_ohm"])
    return False


def tie_edges(d: Design, cfg: dict) -> list[tuple[str, str, str]]:
    edges = []
    for r in d.parts:
        if is_tie(d, r, cfg):
            ns = sorted({d.pin_net[k] for k in d.pins_of(r)})
            if len(ns) == 2:
                edges.append((ns[0], ns[1], r))
    return edges


def option_note(d: Design, r: str, gone: list[str], cfg: dict, net: str = "") -> tuple[str, str, dict]:
    """(severity, sentence, evidence) of a pin of part r on `net` that floats because the parts `gone` are not installed (spec DC06 / DC10,
    owner 2026-12-15). When every one of them is a resistor that another SKU in use installs, and one of those SKUs really connects the pin
    through them, a connector pin is INFO (an option that is not fitted) and an IC pin stays WARN with the note. One part that no SKU
    installs, anything but a resistor, or no SKU that completes the path: plain WARN."""
    from .. import stuffing
    from . import passive_cmp
    opt = {}
    for g in gone:
        skus = stuffing.other_skus(d, g, cfg) if passive_cmp.kind_of(g, cfg) == "res" else []
        if not skus:
            return "WARN", "", {}
        opt[g] = skus
    no_end = lambda x: passive_cmp.kind_of(x, cfg) == "res" or is_bare_test_pad(d, x, cfg)      # noqa: E731
    if not opt or not any(stuffing.connects(d, net, r, c, cfg, no_end) for c in sorted({c for s in opt.values() for c in s})):
        return "WARN", "", {}
    nr = cfg.get("netrules") or {}                # the connector list of the netlist rules (NetGraph.is_offboard)
    conn = _prefix(r) in set(nr.get("offboard_prefixes") or ["J", "CN", "CON"]) or bool(
        nr.get("offboard_refdes_regex") and re.fullmatch(nr["offboard_refdes_regex"], r))
    txt = "; ".join(f"{g} is installed in {'/'.join(s)}" for g, s in opt.items())
    return ("INFO" if conn else "WARN"), f" SKU option, not fitted in {d.sku}: {txt}.", {"sku_option": opt, "sku": d.sku,
                                                                                      "sku_option_pin": "connector" if conn else "ic"}


def drc(d: Design, cfg: dict) -> list[Finding]:
    out: list[Finding] = []
    active = set(cfg["parts"]["active_prefixes"])
    auto_re = re.compile(cfg["naming"]["auto_net_regex"])
    gnd_re = re.compile(cfg["ground"]["regex"])
    nc_net = re.compile(cfg["drc"]["intentional_nc_net_regex"], re.I)
    nc_pin = re.compile(cfg["drc"]["nc_pin_name_regex"], re.I)
    mech = re.compile(cfg["parts"]["mechanical_refdes_regex"])

    for net, pins in sorted(d.nets.items()):
        refs = sorted({p[0] for p in pins}, key=natkey)
        if len(pins) == 1:
            k = pins[0]
            intended = bool(nc_net.search(net) or nc_pin.match(d.base_pin_name(k)))
            out.append(_f(d, category="DRC", rule="SINGLE_PIN_NET", severity="INFO" if intended else "WARN",
                          title=f"net {net} has only one pin ({k[0]}.{k[1]}{(' ' + d.shown_pin_name(k)) if d.shown_pin_name(k) else ''})",
                          detail=("named as an intentional no-connect" if intended else
                                  "dangling net: missing wire / net label, or an intentional stub to document"),
                          refdes=[k[0]], nets=[net], pins=[f"{k[0]}.{k[1]}"]))
        elif cfg["drc"]["floating_after_dnp"] and (d.bom is not None or (d.ni_applies and d.ni)):
            stuffed = [p for p in pins if on_board(d, p[0], cfg)]
            alone = stuffed if len(stuffed) == 1 else []
            each = False
            if not stuffed and d.ni_applies and not d.conflict_on and len(d.mark_conflict) > EACH:
                # parts whose marks contradict each other (R8): the pin looked at counts as installed, all the others as missing.
                # Up to EACH such parts stuffing.worst tries exactly that state for every rule.
                alone, each = [p for p in pins if p[0] in d.mark_conflict], True
            for k in alone:
                if _prefix(k[0]) not in active or gnd_re.fullmatch(net) or nc_pin.match(d.base_pin_name(k)):
                    continue
                dnp = sorted({p[0] for p in pins if p[0] != k[0] and not on_board(d, p[0], cfg)}, key=natkey)
                if not dnp:
                    continue
                sev, note, ev = option_note(d, k[0], dnp, cfg, net)
                ev = dict(ev, assumed_on=[k[0]]) if each else ev
                out.append(_f(d, category="DRC", rule="FLOATING_AFTER_DNP", severity=sev,
                              title=f"{k[0]}.{k[1]}{d.pin_paren(k)} floats in this build: "
                                    f"every other part on {net} is DNP",
                              detail=f"DNP on this net: {', '.join(dnp)}. Confirm the pin may be left open "
                                     f"(datasheet: internal pull / NC allowed).{note}",
                              refdes=[k[0]], nets=[net], pins=[f"{k[0]}.{k[1]}"], **({"evidence": ev} if ev else {})))
        caps = [p for p in pins if re.match(r"C\d", p[0])]
        if len(pins) >= 2 and len(caps) == len(pins) and not gnd_re.fullmatch(net) and not nc_net.search(net):
            # every pin on the net is a capacitor pin: nothing drives or uses the node (2026-10-22, B)
            crefs = sorted({p[0] for p in caps}, key=natkey)
            built = [r for r in crefs if d.stuffed(r)]
            # far ends of the caps: all on one net = parallel caps hanging on a dead rail (ERROR); different nets =
            # a series chain mid-point (high-voltage MLCC stacks, AC coupling pairs) = WARN (QA 2026-10-22)
            far = {d.pin_net[k] for r in crefs for k in d.pins_of(r) if d.pin_net[k] != net}
            sev = ("ERROR" if len(far) <= 1 else "WARN") if built else "INFO"
            # owner 2026-10-27: filter caps hung on a power symbol whose source sits elsewhere are standard practice,
            # so the rule is INFO (config drc.cap_only_severity, listed in Excel, no PDF box). Set to "auto" for the
            # ERROR / WARN / INFO split above.
            fixed = str(cfg["drc"].get("cap_only_severity", "auto")).upper()
            if fixed in ("ERROR", "WARN", "INFO"):
                sev = fixed
            out.append(_f(d, category="DRC", rule="CAP_ONLY_NET", severity=sev,
                          title=f"net {net} connects only capacitors ({len(crefs)}): no source, no load",
                          detail=f"pins: {', '.join(f'{p[0]}.{p[1]}' for p in sorted(pins, key=lambda p: natkey(p[0] + '.' + p[1])))}"
                                 + ("" if built else " (all DNP)")
                                 + ". A rail / signal label is probably wrong or a wire is missing.",
                          refdes=crefs, nets=[net], key=f"CAP_ONLY_NET|{net}"))
        if auto_re.fullmatch(net):
            out.append(_f(d, category="DRC", rule="AUTO_NET_NAME", severity=cfg["drc"].get("auto_net_severity", "INFO"),
                          title=f"unnamed net {net} (tool-generated name)",
                          detail=f"pins: {', '.join(f'{p[0]}.{p[1]}' for p in pins)}. "
                                 "Usually a wire without net label; check for a broken connection.",
                          refdes=refs[:6], refdes_all=refs, nets=[net]))

    for r in sorted(d.parts, key=natkey):
        pr = d.prim(r)
        ks = d.pins_of(r)
        if mech.match(r):
            continue
        if pr and len(pr.all_pin_numbers()) == 2 and len(ks) == 2 and d.pin_net[ks[0]] == d.pin_net[ks[1]]:
            st = d.stuffed(r)
            fixed = dummy_fixed_part(d, r, cfg)      # rule fix A: mechanical fixing pins parked on the NC net = INFO
            out.append(_f(d, category="DRC", rule="TWO_PIN_SHORTED", severity="WARN" if st and not fixed else "INFO",
                          title=f"{r} both pins on {d.pin_net[ks[0]]}" + ("" if st else " (DNP)"),
                          detail=(f"{pr.value}: every pin is a fixing pin on the no-connect net {d.pin_net[ks[0]]} "
                                  f"(for reference only)" if fixed else f"{pr.value}: part is shorted by its own net"),
                          refdes=[r], nets=[d.pin_net[ks[0]]]))

    if cfg["drc"]["similar_names"]:
        groups = defaultdict(list)
        for n in d.nets:
            groups[re.sub(r"[_\-\s]", "", n.upper())].append(n)
        for g, names in sorted(groups.items()):
            if len(names) > 1:
                out.append(_f(d, category="DRC", rule="SIMILAR_NET_NAMES", severity="WARN",
                              title="near-identical net names: " + " / ".join(sorted(names)),
                              detail="names differ only by case or separators; likely meant to be one net",
                              nets=sorted(names)))

    # ground islands: every ground-named net must reach the main ground through stuffed tie parts
    main = cfg["ground"]["main"]
    adj = defaultdict(set)
    for n1, n2, r in tie_edges(d, cfg):
        adj[n1].add(n2)
        adj[n2].add(n1)
    reach, stack = {main}, [main]
    while stack:
        for nx in adj[stack.pop()]:
            if nx not in reach:
                reach.add(nx)
                stack.append(nx)
    for net in sorted(d.nets):
        if net != main and gnd_re.fullmatch(net) and net not in reach and main in d.nets:
            pins = d.nets[net]
            on_net = sorted({p[0] for p in pins}, key=natkey)
            act = [f"{p[0]}.{p[1]}" + (f"({d.shown_pin_name(p)})" if d.shown_pin_name(p) else "") for p in pins if _prefix(p[0]) in active]
            out.append(_f(d, category="DRC", rule="GROUND_ISLAND", severity="ERROR",
                          title=f"ground net {net} has no stuffed connection to {main}",
                          detail=f"{len(pins)} pins; active pins: {', '.join(act) or '-'}. "
                                 f"No stuffed 0R / net-tie / bead / fuse links it to {main}. "
                                 "Unless the IC ties it internally (check datasheet), this ground floats.",
                          refdes=on_net[:8], refdes_all=on_net, nets=[net, main],
                          key=f"GROUND_ISLAND|{net}"))
    return out


def bom_checks(d: Design, cfg: dict) -> list[Finding]:
    if d.bom is None:
        return []
    out: list[Finding] = []
    mech = re.compile(cfg["parts"]["mechanical_refdes_regex"])
    for rule, detail in d.bom_problems:
        out.append(_f(d, category="BOMCHK", rule=rule, severity="ERROR", title=detail.split(" (")[0],
                      detail=detail, key=f"{rule}|{detail}"))
    for ln in d.bom_links:     # bom_socket.py decisions, BOM file order
        if ln["status"] == "LINKED":
            out.append(_f(d, category="BOMCHK", rule="BOM_SOCKET_LINKED", severity="INFO",
                          title=f"BOM '{ln['token']}' ({ln['pn']}) mapped to {ln['refdes']}",
                          refdes=[ln["refdes"]],
                          detail=f"{ln['refdes']} sits on socket {ln['socket']}'s nets "
                                 f"({', '.join(ln['candidates'])}); BOM row {ln['row']}",
                          key=f"BOM_SOCKET_LINKED|{ln['token']}|{ln['refdes']}|{ln['pn']}"))
        else:
            refs = [ln["socket"]] if ln["socket"] in d.parts else []
            out.append(_f(d, category="BOMCHK", rule="BOM_REF_UNRESOLVED", severity="WARN",
                          title=f"BOM '{ln['token']}' ({ln['pn']}) not mapped to a netlist part",
                          refdes=refs,
                          detail=f"{ln['reason']}"
                                 + (f"; candidates {', '.join(ln['candidates'])}" if ln["candidates"] else "")
                                 + f"; BOM row {ln['row']}. The part it stands for counts as DNP.",
                          key=f"BOM_REF_UNRESOLVED|{ln['token']}|{ln['pn']}"))
    # company BOM vs DSN NI (2026-10-22): the BOM decides DNP, a disagreement with the schematic marking is reported
    if d.dsn_props and not d.ni_applies:
        from .. import stuffing as st_
        sp = st_.spec(cfg)
        used = set(st_.in_use(d.sku_cols))
        sev = (cfg.get("dnp") or {}).get("conflict_severity", "WARN")
        for r in sorted(d.dsn_props, key=natkey):
            if mech.match(r) or always_built(d, r, cfg) or is_nettie(d, r, cfg):
                continue
            # every general property (Optional on our designs, POP? on the NVIDIA reference ...) and the chosen SKU column, each
            # against the BOM; one row per part, named after the first mark that disagrees with it
            gen = st_.general(d.dsn_props[r], sp)
            sku = st_.sku_mark(d.dsn_props[r], d.sku, sp) if d.sku else None
            said = [m for m in (*gen, *([sku] if sku else [])) if m[2] == st_.NI]
            prop, val = said[0][:2] if said else next(((n, v) for n, v, _k in gen if v), ("", ""))
            if not said and val and sp.kind(prop, val) == st_.NO_BOM:
                val = ""                                  # "no BOM row wanted": its absence is what the drawing asks for
            if sku and not val and r not in d.bom and (sku[2] == st_.ON or sku[2] == st_.BLANK and d.sku in used):
                prop, val = d.sku, sku[1] or "(blank)"    # the chosen SKU installs it (blank = installed, owner 2026-12-15)
            elif said and r not in d.bom:
                # the BOM agrees with the "not installed" mark; a mark that says installed still disagrees with it (Codex round 2)
                on = next((m for m in (*gen, *([sku] if sku else [])) if m[2] == st_.ON), None)
                if on:
                    said, (prop, val) = [], on[:2]
            if said and r in d.bom:
                out.append(_f(d, category="BOMCHK", rule="BOM_NI_CONFLICT", severity=sev,
                              title=f"{r} marked {prop}={val} on the schematic but listed in the BOM ({d.bom[r].pn})",
                              refdes=[r], detail=f"BOM row {d.bom[r].row}: {d.bom[r].desc}. The BOM decides: counted as stuffed.",
                              key=f"BOM_NI_CONFLICT|{r}"))
            elif val and not said and r not in d.bom:
                out.append(_f(d, category="BOMCHK", rule="BOM_NI_CONFLICT", severity=sev,
                              title=f"{r} not in the BOM but the schematic marks it {prop}={val} (not NI)",
                              refdes=[r], detail="The BOM decides: counted as DNP. Either the BOM misses it or the "
                                                 "schematic should mark it NI.",
                              key=f"BOM_NI_CONFLICT|{r}"))
    for r in sorted(set(d.bom) - set(d.parts), key=natkey):
        if mech.match(r):
            continue
        it = d.bom[r]
        out.append(_f(d, category="BOMCHK", rule="BOM_REF_NOT_IN_NETLIST", severity="ERROR",
                      title=f"{r} is in BOM ({it.pn}) but not in the netlist", refdes=[r],
                      detail=f"{it.desc} | {it.spec} (BOM row {it.row})"))
    for r in sorted(set(d.bom) & set(d.parts), key=natkey):
        it, val = d.bom[r], d.value(r)
        px = _prefix(r)
        if px == "C":
            fa, va = parse_cap(val)
            fb, vb = parse_cap(it.desc)
            bad = []
            if fa and fb and not close(fa, fb):
                bad.append("capacitance")
            if va and vb and not close(va, vb):
                bad.append("voltage")
            if bad:
                out.append(_f(d, category="BOMCHK", rule="BOM_VALUE_MISMATCH", severity="ERROR",
                              title=f"{r} schematic {val} vs BOM {it.desc} ({'/'.join(bad)})", refdes=[r],
                              detail=f"BOM {it.pn} {it.desc}", evidence={"schematic": val, "BOM": it.desc}))
        elif px in ("R", "RS"):
            ra, rb = parse_res(val), parse_res(it.desc)
            if ra is not None and rb is not None and not close(ra, rb):
                out.append(_f(d, category="BOMCHK", rule="BOM_VALUE_MISMATCH", severity="ERROR",
                              title=f"{r} schematic {val} vs BOM {it.desc}", refdes=[r],
                              detail=f"BOM {it.pn}", evidence={"schematic": val, "BOM": it.desc}))
        elif px in ("U", "Q"):
            part = d.parts.get(r)
            pn_props = ((cfg.get("bomchk", {}) or {}).get("netlist_pn_props") or [])
            npn = next((part.props[p] for p in pn_props if part is not None and part.props.get(p)), "")
            if npn and (npn == it.pn or npn in {x[0] for x in it.alternates}):
                continue    # G0 2026-10-22: the netlist PN property (Concept NV_PN) proves the match; the symbol
                #             VALUE there is a spec string (CRB Q86 '1B1C1E-3906,-40V,...'), not an MPN
            pr = d.prim(r)
            mpn = (pr.value if pr else "") or (pr.name.split("_")[-1] if pr else "")
            blob = " ".join([it.desc, it.spec] + [f"{x[1]} {x[2]}" for x in it.alternates]).upper()
            if mpn and mpn.upper() not in blob:
                sub = f" (under sub-assembly {it.parent_pn}; its alternates are not itemised)" if it.parent_pn else ""
                sev = str((cfg.get("bomchk", {}) or {}).get("mpn_not_found_severity", "INFO")).upper()
                # 2026-12-09 (rule fix D03 3.4): a BOM row without any maker part number cannot contradict the
                # symbol. Same rule, same key, but the result is born as "cannot verify" (verdict reason
                # NO_MPN_IN_BOM), not "mismatch". sample DVT: 'N-MOSFET 20V SOT723', no MPN anywhere in the row.
                from . import passive_cmp as _pc
                _ev = _pc.mpn_evidence(d, r, cfg)
                if _ev["from_value"]:
                    continue    # owner 2026-12-10: no MPN in the BOM row -> the Value IS the MPN, nothing to contradict
                if not _ev["strong"]:
                    out.append(_f(d, category="BOMCHK", rule="BOM_MPN_NOT_FOUND", severity=sev,
                                  title=f"{r} symbol MPN {mpn}: BOM row has no manufacturer part number, cannot verify",
                                  refdes=[r], detail=f"BOM main {it.pn}: {it.desc} | {it.spec}{sub}",
                                  evidence={"verdict_reasons": [{"code": "NO_MPN_IN_BOM", "side": "B", "note":
                                            f"{d.label} 的 BOM 這一列沒有廠商料號，無法核對符號料號 {mpn}"}]},
                                  key=f"BOM_MPN_NOT_FOUND|{r}|{mpn}|{it.pn}"))
                    continue
                out.append(_f(d, category="BOMCHK", rule="BOM_MPN_NOT_FOUND", severity=sev,
                              title=f"{r} symbol MPN {mpn} not among BOM main/alternates", refdes=[r],
                              detail=f"BOM main {it.pn}: {it.desc} | {it.spec}{sub}",
                              key=f"BOM_MPN_NOT_FOUND|{r}|{mpn}|{it.pn}"))
    return out


def tag_new(new: list[Finding], old: list[Finding]) -> list[Finding]:
    old_keys = {f.key for f in old}
    for f in new:
        f.status = "EXISTING" if f.key in old_keys else "NEW"
    return new
