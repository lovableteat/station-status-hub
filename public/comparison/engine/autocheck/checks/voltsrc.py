"""Net voltage resolution shared by every reader (v0.5.4, design v1.0 section 2).

Readers: capv.cap_check / sku_rails (legacy names on), netrules.NetGraph (legacy off), pipeline coverage (legacy on),
power_tree (through NetGraph, plus its own supply-word-first reading on ordinary nets), shortopen (legacy on).
Every one of them calls resolve(); the name readings each one has always had are passed in (legacy) or added on top
(power tree), never applied to ground-word or weak nets.

Nets fall in three classes:
  ground-word  a token (split on _ - blank, upper case, trailing digits cut) is a ground word (AGND, RGND, VSS ...)
               and the whole name is no ground per ground.regex. The name gives no voltage.
  weak         the first token is a block prefix (VR) or any token is a weak-name token (VIN); no blacklist word,
               not ground-word. The voltage in the name is a candidate only, never used: VR_<rail>_<role> nets are
               inside one converter block and carry its name, not their own voltage.
  ordinary     as before: rail_map, ground regex and the name itself are independent sources.

Order (fixed):
  (a) independent voltages: rail_map > ground regex > name (ordinary nets) > legacy name (legacy readers only).
  (b) equipotential groups. Layer 1 = today's tie parts (drc.is_tie): direct conflicts (both ends independent)
      keep their ERROR unchanged; a group of the remaining ties with two independent voltages adds one group ERROR.
      Ordinary nets take the best source of their group (v0.5.5: rail_map > ground > name > legacy name, then the first
      name), whatever the part order. Layer 2, for ground-word and weak nets only, also joins power-area
      P-prefix aliases, 0 ohm parts on an inductor RefDes and 3 / 4 pin single-element mOhm shunts. A layer-2 group
      with one independent voltage (within 0.05 V) gives it to its ground-word / weak nets; more than one = source
      conflict, those nets stay unknown (no new finding when only the widening made the conflict).
  (c) resistor trace, weak nets of a group still without voltage: through 1 or 2 built 2-pin resistors
      (0.05 ohm < R <= netrules.series_max_ohm) to a group that has one. Single path only (no other built resistor on
      the start or middle group), never into a signal-word net, never to ground. The value is an UPPER BOUND.
  (d) everything else unknown, with the reason.
Build status (shared by every step and by power_tree): the tool's own (stuffed / net-tie), plus on a board without a
BOM a part whose value starts with net_voltage.ni_value_prefix (NI_, NC/) is not installed. Copper net-ties always conduct.
"""
from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field

from ..findings import Finding
from ..model import Design, natkey
from ..values import net_voltage_from_name, parse_ind, parse_res_loose, voltage_token
from .drc import _prefix, is_nettie, is_tie, present

NI_PREFIX = ["NI_", "NC/"]
TOL = 0.05
EPS = 1e-9                     # float margin: 3.35 - 3.30 = 0.050000000000000266 is NOT over 0.05 (design AC2)
LEGACY_SRC = "net name (legacy prefix, unverified)"
UPPER = "上界"
GROUND_WORDS = ["GND", "AGND", "RGND", "PGND", "SGND", "DGND", "CGND", "VSS"]
RES_ANY = re.compile(r"P?(?:R|RS|RN|RP|RA)\d")          # any resistor: a branch that breaks the single path
RES_PASS = re.compile(r"P?RS?\d")                      # a resistor the trace walks through
WHY = {"none": "無上游路徑", "branch": "有其他電阻支路", "dnp": "有未上件的直通件", "conflict": "來源衝突"}


def _nv(cfg: dict) -> dict:
    return cfg.get("net_voltage") or {}


def raw_tokens(net: str) -> list[str]:
    return [t for t in re.split(r"[_\-\s]+", net.upper()) if t]


def _base(t: str) -> str:
    return re.sub(r"\d+$", "", t)


def blacklist(cfg: dict) -> set[str]:
    return {str(x).upper() for x in _nv(cfg).get("blacklist", [])}


