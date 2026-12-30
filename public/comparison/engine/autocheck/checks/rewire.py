"""What a re-wired pin means for the power tree (v0.5.5, proposal sections 3.1 to 3.5).

diff.py finds that a pin sits on another net than in the old revision (PIN_MOVED / NET_SPLIT / NET_MERGED / PINS_SWAPPED). Until v0.5.4
every one of them was a WARN. Here each pin gets a class; the first one that fits counts; autocheck/severity.py holds the severity:

  E1  power <-> ground                                                                                    ERROR
  E4  a powered pin of an installed part is alone on its new net                                          ERROR
  W1  power -> power, tied by 0 ohm / jumper / bead in either revision                                    WARN
  E2  power -> power, both voltages proven and 0.05 V or more apart                                       ERROR
  S   the only new thing is one installed 1 to 10 ohm resistor between the old net and the new one        WARN
  E3  power -> power, both nets are power in both revisions, never tied                                   ERROR
  U   power -> power, relation unclear (net only in one revision, tool-made name, path through a part of unknown state, two inputs
      joined by FETs)                                                                                     WARN
  W2  signal <-> power / ground                                                                           WARN
  W3  signal -> signal (and ground -> ground)                                                             WARN, text as before v0.5.5

  power   not ground, no signal net (netrules.NetGraph), and: a voltage from rail_map / name / ties, or a supply pin of an installed IC,
          or a name that says supply the old way (VDD_12V, VCC_3V3, +12V: review 2026-12-23). Such a name makes the net power, its
          voltage is never proof (no E2 rests on it). The new net is never power because of the pins that just moved onto it.
  proven  rail_map, net name, or carried by ties from one of those (voltsrc without legacy names and without upper bounds).
  tied    0 ohm resistors, jumpers, copper net-ties and beads that are installed; the re-wired part itself never counts. No fuse, no
          sense resistor, no inductor.
  Two-pin R / L / bead / C, E2 and E3 only: WARN when the new revision has no BOM (a select position cannot be told from a mistake), or
  when a position that is not confirmed installed leads from the same signal back to the old net (same kind, same footprint, R within
  1/10 to 10 x, 0 ohm only for 0 ohm).
  Installed in neither revision: INFO. Not installed in the new revision only: E1 to E3 are WARN (nothing flows through the part now).
  Parts of unknown state never make an ERROR (stuffstate), but for one: a connector with power against
  ground on a board without a BOM (whoever solders it on later, or plugs a cable in, puts the supply to ground).
  A part all of whose pins sit on one net carries no current (review 2026-12-23 F1): a test pad is never E1 to E4, any other such
  part (mounting hole, lug, shield clip) is never E2 to E4 but keeps E1, because a screw, the chassis or a cable ties it to ground.
  A part whose BOM line names another value than the drawing is installed and judged as drawn; the row says 〔規格資料衝突〕.
  Parts of one kind that only exchanged their RefDes (nets, state, value, footprint and BOM line all the same as a set): INFO; the same
  nets as a set but another value, footprint, state or BOM line: E1 to E3 are WARN.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict
from dataclasses import dataclass

from ..model import Design, natkey
from ..severity import level
from ..values import net_voltage_from_name, parse_res_loose
from . import pinswap, stuffstate, voltsrc
from .drc import _prefix, always_built, is_nettie, pcb_conductor
from .netrules import NetGraph, fet_groups
from .stuffstate import AS_DRAWN, CONFLICT, INSTALLED, OFF, OTHER, UNKNOWN

VOLT_STEP, EPS = 0.05, 1e-9                       # 0.85 - 0.80 is 0.04999... in binary
SERIES_LO, SERIES_HI = 1.0, 10.0                  # class S
AUTO = re.compile(r"N\d+")
FAMILY = {"R": "R", "PR": "R", "RS": "R", "L": "L", "PL": "L", "FB": "B", "LB": "B", "PFB": "B", "PB": "B", "C": "C", "PC": "C"}
JUMPER = re.compile(r"P?JP|JUMP\w*")
GATE_PIN = re.compile(r"\w*GATE\w*|[DHP]?G\d?", re.I)
PLUS_NAME = re.compile(r"\+(\d+)(?:\.(\d+))?V(?=$|[_\-\s])")          # +12V, +3.3V_AUX
KIND_ZH = {"pwr": "電源", "gnd": "地", "sig": "訊號"}
ORDER = ("E1", "E4", "E2", "E3", "U", "S", "W1", "W2", "W3", "off", "refdes")         # which of equal severity speaks for a finding
RANK = {"ERROR": 0, "WARN": 1, "INFO": 2}
NEVER_LOWERED = ("E1", "E2", "E3", "E4")          # not taken down to INFO by the TP / Coupon / Power switches (proposal section 4)


@dataclass
class Verdict:
    cls: str
    case: str = ""            # severity.REWIRE key when it is not the class itself
    why: str = ""             # Chinese, one sentence
    mark: str = ""            # 〔...〕 behind the title
    keep: bool = False        # never lowered to INFO by a switch

    @property
    def key(self) -> str:
        return self.case or self.cls


class Side:
    """One revision: kinds and voltages of its nets, its ties."""

    def __init__(self, d: Design, cfg: dict, rail_map: dict | None):
        self.d, self.cfg = d, cfg
        self.g = NetGraph(d, cfg, rail_map)
        self.supply: dict[str, list] = defaultdict(list)
        for k, rl in self.g.pin_roles.items():
            if "supply" in rl and self.g.on(k[0]):
                self.supply[d.pin_net[k]].append(k)
        bl = voltsrc.blacklist(cfg)
        self.named = {n for n in d.nets if voltsrc.classify(n, cfg, self.g.gnd_re, bl) == "ordinary" and self._supply_name(n, bl)}
        self.ties: dict[str, list] = defaultdict(list)          # net -> [(other net, part, certain)]
        for r in sorted(d.parts, key=natkey):
            nn, sure = self.g._two_nets(r), self._tie(r)
            if nn and sure is not None:
                for x, y in (nn, nn[::-1]):
                    self.ties[x].append((y, r, sure))

    def _supply_name(self, net: str, bl: set) -> bool:
        """The name alone says supply: a supply word in front of the voltage (VDD_12V), or a plus sign (+12V). For kind() only."""
        if voltsrc.legacy_prefix_volt(net, bl, self.cfg) is not None:
            return True
        m = PLUS_NAME.match(net)
        return bool(m) and net_voltage_from_name(f"{m[1]}V{m[2] or ''}{net[m.end():]}", bl) is not None

    def _tie(self, r: str) -> bool | None:
        """True / False = a tie that is installed / of unknown state, None = no tie."""
        d, pr, px = self.d, self.d.prim(r), _prefix(r)
        if is_nettie(d, r, self.cfg):
            return True
        text = f"{pr.value} {pr.name} {d.bom[r].desc if d.bom and r in d.bom else ''}".upper() if pr else ""
        if not (JUMPER.fullmatch(px) or FAMILY.get(px) == "B" or "BEAD" in text
                or FAMILY.get(px) == "R" and parse_res_loose(d.value(r)) == 0):
            return None
        s = self.g.state(r)
        return None if s == OFF else s in AS_DRAWN          # unknown state, or a BOM line with another value: no certain tie

    def kind(self, net: str, part: str, moved=frozenset()) -> str:
        """'pwr' / 'gnd' / 'sig' as far as others say so. part: the re-wired part, a voltage it brings along is its own doing;
        moved: supply pins that were just moved onto the net say nothing about it."""
        g = self.g
        if g.gnd_re.fullmatch(net):
            return "gnd"
        if net in g.signal_nets:
            return "sig"
        if self.volt(net, part, upper=True) or any(k not in moved for k in self.supply.get(net, [])) or net in self.named:
            return "pwr"
        return "sig"

    strict = False          # Rewire._proven: judge once more without the voltages that came through parts of unknown state

    def doubted(self, net: str) -> list[str]:
        """The parts that the voltage of the net came through and that are no certain tie: of unknown state (voltsrc asks
        Design.stuffed(): a tie that the BOM lists and the drawing marks not installed passes the voltage on; v0.6.0 line, 2026-12-23),
        or with another value in the BOM than the drawing shows (0R drawn, 10K bought: 2026-12-23 N5, as in _tie)."""
        return [q for q in voltsrc.res_chain(self.g.via, net)[0] if self.g.state(q) not in AS_DRAWN] if net in self.g.volts else []

    def volt(self, net: str, part: str = "", upper: bool = False) -> float | None:
        """The proven voltage; None = none. upper: an upper bound (voltsrc step c) will do."""
        v = self.g.volts.get(net)
        if not v or (net in self.g.upper and not upper) or self.strict and self.doubted(net):
            return None
        m = re.match(r"via (\S+) from ", v[1])
        return None if m and m.group(1) == part else v[0]

    def tied(self, x: str, y: str, part: str) -> tuple[str, list[str]]:
        """('yes' / 'maybe' / '', the parts of the path): a path of installed ties, or only one with parts of unknown state in it."""
        for sure in (True, False):
            back, todo = {x: None}, [x]
            while todo:
                n = todo.pop(0)
                if n == y:
                    path = []
                    while back[n]:
                        n, r = back[n]
                        path.append(r)
                    return ("yes" if sure else "maybe"), path[::-1]
                for m, r, ok in self.ties.get(n, []):
                    if m not in back and r != part and (ok or not sure) and not self.g.gnd_re.fullmatch(m):
                        back[m] = (n, r)
                        todo.append(m)
        return "", []

    # ------------------------------------------------------------ two inputs joined by FETs (old review item r3#4)
    def _behind(self, net: str) -> set[str]:
        """The net and what one installed sense resistor / tie away from it."""
        return {net} | {m for m, _, ok in self.ties.get(net, []) if ok} | {
            y if x == net else x for r, x, y, ohm in self.g.res_edges if net in (x, y) and ohm <= 1.0}

    def joined_inputs(self) -> list[tuple[frozenset, list[str]]]:
        """[(nets that are one supply, FETs)]: a power net fed from two other power nets by FETs of one driver (same gate net, or gate
        pins of one IC)."""
        if hasattr(self, "_joined"):
            return self._joined
        d, g = self.d, self.g
        px = {p.upper() for p in ((self.cfg.get("netrules") or {}).get("fet_prefixes") or ["Q", "PQ"])}
        ends: dict[str, list] = defaultdict(list)                   # power net -> [(FET, other power net, drivers)]
        for q in sorted((r for r in d.parts if _prefix(r) in px and g.on(r)), key=natkey):
            for f in fet_groups(d, g.pin_roles, q):
                gn = d.pin_net[f["gate"]]
                near = {gn} | {y if x == gn else x for _, x, y, ohm in g.res_edges if gn in (x, y) and ohm <= g.series_max}
                drv = {n for n in near if not g.is_rail(n)} | {k[0] for n in near for k in d.nets.get(n, [])
                                                              if _prefix(k[0]) in g.ic_px and GATE_PIN.fullmatch(d.base_pin_name(k) or "")}
                a, b = ({m for k in f[s] for m in self._behind(d.pin_net[k]) if self.kind(m, q) == "pwr"} for s in ("sources", "drains"))
                for x, y in [(x, y) for x in a for y in b if x != y]:
                    ends[x].append((q, y, drv))
                    ends[y].append((q, x, drv))
        out = []
        for net, es in ends.items():
            for i, (q1, n1, d1) in enumerate(es):
                out += [(frozenset({net, n1, n2}), sorted({q1, q2}, key=natkey)) for q2, n2, d2 in es[i + 1:] if n2 != n1 and d1 & d2]
        self._joined = out
        return out


def two_nets(d: Design, r: str) -> tuple[str, str] | None:
    ks = d.pins_of(r)
    pr = d.prim(r)
    return (d.pin_net[ks[0]], d.pin_net[ks[1]]) if pr is not None and len(ks) == 2 and len(pr.all_pin_numbers()) == 2 else None


# ---------------------------------------------------------------- before the pins are compared
def turned(a: Design, b: Design, cfg: dict, mapped) -> dict[str, tuple]:
    """Two-pin parts drawn the other way round AND re-wired at one end: RefDes -> (pin 1, pin 2). Pin by pin both ends look moved; with
    the old pins exchanged only the real one is left. Only parts whose turning is electrically nothing (pinswap.same_part)."""
    out, gnd = {}, re.compile(cfg["ground"]["regex"])
    for r in sorted(set(a.parts) & set(b.parts), key=natkey):
        na, nb = two_nets(a, r), two_nets(b, r)
        if not na or not nb or a.pins_of(r) != b.pins_of(r) or na[0] == na[1]:
            continue
        # by name too: the only other pin of a small net does not outvote the turned part, so the net can be "matched" to the wrong one
        same = lambda x, y: x == y or mapped(x, y)          # noqa: E731
        # a ground that was renamed as well (GND -> GND_A) is the same end: without it both pins read "power against ground" (F3)
        like = lambda x, y: same(x, y) or bool(gnd.fullmatch(x) and gnd.fullmatch(y))          # noqa: E731
        if like(na[0], nb[0]) or like(na[1], nb[1]):
            continue                                                 # an end is where it was: nothing turned
        if same(na[0], nb[1]) and same(na[1], nb[0]):
            continue                                                 # a plain turn-round (PIN_SWAP_EQUIV)
        if not (like(na[0], nb[1]) or like(na[1], nb[0])):
            continue                                                 # neither end is found at the other pin
        if pinswap.same_part(a, b, r, cfg)[0]:
            out[r] = tuple(a.pins_of(r))
    return out


# ---------------------------------------------------------------- the classes
class Rewire:
    def __init__(self, a: Design, b: Design, cfg: dict, rail_map: dict | None, moves: dict, mapped):
        """moves: (old net, new net) -> pins (diff._diff_connectivity, turned parts already exchanged in a)."""
        self.a, self.b, self.cfg = a, b, cfg
        self.A, self.B = Side(a, cfg, rail_map), Side(b, cfg, rail_map)
        self.moves, self.moved = moves, {k for ks in moves.values() for k in ks}
        self.nc_net = re.compile(cfg["drc"]["intentional_nc_net_regex"], re.I)
        self.same_set, self.like_set = self._exchanged(mapped)

    def _exchanged(self, mapped) -> tuple[set[str], set[str]]:
        """(parts that only exchanged their RefDes, parts that look like it but differ in state, value, footprint or BOM line)."""
        refs = [r for r in sorted({k[0] for k in self.moved}, key=natkey) if two_nets(self.a, r) and two_nets(self.b, r)]
        b_name = lambda n: n if n in self.b.nets else next((m for m in self.b.nets if mapped(n, m)), n)          # noqa: E731

        def sig(side: Side, r: str, full: bool):
            d = side.d
            nets = tuple(sorted(b_name(n) if d is self.a else n for n in two_nets(d, r)))
            it = d.bom.get(r) if d.bom else None
            return (_prefix(r), nets) + ((side.g.state(r), (d.value(r) or "").upper(), d.prim(r).jedec, (it.pn, it.desc) if it else "") if full else ())

        def balanced(full: bool) -> set[str]:
            old, new = ({r: sig(s, r, full) for r in refs} for s in (self.A, self.B))
            group: dict = {}
            def find(x):
                while group.setdefault(x, x) != x:
                    x = group[x]
                return x
            for r in refs:
                group[find(old[r])] = find(new[r])
            sets = defaultdict(list)
            for r in refs:
                sets[find(old[r])].append(r)
            return {r for rs in sets.values() if len(rs) > 1 and Counter(old[r] for r in rs) == Counter(new[r] for r in rs) for r in rs}
        same = balanced(True)
        return same, balanced(False) - same

    # ------------------------------------------------------------ one pin
    def pin(self, k, na: str, nb: str, merged: bool = False) -> Verdict:
        r = k[0]
        sa, sb = self.A.g.state(r), self.B.g.state(r)
        if sa == sb == OFF and not pcb_conductor(self.b, r, self.cfg):
            return Verdict("off", why=f"{r} 新舊版都不上件，現在沒有影響；日後改成上件前要重新確認這個接法。", mark="〔兩版都不上件〕")
        if r in self.same_set:
            return Verdict("refdes", why=f"{r} 和同類零件只是位號互換，接線、料值、封裝、上件狀態整組相同。", mark="〔位號互換〕")
        v = self._class(k, na, nb, merged)
        if v.cls in NEVER_LOWERED:
            v = self._proven(k, na, nb, merged, v)
        lone = self._lone(r)
        if v.cls in NEVER_LOWERED and (lone == "pad" or lone and v.cls != "E1"):
            what = "測試點" if lone == "pad" else "所有腳都在同一條 net 上的零件"
            return Verdict("W2", mark=v.mark + f"〔{'測試點' if lone == 'pad' else '單一 net 的零件'}，本身不帶電流〕",
                           why=f"{r}.{k[1]} 從 {na} 改接到 {nb}。{r} 是{what}，本身不帶電流，不會因此短路或斷電；請確認量測點或接點是不是刻意改的。")
        power = v.cls in ("E1", "E2", "E3", "E4", "U", "S", "W1")
        if v.cls in ("E1", "E2", "E3") and sb == OFF and not pcb_conductor(self.b, r, self.cfg):
            v.case, v.mark = f"{v.cls}/off", v.mark + "〔新版不上件〕"
            v.why += f"{r} 新版確定不上件，這個接法現在不通電，先列警告；日後改成上件前要重新確認。"
        elif v.cls in NEVER_LOWERED:
            v.keep = True
            if r in self.like_set and v.cls != "E4":
                v.case = f"{v.cls}/exchange"
                v.why += f"{r} 看起來只是跟同類零件互換位號，但料值、封裝或 BOM 有出入，先列警告，請逐顆核對。"
            elif v.cls == "E1" and sb == stuffstate.NO_BOM and self.B.g.is_connector(r):
                v.why += f"{r} 的料值寫不上件、又沒有 BOM；接頭日後補焊或插上線就會把電源接到地，所以照報。"
            elif not v.case and sb in UNKNOWN:
                v.case, v.mark = f"{v.cls}/unknown", v.mark + stuffstate.why([sb])
                v.why += f"{r} 有沒有上件不明，先列警告。"
        elif power and CONFLICT in (sa, sb):
            v.keep, v.mark = True, v.mark + "〔規格資料衝突〕"
            v.why += f"{r} 的 BOM 和線路圖對不上，請先確認用的是哪一顆。"
        if power and OTHER in (sa, sb) and "〔規格資料衝突〕" not in v.mark:          # installed, judged as drawn, never lowered for it
            v.keep, v.mark = True, v.mark + "〔規格資料衝突〕"
            v.why += f"{r} 的 BOM 料值和線路圖不同，這裡照線路圖的料值判定，請先確認用的是哪一顆。"
        if r in self.like_set and power:
            v.mark += "〔疑似位號互換，等效性未確認〕"
        return v

    def _proven(self, k, na: str, nb: str, merged: bool, v: Verdict) -> Verdict:
        """No ERROR rests on a part of unknown state (proposal 4-3), and that holds for the parts a voltage came through as well: the
        pin is judged once more without those voltages. Still an ERROR: that verdict, it stands on other evidence. None any more:
        the first verdict as a warning that names the part."""
        shaky = sorted({q for s in (self.A, self.B) for n in (na, nb) for q in s.doubted(n)} - {k[0]}, key=natkey)
        if not shaky:
            return v
        self.A.strict = self.B.strict = True
        try:
            w = self._class(k, na, nb, merged)
        finally:
            self.A.strict = self.B.strict = False
        if w.cls in NEVER_LOWERED:
            return w
        names, states = "、".join(shaky), {s.g.state(q) for s in (self.A, self.B) for q in shaky if q in s.d.parts}
        v.case, v.mark = f"{v.cls}/unknown", v.mark + stuffstate.why(states) + ("〔規格資料衝突〕" if OTHER in states else "")
        what = "有沒有上件不明" if states & set(UNKNOWN) else "的 BOM 料值跟線路圖不同，是不是直通件不確定"
        v.why += f"這個判斷靠的是經 {names} 傳過來的電壓，而 {names} {what}，所以先列警告；請先確認 {names}。"
        return v

    def _lone(self, r: str) -> str:
        """'pad' = a test pad, 'one' = another part all of whose pins sit on ONE net in both revisions, '' = current can flow through it.
        A connector is never 'one': a power terminal, a lug with a cable or a banana socket is where a supply comes in (N1)."""
        if any(len({d.pin_net[p] for p in d.pins_of(r)}) > 1 for d in (self.a, self.b) if r in d.parts):
            return ""
        if any(r in d.parts and always_built(d, r, self.cfg) for d in (self.a, self.b)):
            return "pad"
        return "" if any(r in s.d.parts and s.g.is_connector(r) for s in (self.A, self.B)) else "one"

    def _class(self, k, na: str, nb: str, merged: bool) -> Verdict:
        A, B, r = self.A, self.B, k[0]
        # a net that was merged away has to be judged by the old revision, for both names
        new = A if merged and nb in A.d.nets else B
        ka, kb = A.kind(na, r), new.kind(nb, r, frozenset() if new is A else self.moved)
        what = f"{r}.{k[1]}"
        if {ka, kb} == {"pwr", "gnd"}:
            return Verdict("E1", mark=f"〔{KIND_ZH[ka]}改接到{KIND_ZH[kb]}〕",
                           why=f"{what} 原本接{KIND_ZH[ka]} {na}，新版接{KIND_ZH[kb]} {nb}，上電可能直接短路或沒電。圖面註記過的刻意修改也會列出。")
        if ka == "pwr" and len(B.d.nets.get(nb, ())) == 1 and not self.nc_net.search(nb) and B.g.state(r) != OFF:
            return Verdict("E4", mark="〔電源腳懸空〕", why=f"{what} 原本接電源 {na}，新版所在的 {nb} 只剩它自己一支腳，等於斷線。請確認是不是 net 名打錯。")
        if ka == kb == "pwr":
            return self._power(k, na, nb, merged)
        if ka == "pwr" and kb == "sig":
            path, doubt = self._series(na, nb, k)
            if path and doubt:                                # N3: the doubt was dropped here and the pin read "power to signal"
                return Verdict("U", mark=f"〔電源改接，關係不明：{doubt}〕",
                               why=f"{what} 從電源 {na} 改接到 {nb}，兩條之間只隔 {'、'.join(path)}，但{doubt}，工具判斷不了兩條的關係。請確認電壓與供電來源。")
            if path:
                return self._s(na, nb, path)
        if ka != kb:
            side, net, other = (new, nb, ka) if kb == "sig" else (A, na, kb)
            if net not in side.g.signal_nets:                # no signal pin of an IC on it either: do not call a VDD_12V a signal
                return Verdict("W2", mark=f"〔{KIND_ZH[other]}改接，{net} 看不出是電源還是訊號〕",
                               why=f"{what} 從 {na} 改接到 {nb}。{net} 上沒有 IC 的電源腳或訊號腳，net 名也讀不出電壓，請確認它是什麼。")
            return Verdict("W2", mark=f"〔{KIND_ZH[ka]}改接到{KIND_ZH[kb]}〕", why=f"{what} 從{KIND_ZH[ka]} {na} 改接到{KIND_ZH[kb]} {nb}。")
        return Verdict("W3")

    def _power(self, k, na: str, nb: str, merged: bool) -> Verdict:
        A, B, r = self.A, self.B, k[0]
        sides = [s for s in ((A,) if merged else (A, B)) if na in s.d.nets and nb in s.d.nets]
        ties = [s.tied(na, nb, r) for s in sides]
        yes = next((p for t, p in ties if t == "yes"), None)
        if yes:
            return Verdict("W1", mark="〔兩條電源有直通件相連〕", why=f"{na} 和 {nb} 經 {'、'.join(yes)}（0Ω 或磁珠）相連，電位相同。請確認供電順序與電流路徑仍符合設計。")
        new = A if merged and nb in A.d.nets else B
        va, vb = A.volt(na, r), new.volt(nb, r)
        if va is not None and vb is not None and abs(va - vb) >= VOLT_STEP - EPS:
            return self._exceptions(k, na, nb, Verdict("E2", mark=f"〔換到不同電壓的電源：{va:g}V → {vb:g}V〕", why=f"{k[0]}.{k[1]} 從 {na}（{va:g}V）改接到 {nb}（{vb:g}V），兩邊電壓不同。"))
        path, doubt = self._series(na, nb, k)              # before E3: both nets can be there in both revisions
        if path and not doubt:
            return self._s(na, nb, path)
        why = doubt or self._unclear(k, na, nb, merged, sides, ties)
        if not why:
            return self._exceptions(k, na, nb, Verdict("E3", mark="〔換到另一條電源〕", why=f"{k[0]}.{k[1]} 從電源 {na} 改接到電源 {nb}。兩條在新舊版都有，彼此沒有 0Ω 或磁珠相連，上電時序或供電來源可能不同。"))
        return Verdict("U", mark=f"〔電源改接，關係不明：{why}〕", why=f"{k[0]}.{k[1]} 從電源 {na} 改接到電源 {nb}，工具判斷不了兩條的關係（{why}）。請確認電壓與供電來源。")

    def _unclear(self, k, na, nb, merged, sides, ties) -> str:
        maybe = next((p for t, p in ties if t == "maybe"), None)
        if maybe:
            other = [r for r in maybe if OTHER in (s.g.state(r) for s in sides)]
            if other:
                return f"路徑上的 {'、'.join(other)} 的 BOM 料值跟線路圖不同，是不是直通件不確定"
            return f"路徑上的 {'、'.join(maybe)} 有沒有上件不明"
        for n, where in ((na, self.a), (nb, self.b)):
            if AUTO.fullmatch(n):
                return f"{n} 是自動命名"
        if nb not in self.a.nets:
            return f"{nb} 只在新版"
        if na not in self.b.nets and not merged:
            return f"{na} 只在舊版"
        for s, lab in zip(sides, ("舊版", "新版")):
            for n in (na, nb):
                if s.kind(n, k[0], self.moved if s is self.B else frozenset()) != "pwr":
                    return f"{n} 在{lab}看不出是電源"
        for s in sides:
            fets = next((q for nets, q in s.joined_inputs() if {na, nb} <= nets), None)
            if fets:
                return f"兩路輸入經 {'、'.join(fets)} 合成一條"
        return ""

    def _series(self, na: str, nb: str, k) -> tuple[list[str], str]:
        """Class S: (the installed resistors of 1 to 10 ohm between old and new net in the new revision, when they are all there is
        between the two and nothing else feeds the new net; why that is not certain). Parallel ones are one path. A connector on the
        new net may bring a supply from outside the board: the path is there, the relation is unclear (class U, never E3; F4)."""
        B, d = self.B, self.b
        if na not in d.nets:
            return [], ""
        path = [r for r, x, y, _ in B.g.res_edges if {x, y} == {na, nb} and r != k[0]]
        if not path or any(not SERIES_LO <= (B.g.res_ohm(r) or 0) <= SERIES_HI for r in path):
            return [], ""
        along = set(self.moves.get((na, nb), ()))          # the pins that moved together with this one
        plugs = set()
        for q in {p for p in d.nets[nb] if p not in along and p[0] not in (k[0], *path)}:
            r, roles = q[0], B.g.pin_roles.get(q, ())
            if B.g.is_connector(r) and (B.g.state(r) != OFF or pcb_conductor(d, r, self.cfg)):
                plugs.add(r)
            if B.g.state(r) == OFF:
                continue
            if {"reg_out", "reg_sw"} & set(roles) and _prefix(r) in B.g.ic_px:
                return [], ""
            other = {d.pin_net[p] for p in d.pins_of(r)} - {nb, na}
            if _prefix(r) in ("D", "PD") or {"fet_source", "fet_drain"} & set(roles) or (two_nets(d, r) and FAMILY.get(_prefix(r)) != "C"):
                if any(self._feeds(n, r, {na, nb}) for n in other):
                    return [], ""
        doubt = f"{nb} 上有接頭 {'、'.join(sorted(plugs, key=natkey))}，可能另有板外供電" if plugs else ""
        return sorted(path, key=natkey), doubt

    def _feeds(self, net: str, part: str, known: set) -> bool:
        """The net has a supply of its own in the new revision: a regulator output, or a voltage that does not come from the known nets.
        A supply pin of an IC alone does not make it one, it may just as well be fed from here (VCC of a converter behind a diode)."""
        g = self.B.g
        if any({"reg_out", "reg_sw"} & set(g.pin_roles.get(p, ())) and g.on(p[0]) for p in self.b.nets.get(net, ())):
            return True
        seen = set()
        while net not in seen and self.B.volt(net, part, upper=True):
            seen.add(net)
            m = re.match(r"via \S+ from (\S+)", g.volts[net][1])
            if not m:
                return True
            net = m.group(1)
            if net in known:
                return False
        return False

    def _s(self, na, nb, path) -> Verdict:
        txt = "、".join(f"{r} {self.b.value(r)}" for r in path)
        return Verdict("S", mark=f"〔多串一顆小電阻：{txt}〕", why=f"新版改接到 {nb}，跟原來的 {na} 之間只隔著 {txt}{'（並聯）' if len(path) > 1 else ''}，沒有別的供電來源。")

    def _exceptions(self, k, na: str, nb: str, v: Verdict) -> Verdict:
        """The two ways a re-wired two-pin passive may be a select position: WARN instead of ERROR."""
        r, d = k[0], self.b
        fam, nets = FAMILY.get(_prefix(r)), two_nets(d, r)
        if not fam or not nets:
            return v
        if not stuffstate.has_bom(d):
            v.case, v.mark = f"{v.cls}/no_bom", v.mark + "〔無 BOM，可能是選擇位〕"
            v.why += "新版沒有 BOM，分不出是改接還是選擇位，先列警告。"
            return v
        far = next(d.pin_net[p] for p in d.pins_of(r) if p != k)
        ohm = parse_res_loose(d.value(r)) if fam == "R" else None
        back = []
        for q in sorted({p[0] for p in d.nets.get(far, [])} - {r}, key=natkey):
            if FAMILY.get(_prefix(q)) != fam or set(two_nets(d, q) or ()) != {far, na} or self.B.g.state(q) in INSTALLED:
                continue
            if d.prim(q).jedec != d.prim(r).jedec:
                continue
            if fam == "R":
                o2 = parse_res_loose(d.value(q))
                if ohm is None or o2 is None or (ohm == 0) != (o2 == 0) or (ohm and not 0.1 - EPS <= o2 / ohm <= 10 + EPS):
                    continue
            back.append(q)
        if back:
            v.case, v.mark = f"{v.cls}/way_back", v.mark + f"〔有替代位置可改回原軌：{'、'.join(back)}〕"
            v.why += f"板上留有 {'、'.join(back)} 可以換上件接回 {na}，先列警告。"
        return v

    # ------------------------------------------------------------ one finding
    def judge(self, rule: str, ks: list, pairs: dict) -> tuple[str, str, str, dict]:
        """(severity, mark behind the title, detail line, evidence) of a finding over these pins; pairs: pin -> (old net, new net).
        Several pins: the highest severity counts and the pins that caused it are named."""
        got = [(k, self.pin(k, *pairs[k], merged=rule == "NET_MERGED")) for k in ks]
        if rule == "PINS_SWAPPED" and _prefix(ks[0][0]) in pinswap.CAPS and pinswap.same_part(self.a, self.b, ks[0][0], self.cfg)[1].startswith("料別判不出"):
            for _, v in got:
                if v.key == "E1":
                    v.case, v.mark = "E1/polarity", v.mark + "〔證據不足：料別判不出〕"
                    v.why += "這顆電容有沒有極性判不出來，先列警告。"
        rank = lambda v: (RANK[level(rule, v.key)], ORDER.index(v.cls))          # noqa: E731
        top = min((v for _, v in got), key=rank)
        if rule == "PINS_SWAPPED" and all(v.cls == "E1" for _, v in got):
            top.mark = re.sub("〔(電源改接到地|地改接到電源)〕", "〔電源與地對調〕", top.mark)
        hit = [f"{k[0]}.{k[1]}" for k, v in got if v.key == top.key]
        ev = {"class": top.cls, "case": top.key}
        if top.cls == "W3":                                           # nothing about power: the row reads as it always did
            return level(rule, top.key), "", "", ev
        line = f"judged: {top.key}" + (f", because of {', '.join(hit)}" if len(hit) < len(ks) else "")
        ev.update(why=top.why, hit=hit if len(hit) < len(ks) else [])
        if any(v.keep for _, v in got):
            ev["keep"] = True
        return level(rule, top.key), top.mark, line, ev