def classify(net: str, cfg: dict, gnd_re=None, bl: set[str] | None = None) -> str:
    """'ground' / 'ground_word' / 'weak' / 'ordinary' (module docstring)."""
    gnd_re = gnd_re or re.compile(cfg["ground"]["regex"])
    if gnd_re.fullmatch(net):
        return "ground"
    nv = _nv(cfg)
    toks = raw_tokens(net)
    gw = {str(x).upper() for x in (nv.get("ground_words") if nv.get("ground_words") is not None else GROUND_WORDS)}
    if any(_base(t) in gw for t in toks):
        return "ground_word"
    bl = blacklist(cfg) if bl is None else bl
    if any(t in bl or _base(t) in bl for t in toks):
        return "ordinary"
    blocks = {str(x).upper() for x in (nv.get("block_prefixes") if nv.get("block_prefixes") is not None else ["VR"])}
    weak = {str(x).upper() for x in (nv.get("weak_name_tokens") if nv.get("weak_name_tokens") is not None else ["VIN"])}
    if toks and (toks[0] in blocks or any(t in weak for t in toks)):
        return "weak"
    return "ordinary"


def legacy_prefix_volt(net: str, bl: set[str], cfg: dict) -> float | None:
    """VDD_12V -> 12 when the first token is a legacy supply word and the very next token is the voltage."""
    words = {str(x).upper() for x in (_nv(cfg).get("legacy_prefix_words") or [])}
    toks = raw_tokens(net)
    if len(toks) < 2 or toks[0] not in words or voltage_token(toks[1]) is None:
        return None
    return net_voltage_from_name("_".join(toks[1:]), bl)


def candidate(net: str, cfg: dict, bl: set[str] | None = None) -> float | None:
    """What the name alone would say (the reading every reader had before v0.5.4), for the source table only."""
    bl = blacklist(cfg) if bl is None else bl
    v = net_voltage_from_name(net, bl)
    return v if v is not None else legacy_prefix_volt(net, bl, cfg)


def ni_value(d: Design, r: str, cfg: dict) -> bool:
    """Board without a BOM: a part whose value starts with a not-installed prefix (NI_10K, NC/1K) is not installed."""
    if d.bom is not None:
        return False
    px = _nv(cfg).get("ni_value_prefix", NI_PREFIX)
    px = tuple(str(x).upper() for x in ([px] if isinstance(px, str) else px or []) if x)
    return bool(px) and (d.value(r) or "").upper().startswith(px)


def built(d: Design, r: str, cfg: dict) -> bool:
    """Installed for every voltage-passing step: copper net-tie always, else stuffed and no NI_ value."""
    return is_nettie(d, r, cfg) or (d.stuffed(r) and not ni_value(d, r, cfg))


def built_present(d: Design, r: str, cfg: dict) -> bool:
    """drc.present() with the same NI_ rule (power tree rail groups and edges)."""
    return is_nettie(d, r, cfg) or (present(d, r, cfg) and not ni_value(d, r, cfg))


def tie_edges(d: Design, cfg: dict, ni: bool = True) -> list[tuple[str, str, str]]:
    """drc.tie_edges with the NI_ rule (ni=False: today's edges)."""
    out = []
    for r in d.parts:
        if is_tie(d, r, cfg) and (not ni or is_nettie(d, r, cfg) or not ni_value(d, r, cfg)):
            ns = sorted({d.pin_net[k] for k in d.pins_of(r)})
            if len(ns) == 2:
                out.append((ns[0], ns[1], r))
    return out


def _alias_tie(d: Design, r: str, cfg: dict) -> bool:
    """Power-area P-prefix part that is a tie under its alias (PR 0R, PFB, PF): power_tree.TreeCtx.tie."""
    pt = cfg.get("power_tree", {}) or {}
    alias = {str(k).upper(): str(v).upper() for k, v in (pt.get("prefix_aliases", {}) or {}).items()}
    px = _prefix(r)
    al = alias.get(px, px)
    if al == px or not built(d, r, cfg):
        return False
    pr = d.prim(r)
    if pr is None or len(pr.all_pin_numbers()) != 2:
        return False
    g = cfg["ground"]
    if al in set(g["tie_prefixes"]):
        return True
    res_px = set((cfg.get("netrules", {}) or {}).get("resistor_prefixes", ["R", "RS"]))
    if al not in res_px:
        return False
    o = parse_res_loose(d.value(r))
    return o is not None and o <= float(g["tie_max_ohm"])


@dataclass
class Resolution:
    volts: dict[str, tuple[float, str]]
    findings: list[Finding]
    kind: dict[str, str]                                    # net -> class
    info: dict[str, dict] = field(default_factory=dict)     # ground-word / weak / NI_-changed nets: source table data
    via: dict[str, tuple[list[str], str]] = field(default_factory=dict)   # propagated net -> (parts, from net)
    upper: set[str] = field(default_factory=set)            # nets whose value is an upper bound (step c)
    independent: dict[str, tuple[float, str]] = field(default_factory=dict)

    def chain(self, net: str) -> tuple[list[str], str]:
        """Every part the value of `net` came through, back to the independent source net."""
        parts, x, seen = [], net, set()
        while x in self.via and x not in seen:
            seen.add(x)
            ps, x = self.via[x]
            parts += ps
        return parts, x

    def is_upper(self, net: str) -> bool:
        return net in self.upper


class _UF:
    def __init__(self, nodes):
        self.p = {n: n for n in nodes}

    def find(self, x):
        p = self.p
        while p[x] != x:
            p[x] = p[p[x]]
            x = p[x]
        return x

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            if rb < ra:
                ra, rb = rb, ra
            self.p[rb] = ra


def _groups(nets, gnd: set, joins) -> tuple[dict, dict, dict]:
    """(net -> group id, group id -> nets, group id -> ground nets attached). Ground nets are sources, never links."""
    uf = _UF([n for n in nets if n not in gnd])
    for ns in joins:
        q = [n for n in ns if n not in gnd]
        for n in q[1:]:
            uf.union(q[0], n)
    gid = {n: uf.find(n) for n in uf.p}
    gs: dict[str, set] = defaultdict(set)
    for n, g in gid.items():
        gs[g].add(n)
    gg: dict[str, set] = defaultdict(set)
    for ns in joins:
        roots = {gid[n] for n in ns if n in gid}
        for g in roots:
            gg[g] |= {n for n in ns if n in gnd}
    return gid, dict(gs), gg


def _spread(vals) -> float:
    vals = list(vals)
    return max(vals) - min(vals) if vals else 0.0


def _f(d: Design, **kw) -> Finding:
    refs = kw.get("refdes") or []
    p = d.page_of(refs[0]) if refs else None
    return Finding(page=p, page_title=d.page_title(p), **kw).finalize()


def resolve(d: Design, cfg: dict, rail_map: dict | None = None, legacy: bool = False) -> Resolution:
    rail_map = rail_map or {}
    gnd_re = re.compile(cfg["ground"]["regex"])
    bl = blacklist(cfg)
    kind = {n: classify(n, cfg, gnd_re, bl) for n in d.nets}
    gnd = {n for n, k in kind.items() if k == "ground"}
    special = {n for n, k in kind.items() if k in ("ground_word", "weak")}

    # (a) independent voltages
    ind: dict[str, tuple[float, str]] = {}
    for n in d.nets:
        if n in rail_map:
            ind[n] = (rail_map[n][0], "rail_map")
        elif n in gnd:
            ind[n] = (0.0, "ground")
        elif kind[n] == "ordinary":
            v = net_voltage_from_name(n, bl)
            if v is not None:
                ind[n] = (v, "net name")
            elif legacy:
                v = legacy_prefix_volt(n, bl, cfg)
                if v is not None:
                    ind[n] = (v, LEGACY_SRC)
    rank = lambda n: {"rail_map": 0, "ground": 1, "net name": 2}.get(ind[n][1], 3)        # noqa: E731
    leg = lambda n: f" ({LEGACY_SRC})" if LEGACY_SRC in ind[n][1] else ""                  # noqa: E731
    res = Resolution(volts={}, findings=[], kind=kind, independent=dict(ind))
    propagate = bool(_nv(cfg).get("propagate", True))
    edges = tie_edges(d, cfg) if propagate else []

    def ordinary(es, g1, gg1) -> tuple[dict, dict]:
        """Propagation from the independent voltages only. v0.5.5 (Codex r2 #7): every net of a tie group without a voltage of
        its own takes the group's ONE best source (rail_map > ground > name > legacy name, then the first name), by the shortest
        chain. Before, whichever source the part list reached first won, so the result hung on the part order."""
        v, via = dict(ind), {}
        nb: dict[str, list] = defaultdict(list)
        for a, b, r in es:
            nb[a].append((natkey(r), b, r))
            nb[b].append((natkey(r), a, r))
        for g, ns in g1.items():
            src = sorted((rank(n), n) for n in ns | gg1[g] if n in ind)
            if not src:
                continue
            s = src[0][1]
            seen, todo = {s}, [s]
            while todo:
                x = todo.pop(0)
                if x in gnd and x != s:                       # a ground net is a source, never a link
                    continue
                for _, y, r in sorted(nb[x]):
                    if y in seen:
                        continue
                    seen.add(y)
                    todo.append(y)
                    if y in ns and y not in ind:
                        v[y] = (ind[s][0], f"via {r} from {x}{leg(s)}")
                        via[y] = ([r], x)
        return v, via

    def layer1(es) -> tuple[dict, dict]:
        """ordinary() then: a tie group holding two independent voltages leaves every non-independent net unknown."""
        _, g1, gg1_ = _groups(d.nets, gnd, [(a, b) for a, b, _ in es])
        v, vi = ordinary(es, g1, gg1_)
        for g, ns in g1.items():
            if _spread(ind[n][0] for n in ns | gg1_[g] if n in ind) > TOL + EPS:
                for n in ns:
                    if n not in ind:
                        v.pop(n, None)
                        vi.pop(n, None)
        return v, vi

    volts, via = layer1(edges)
    # direct conflicts: unchanged ERROR (both ends independent)
    direct = set()
    for n1, n2, r in edges:
        if n1 in ind and n2 in ind and abs(ind[n1][0] - ind[n2][0]) > TOL + EPS:
            direct.add(r)
            guess = LEGACY_SRC in ind[n1][1] or LEGACY_SRC in ind[n2][1]
            res.findings.append(Finding(
                category="DRC", rule="TIE_BETWEEN_RAILS", severity="WARN" if guess else "ERROR",
                title=f"{r} ties {n1} ({ind[n1][0]:g} V) to {n2} ({ind[n2][0]:g} V)",
                detail=f"stuffed {d.value(r)} between two nets of different voltage "
                       f"(sources: {ind[n1][1]} / {ind[n2][1]})",
                refdes=[r], nets=[n1, n2], page=d.page_of(r),
                page_title=d.page_title(d.page_of(r))).finalize())
    # layer-1 groups without the direct ties: two independent voltages in one group = one group ERROR
    _, gs1b, gg1b = _groups(d.nets, gnd, [(a, b) for a, b, r in edges if r not in direct])
    for g, ns in gs1b.items():
        src = sorted(n for n in ns | gg1b[g] if n in ind)
        if _spread(ind[n][0] for n in src) > TOL + EPS:
            rs = sorted({r for a, b, r in edges if r not in direct and ({a, b} & ns)}, key=natkey)
            res.findings.append(_f(
                d, category="DRC", rule="TIE_BETWEEN_RAILS",
                # WARN only when the conflict needs an unverified legacy-name source (Codex 2026-12-21 #4)
                severity="ERROR" if _spread(ind[n][0] for n in src if LEGACY_SRC not in ind[n][1]) > TOL + EPS
                else "WARN",
                title="tie group joins " + ", ".join(f"{n} ({ind[n][0]:g} V)" for n in src),
                detail="no single part ties two of these nets, but the chain of stuffed 0R / bead / fuse / net-tie parts "
                       f"{', '.join(rs[:12])}{' ...' if len(rs) > 12 else ''} does (sources: "
                       + "; ".join(f"{n} {ind[n][1]}" for n in src) + ")",
                refdes=rs, nets=src, key="TIE_BETWEEN_RAILS|" + ",".join(src)))

    # NI_ changed ordinary nets (board without BOM): listed in the source table
    ni_changed = {}
    if d.bom is None and propagate:
        v_old, _ = layer1(tie_edges(d, cfg, ni=False))        # same algorithm, only the NI_ rule switched (Codex #19)
        for n in d.nets:
            if kind[n] != "ordinary" or n in ind:
                continue
            a, b = v_old.get(n), volts.get(n)
            if (a is None) != (b is None) or (a and b and abs(a[0] - b[0]) > TOL + EPS):
                ni_changed[n] = (a, b)

    # (b) layer 2 for ground-word and weak nets
    eq: dict[str, set] = {}
    nc_net = re.compile(cfg["drc"]["intentional_nc_net_regex"], re.I)
    nc_pin = re.compile(cfg["drc"]["nc_pin_name_regex"], re.I)
    for r in d.parts:
        ks = d.pins_of(r)
        ns = {d.pin_net[k] for k in ks}
        if len(ns) < 2 or (ni_value(d, r, cfg) and not is_nettie(d, r, cfg)):
            continue
        if is_tie(d, r, cfg) or _alias_tie(d, r, cfg):
            eq[r] = ns
            continue
        if not d.stuffed(r) or parse_ind(d.value(r)) is not None:
            continue
        o = parse_res_loose(d.value(r))
        if o is None:
            continue
        zero_l = len(ks) == 2 and re.match(r"P?L\d", r) and o == 0                  # 0 ohm on an inductor RefDes
        pr = d.prim(r)
        whole = pr is not None and len(pr.all_pin_numbers()) == len(ks)    # every symbol pin wired (Codex #5)
        shunt = whole and len(ks) in (3, 4) and re.match(r"P?RS?\d", r) and o <= TOL and not any(   # one shunt, no NC
            d.pin_net[k] == "NC" or nc_net.search(d.pin_net[k]) or nc_pin.match(d.base_pin_name(k)) for k in ks)
        if zero_l or shunt:
            eq[r] = ns
    gid, gs, gg = _groups(d.nets, gnd, list(eq.values()))
    rep, conf = {}, set()
    for g, ns in gs.items():
        src = sorted((rank(n), n) for n in ns | gg[g] if n in ind)
        if _spread(ind[n][0] for _, n in src) > TOL + EPS:
            conf.add(g)
        elif src:
            rep[g] = src[0][1]

    by: dict[str, set] = defaultdict(set)
    for r, ns in eq.items():
        for n in ns:
            by[n].add(r)

    def route(a: str, b: str) -> list[tuple[str, str]]:
        """Shortest chain of equipotential parts a -> b: [(part, net reached)]."""
        if a == b:
            return []
        seen, todo = {a: []}, [a]
        while todo:
            x = todo.pop(0)
            if x in gnd and x != a:
                continue
            for r in sorted(by[x], key=natkey):
                for o in sorted(eq[r]):
                    if o not in seen:
                        seen[o] = seen[x] + [(r, o)]
                        if o == b:
                            return seen[o]
                        todo.append(o)
        return []

    info: dict[str, dict] = {}
    for n in sorted(special):
        g = gid[n]
        it = {"net": n, "class": kind[n], "cand": candidate(n, cfg, bl), "v": None, "step": "", "src": "",
              "path": "", "why": "", "upper": False, "parts": []}
        info[n] = it
        if n not in rail_map:                     # today's propagation may have reached it: the steps below decide
            volts.pop(n, None)
            via.pop(n, None)
        if n in rail_map:
            it.update(v=rail_map[n][0], step="rail_map", src="rail_map")
            continue
        if not propagate:
            continue
        if g in conf:
            srcs = sorted(x for x in gs[g] | gg[g] if x in ind)
            it.update(step="unknown", why=WHY["conflict"], path="; ".join(f"{x} {ind[x][0]:g} V ({ind[x][1]})" for x in srcs))
            continue
        if g in rep:
            s = rep[g]
            hops = route(n, s)
            parts = [r for r, _ in hops]
            it.update(v=ind[s][0], step="equipotential", src=s, parts=parts,
                      path=" > ".join(f"{r}[{d.value(r)}] {o}" for r, o in hops))
            volts[n] = (ind[s][0], f"via {'/'.join(parts) or '?'} from {s}{leg(s)}")
            via[n] = (parts, s)

    # (c) resistor trace, weak nets only
    smax = float((cfg.get("netrules", {}) or {}).get("series_max_ohm", 100))
    ext: dict[str, set] = defaultdict(set)
    gof = lambda n: gid.get(n, n)                                                         # noqa: E731
    for r in d.parts:
        if RES_ANY.match(r) and built(d, r, cfg) and r not in eq:
            gs_r = {gof(d.pin_net[k]) for k in d.pins_of(r)}
            if len(gs_r) > 1:
                for g in gs_r:
                    ext[g].add(r)

    def passes(r: str) -> float | None:
        if len(d.pins_of(r)) != 2 or not RES_PASS.match(r) or parse_ind(d.value(r)) is not None:
            return None
        o = parse_res_loose(d.value(r))
        return o if o is not None and TOL < o <= smax else None   # ohms: exact, EPS is for volts (Codex r2 #18)

    def gval(h: str, far: str):
        """(volts, source net) of the far end, or None. A 0 V end is a pull-down, never a source (checked by the caller)."""
        if h in conf:
            return None
        if h in rep:            # the widened group's representative, wherever the group is (Codex #6); written back
            s = rep[h]          # only to the weak start net, as an upper bound
            return ind[s][0], s
        if far in volts and far not in special:
            return volts[far][0], far
        return None

    def ends(r: str) -> frozenset:
        """The groups a resistor joins: parallel resistors between the same two groups are one branch (AC2)."""
        return frozenset(gof(d.pin_net[k]) for k in d.pins_of(r))

    def trace(g0: str, single: bool) -> list[tuple]:
        """[(volts, source net, [(resistor, net)])]: at most 2 resistors, no signal-word net, no conflict group."""
        hit, todo = [], [(g0, None, [], {g0})]
        while todo:
            g, came, p, seen = todo.pop(0)
            if len(p) == 2:
                continue
            out = {r for r in ext[g] if came is None or ends(r) != ends(came)}
            if single and len({ends(r) for r in out}) != 1:
                continue
            best: dict[frozenset, tuple] = {}             # parallel resistors: the lowest one that passes (Codex #7)
            for r in sorted(out, key=natkey):
                o = passes(r)
                if o is not None and (ends(r) not in best or o < best[ends(r)][0]):
                    best[ends(r)] = (o, r)
            for r in sorted((x[1] for x in best.values()), key=natkey):
                for k in d.pins_of(r):
                    far = d.pin_net[k]
                    h = gof(far)
                    if h in seen or far in gnd or kind[far] == "ground_word" or h in conf:
                        continue
                    if any(t in bl or _base(t) in bl for t in raw_tokens(far)):
                        continue
                    q = p + [(r, far)]
                    v = gval(h, far)
                    if v:
                        if abs(v[0]) > EPS:          # a 0 V end is a pull-down, never a source
                            hit.append((v[0], v[1], q))
                    elif not any(gval(h, x) for x in gs[h]):
                        todo.append((h, r, q, seen | {h}))
        return hit

    done: dict[str, dict] = {}
    for n in sorted(x for x in special if kind[x] == "weak" and propagate):
        it = info[n]
        if it["step"]:
            continue
        g = gid[n]
        if g not in done:
            allh = trace(g, False)
            vs = [h[0] for h in allh]
            if allh and _spread(vs) > TOL + EPS:
                done[g] = {"step": "unknown", "why": WHY["conflict"], "hits": allh}
            else:
                one = trace(g, True)
                if one:
                    done[g] = {"step": "trace", "hit": one[0]}
                elif allh:
                    on_path = {ends(r) for h in allh for r, _ in h[2]}
                    br = {r for r in ext[g] if ends(r) not in on_path}
                    for h in allh:
                        if len(h[2]) == 2:
                            br |= {r for r in ext[gof(h[2][0][1])] if ends(r) not in on_path}
                    done[g] = {"step": "unknown", "why": WHY["branch"], "hits": allh, "branch": sorted(br, key=natkey)}
                else:
                    dnp = []
                    for x in sorted(gs[g]):
                        for r in sorted({k[0] for k in d.nets[x]}, key=natkey):
                            if built(d, r, cfg) or not _would_pass(d, r, cfg, smax):
                                continue
                            for m in sorted({d.pin_net[k] for k in d.pins_of(r)} - {x}):
                                w = gval(gof(m), m)
                                if w:
                                    dnp.append(f"{r}[{d.value(r)}] 通往 {m} {w[0]:g} V")
                    done[g] = {"step": "unknown", "why": WHY["dnp"] if dnp else WHY["none"], "dnp": dnp}
        x = done[g]
        if x["step"] == "trace":
            v, s, q = x["hit"]
            hops, cur = [], n                         # every part on the way, equipotential ones too (Codex #10: SKU)
            for r, far in q:
                near = sorted(m for m in {d.pin_net[k] for k in d.pins_of(r)} if m != far and gof(m) == gof(cur))
                hops += route(cur, near[0]) if near else []
                hops.append((r, far))
                cur = far
            hops += route(cur, s)
            parts = [r for r, _ in hops]
            txt = "、".join(f"{r} {d.value(r)}" for r, _ in q)
            it.update(v=v, step="trace", src=s, parts=parts, upper=True,
                      path=" > ".join(f"{r}[{d.value(r)}] {o}" for r, o in hops))
            volts[n] = (v, f"via {'/'.join(parts)} from {s} (經 {txt}，{UPPER}；假設負載不反向供電)"
                           + (f" ({LEGACY_SRC})" if LEGACY_SRC in volts.get(s, ind.get(s, (0, "")))[1] else ""))
            via[n] = (parts, s)
            res.upper.add(n)
        else:
            it.update(step="unknown", why=x["why"])
            if x.get("hits"):
                it["path"] = "; ".join(f"{h[1]} {h[0]:g} V 經 " + " > ".join(r for r, _ in h[2]) for h in x["hits"][:4])
            if x.get("branch"):
                it["path"] = (it["path"] + "；其他支路 " if it["path"] else "其他支路 ") + ", ".join(x["branch"][:6])
            if x.get("dnp"):
                it["path"] = "; ".join(x["dnp"][:4])
    for g, x in sorted(done.items()):
        if x.get("why") == WHY["conflict"] and x.get("hits"):
            ns = sorted(n for n in gs[g] if kind[n] == "weak")
            hs = sorted({(h[0], h[1]) for h in x["hits"]})
            rs = sorted({r for h in x["hits"] for r, _ in h[2]}, key=natkey)
            res.findings.append(_f(
                d, category="DRC", rule="VOLT_TRACE_CONFLICT", severity="WARN",
                title=f"{ns[0]}: resistors lead to different voltages " + " / ".join(f"{s} {v:g} V" for v, s in hs),
                detail=f"weak-name net(s) {', '.join(ns)} reach {len(hs)} different voltages through series resistors "
                       f"{', '.join(rs)}; no voltage taken (source conflict)",
                refdes=rs, nets=[*ns, *sorted({s for _, s in hs})], key=f"VOLT_TRACE_CONFLICT|{ns[0]}"))
    for n, it in info.items():
        if it["step"] == "unknown" and not it["why"]:
            it["why"] = WHY["none"]
        if not it["step"]:
            it.update(step="unknown", why=WHY["none"])

    # ground-word net that takes a non-zero voltage (its own rail_map value excepted)
    for n in sorted(x for x in special if kind[x] == "ground_word"):
        if n in rail_map or n not in volts or abs(volts[n][0]) <= TOL + EPS:
            continue
        ps, s = res_chain(via, n)
        res.findings.append(_f(
            d, category="DRC", rule="GND_WORD_NONZERO", severity="WARN",
            title=f"{n}: ground-word net takes {volts[n][0]:g} V",
            detail=f"name reads as a ground, but its only voltage comes from {s} ({volts[n][1]})",
            refdes=sorted(set(ps), key=natkey), nets=[n, s], key=f"GND_WORD_NONZERO|{n}"))
    # consistency: a stuffed tie whose two final values differ (one end passed on, from a group or an upper bound)
    for n1, n2, r in sorted(edges, key=lambda e: natkey(e[2])):
        if r in direct or n1 not in volts or n2 not in volts:
            continue
        if abs(volts[n1][0] - volts[n2][0]) <= TOL + EPS or (n1 in ind and n2 in ind):
            continue
        res.findings.append(_f(
            d, category="DRC", rule="TIE_VOLT_MISMATCH", severity="WARN",
            title=f"{r} ties {n1} ({volts[n1][0]:g} V) to {n2} ({volts[n2][0]:g} V)",
            detail=f"the two ends of {d.value(r)} were resolved to different voltages (sources: {volts[n1][1]} / "
                   f"{volts[n2][1]})",
            refdes=[r], nets=[n1, n2], key=f"TIE_VOLT_MISMATCH|{r}"))

    for n, (a, b) in ni_changed.items():
        info[n] = {"net": n, "class": "ordinary (NI_)", "cand": candidate(n, cfg, bl),
                   "v": b[0] if b else None, "step": "propagated" if b else "unknown",
                   "src": b[1] if b else "", "parts": [], "upper": False,
                   "path": f"未上件判定前 {a[0]:g} V ({a[1]})" if a else "未上件判定前無電壓",
                   "why": "" if b else "電壓只經未上件（NI_）的件傳來"}
    res.volts, res.via, res.info = volts, via, info
    return res


def res_chain(via: dict, net: str) -> tuple[list[str], str]:
    parts, x, seen = [], net, set()
    while x in via and x not in seen:
        seen.add(x)
        ps, x = via[x]
        parts += ps
    return parts, x


def _would_pass(d: Design, r: str, cfg: dict, smax: float) -> bool:
    """Not installed, but would pass DC straight through if it were (0R / low R / L / bead / fuse / shunt)."""
    ks = d.pins_of(r)
    if len(ks) < 2:
        return False
    val = d.value(r) or ""
    o = None if parse_ind(val) is not None else parse_res_loose(val)
    if len(ks) == 2 and re.match(r"P?(?:RS?|L)\d", r) and o is not None and o <= smax:
        return True
    if len(ks) == 2 and (re.match(r"P?(?:FB|F)\d", r) or "BEAD" in val.upper()):
        return True
    pr = d.prim(r)
    return (len(ks) >= 3 and bool(re.match(r"P?RS?\d", r)) and o is not None and o <= TOL
            and pr is not None and len(pr.all_pin_numbers()) == len(ks))


SOURCE_FIELDS = ["net", "class", "candidate", "voltage", "upper_bound", "step", "source", "path", "unknown_reason",
                 "voltage_netlist_rules", "differs"]
STEP_ZH = {"rail_map": "電壓表", "equipotential": "等電位", "trace": "電阻追蹤", "unknown": "不明", "propagated": "傳遞"}
CLASS_ZH = {"ground_word": "地字", "weak": "弱名稱", "ordinary (NI_)": "一般（未上件判定）"}


def source_rows(d: Design, cfg: dict, rail_map: dict | None = None) -> list[dict]:
    """The voltage source table: one row per ground-word net, weak net and NI_-changed ordinary net. 'voltage' is what
    the capacitor check (legacy names on) uses; 'voltage_netlist_rules' only when the netlist rules (no legacy
    names) end up with another value."""
    a = resolve(d, cfg, rail_map, legacy=True)
    b = resolve(d, cfg, rail_map, legacy=False)
    out = []
    for n in sorted(a.info, key=natkey):
        it = a.info[n]
        v = a.volts.get(n)
        w = b.volts.get(n)
        other = "" if (v is None and w is None) or (v and w and abs(v[0] - w[0]) <= TOL + EPS) else (
            "不明" if w is None else f"{w[0]:g}")
        cand = it.get("cand")
        out.append({"net": n, "class": CLASS_ZH.get(it["class"], it["class"]),
                    "candidate": "" if cand is None else f"{cand:g}",
                    "voltage": "" if v is None else f"{v[0]:g}",
                    "upper_bound": f"{UPPER}（假設負載不反向供電）" if n in a.upper else "",
                    "step": STEP_ZH.get(it["step"], it["step"]), "source": it.get("src", ""),
                    "path": it.get("path", ""), "unknown_reason": it.get("why", "") if v is None else "",
                    "voltage_netlist_rules": other,
                    "differs": "候選值與採用值不同" if cand is not None and (v is None or abs(cand - v[0]) > TOL + EPS) else ""})
    return out
